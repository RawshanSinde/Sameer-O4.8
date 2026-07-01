/**
 * pad.js - the client-side pad controller (Etherpad's "ace2"/"collab_client")
 * ---------------------------------------------------------------------------
 * Responsibilities:
 *   - connect to the server over Socket.IO and perform the CLIENT_READY handshake
 *   - render the document and keep a committed atext + revision in sync
 *   - turn local DOM edits into changesets (USER_CHANGES) using OT
 *   - apply remote NEW_CHANGES, rebasing any in-flight local change
 *   - drive the toolbar (formatting), presence list, and chat
 *
 * Sync model (mirrors Etherpad's CollabClient):
 *   committedAtext / rev  -> last server-acknowledged document state
 *   one in-flight changeset at a time; further local edits are buffered and
 *   composed, then sent once the previous commit is acknowledged.
 */
'use strict';

(function () {
  const Changeset = window.Changeset;
  const AttributePool = window.AttributePool;
  const AttribsCodec = window.AttribsCodec;
  const EditorDom = window.EditorDom;

  // --- pad identity & persistent author token ---
  const padId = decodeURIComponent(location.pathname.split('/p/')[1] || '').replace(/\/.*$/, '');
  const TOKEN_KEY = 'etherpad_token';
  let token = localStorage.getItem(TOKEN_KEY);
  if (!token) {
    token = `t.${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
    localStorage.setItem(TOKEN_KEY, token);
  }
  const savedName = localStorage.getItem('etherpad_name') || '';

  // --- DOM refs ---
  const editorEl = document.getElementById('padeditor');
  const connStatus = document.getElementById('connStatus');
  const editor = new EditorDom(editorEl);

  // --- collaboration state ---
  let pool = new AttributePool();
  let committedAtext = { text: '\n', attribs: '' };
  let rev = 0;
  let authorId = null;
  let colorPalette = [];
  let myColorId = 0;

  let inflight = null; // changeset awaiting ACCEPT_COMMIT
  let buffer = null; // composed local changes not yet sent
  let applyingRemote = false; // guard to ignore input events during programmatic DOM updates

  // --- socket ---
  const socket = io({ transports: ['websocket', 'polling'] });

  const send = (payload) => socket.emit('message', payload);

  socket.on('connect', () => {
    setStatus('Connected');
    send({ type: 'CLIENT_READY', padId, token, userName: savedName || undefined });
  });
  socket.on('disconnect', () => setStatus('Disconnected — reconnecting…'));

  socket.on('message', (msg) => {
    switch (msg.type) {
      case 'CLIENT_VARS':
        return onClientVars(msg.data);
      case 'NEW_CHANGES':
        return onNewChanges(msg);
      case 'ACCEPT_COMMIT':
        return onAcceptCommit(msg);
      case 'USER_LIST':
        return renderUserList(msg.users);
      case 'USER_LEAVE':
        return; // USER_LIST follows
      case 'CHAT_MESSAGE':
        return onChatMessage(msg.message);
      case 'CHAT_MESSAGES':
        return msg.messages.forEach(onChatMessage);
      case 'SAVED_REVISIONS':
        return; // handled in timeslider
      case 'CURSOR_UPDATE':
        return onCursorUpdate(msg);
      case 'FORCE_RELOAD':
        return location.reload();
      case 'ERROR':
        // eslint-disable-next-line no-console
        return console.warn('server error:', msg.error);
      default:
        return;
    }
  });

  function setStatus(text) {
    connStatus.textContent = text;
    connStatus.className = 'conn-status' + (text === 'Connected' ? ' ok' : '');
    if (text === 'Connected') setTimeout(() => (connStatus.style.opacity = '0'), 1200);
    else connStatus.style.opacity = '1';
  }

  // --- handshake ---
  function onClientVars(data) {
    authorId = data.authorId;
    rev = data.rev;
    pool = new AttributePool().fromJsonable(data.apool);
    committedAtext = data.atext;
    colorPalette = data.colorPalette || [];
    myColorId = data.userColor || 0;

    renderCommitted();
    setupMyUser(data.userName);
    setStatus('Connected');

    // initial chat history
    if (data.initialChat) data.initialChat.forEach(onChatMessage);
  }

  function renderCommitted() {
    applyingRemote = true;
    const selBefore = editor.getSelectionOffsets();
    editor.render(committedAtext, pool);
    if (selBefore) editor.setSelectionOffsets(selBefore.start, selBefore.end);
    applyingRemote = false;
  }

  // --- local edit -> changeset ---
  // Compute a minimal splice changeset between committed text and current DOM text.
  function diffChangeset(oldText, newText) {
    let start = 0;
    const minLen = Math.min(oldText.length, newText.length);
    while (start < minLen && oldText[start] === newText[start]) start++;
    let endOld = oldText.length;
    let endNew = newText.length;
    while (endOld > start && endNew > start && oldText[endOld - 1] === newText[endNew - 1]) {
      endOld--;
      endNew--;
    }
    const ndel = endOld - start;
    const insert = newText.substring(start, endNew);
    if (ndel === 0 && insert === '') return null;
    return Changeset.makeSplice(oldText, start, ndel, insert, '', pool);
  }

  // The text the committed atext + buffer + inflight currently represent.
  function localBaseText() {
    let text = committedAtext.text;
    if (inflight) text = Changeset.applyToText(inflight, text);
    if (buffer) text = Changeset.applyToText(buffer, text);
    return text;
  }

  function handleLocalChange() {
    if (applyingRemote) return;
    const domText = editor.getDocText();
    const baseText = localBaseText();
    if (domText === baseText) return;
    const cs = diffChangeset(baseText, domText);
    if (!cs) return;
    bufferChange(cs);
    scheduleCommit();
  }

  function bufferChange(cs) {
    buffer = buffer ? Changeset.compose(buffer, cs, pool) : cs;
  }

  let commitTimer = null;
  function scheduleCommit() {
    if (commitTimer) return;
    commitTimer = setTimeout(() => {
      commitTimer = null;
      commitIfPossible();
    }, 250); // Etherpad batches edits ~ every 250ms-ish
  }

  function commitIfPossible() {
    if (inflight || !buffer) return;
    inflight = buffer;
    buffer = null;
    send({ type: 'USER_CHANGES', baseRev: rev, changeset: inflight });
  }

  function onAcceptCommit(msg) {
    // Our in-flight change is now committed as msg.newRev.
    if (inflight) {
      committedAtext = Changeset.applyToAText(inflight, committedAtext, pool);
    }
    rev = msg.newRev;
    inflight = null;
    // send any buffered edits next
    commitIfPossible();
  }

  function onNewChanges(msg) {
    // Merge remote changes into committed state and rebase local pending edits.
    const remotePool = new AttributePool().fromJsonable(msg.apool);
    // Adopt any new attributes into our pool.
    mergePool(remotePool);
    let remoteCs = msg.changeset;

    // Rebase in-flight and buffer on top of the remote change.
    if (inflight) {
      const newInflight = Changeset.follow(remoteCs, inflight, false, pool);
      const remoteForBuffer = Changeset.follow(inflight, remoteCs, true, pool);
      inflight = newInflight;
      remoteCs = remoteForBuffer;
    }
    if (buffer) {
      const newBuffer = Changeset.follow(remoteCs, buffer, false, pool);
      const remoteRemain = Changeset.follow(buffer, remoteCs, true, pool);
      buffer = newBuffer;
      remoteCs = remoteRemain;
      void remoteRemain;
    }

    committedAtext = Changeset.applyToAText(msg.changeset, committedAtext, pool);
    rev = msg.newRev;

    // Re-render: committed + inflight + buffer applied so the user keeps their edits.
    rerenderWithPending();
  }

  function rerenderWithPending() {
    applyingRemote = true;
    const sel = editor.getSelectionOffsets();
    let atext = committedAtext;
    if (inflight) atext = Changeset.applyToAText(inflight, atext, pool);
    if (buffer) atext = Changeset.applyToAText(buffer, atext, pool);
    editor.render(atext, pool);
    if (sel) editor.setSelectionOffsets(sel.start, sel.end);
    applyingRemote = false;
  }

  function mergePool(otherPool) {
    otherPool.eachAttrib((k, v) => pool.putAttrib([k, v]));
  }

  // --- input wiring ---
  editorEl.addEventListener('input', handleLocalChange);
  editorEl.addEventListener('keyup', () => sendCursor());
  editorEl.addEventListener('mouseup', () => sendCursor());

  // Ensure there is always at least one line block.
  editorEl.addEventListener('keydown', (e) => {
    handleShortcut(e);
  });

  // --- formatting: apply an attribute changeset over the current selection ---
  function applyInlineAttribute(key, value) {
    const sel = editor.getSelectionOffsets();
    if (!sel || sel.start === sel.end) return; // need a range
    const baseAtext = currentAtext();
    const cs = buildAttributeChangeset(baseAtext, sel.start, sel.end, { [key]: value });
    if (!cs) return;
    bufferChange(cs);
    rerenderWithPending();
    editor.setSelectionOffsets(sel.start, sel.end);
    scheduleCommit();
  }

  function toggleInlineAttribute(key) {
    const sel = editor.getSelectionOffsets();
    if (!sel || sel.start === sel.end) return;
    const baseAtext = currentAtext();
    // Determine if the whole selection already has the attribute => toggle off.
    const ca = AttribsCodec.charAttribArray(baseAtext);
    let allSet = true;
    for (let i = sel.start; i < sel.end; i++) {
      const attrs = AttribsCodec.decodeAttribs(ca[i] || '', pool);
      if (!attrs[key]) { allSet = false; break; }
    }
    applyInlineAttribute(key, allSet ? '' : 'true');
  }

  function currentAtext() {
    let atext = committedAtext;
    if (inflight) atext = Changeset.applyToAText(inflight, atext, pool);
    if (buffer) atext = Changeset.applyToAText(buffer, atext, pool);
    return atext;
  }

  /**
   * Build a changeset that, applied to `atext`, sets attribute(s) on the
   * character range [start,end). Produces "=" ops carrying the attribute.
   */
  function buildAttributeChangeset(atext, start, end, attrsObj) {
    const text = atext.text;
    const oldLen = text.length;
    const assem = Changeset.mergingOpAssembler();
    const attribStr = AttribsCodec.encodeAttribs(attrsObj, pool);
    if (!attribStr && !Object.values(attrsObj).some((v) => v === '')) return null;

    // helper to emit a keep op for a text slice with optional attribs
    const emit = (from, to, attribs) => {
      if (to <= from) return;
      const slice = text.substring(from, to);
      Changeset.appendOpWithText(assem, '=', slice, attribs, pool);
    };
    emit(0, start, '');
    emit(start, end, attribStr);
    emit(end, oldLen, '');
    const ops = assem.toString();
    return Changeset.pack(oldLen, oldLen, ops, '');
  }

  /** Apply a line-level attribute (heading/list/align) to the selected lines. */
  function applyLineAttribute(key, value) {
    const sel = editor.getSelectionOffsets() || { start: 0, end: 0 };
    const atext = currentAtext();
    const text = atext.text;
    // find line boundaries (positions of the trailing newline for each line)
    const lineNewlines = [];
    for (let i = 0; i < text.length; i++) if (text[i] === '\n') lineNewlines.push(i);

    // which lines are touched
    const oldLen = text.length;
    const assem = Changeset.mergingOpAssembler();
    const attribStr = AttribsCodec.encodeAttribs({ [key]: value }, pool);

    let pos = 0;
    let lineStart = 0;
    for (let li = 0; li < lineNewlines.length; li++) {
      const nl = lineNewlines[li];
      const lineEnd = nl; // exclusive of newline
      const touched = sel.start <= lineEnd && sel.end >= lineStart;
      // keep the line text unchanged
      Changeset.appendOpWithText(assem, '=', text.substring(pos, nl), '', pool);
      // the newline carries the line attribute
      Changeset.appendOpWithText(assem, '=', '\n', touched ? attribStr : '', pool);
      pos = nl + 1;
      lineStart = nl + 1;
    }
    const ops = assem.toString();
    const cs = Changeset.pack(oldLen, oldLen, ops, '');
    bufferChange(cs);
    rerenderWithPending();
    editor.setSelectionOffsets(sel.start, sel.end);
    scheduleCommit();
  }

  // --- toolbar ---
  document.querySelectorAll('[data-cmd]').forEach((el) => {
    if (el.tagName === 'SELECT') {
      el.addEventListener('change', () => {
        applyLineAttribute('heading', el.value);
        el.selectedIndex = 0;
      });
      return;
    }
    el.addEventListener('mousedown', (e) => e.preventDefault()); // keep selection
    el.addEventListener('click', () => runCommand(el.dataset.cmd));
  });

  function runCommand(cmd) {
    switch (cmd) {
      case 'bold': return toggleInlineAttribute('bold');
      case 'italic': return toggleInlineAttribute('italic');
      case 'underline': return toggleInlineAttribute('underline');
      case 'strikethrough': return toggleInlineAttribute('strikethrough');
      case 'insertunorderedlist': return applyLineAttribute('list', 'bullet');
      case 'insertorderedlist': return applyLineAttribute('list', 'number');
      case 'indent': return applyLineAttribute('list', 'indent');
      case 'outdent': return applyLineAttribute('list', '');
      case 'align-left': return applyLineAttribute('align', 'left');
      case 'align-center': return applyLineAttribute('align', 'center');
      case 'align-right': return applyLineAttribute('align', 'right');
      case 'link': return insertLink();
      case 'undo': return document.execCommand('undo');
      case 'redo': return document.execCommand('redo');
      default: return;
    }
  }

  function insertLink() {
    const sel = editor.getSelectionOffsets();
    if (!sel || sel.start === sel.end) {
      alert('Select some text first to turn it into a link.');
      return;
    }
    const url = prompt('Link URL:', 'https://');
    if (!url) return;
    applyInlineAttribute('link', url);
  }

  // --- keyboard shortcuts (match Etherpad) ---
  function handleShortcut(e) {
    const mod = e.ctrlKey || e.metaKey;
    if (!mod) return;
    const k = e.key.toLowerCase();
    if (k === 'b') { e.preventDefault(); toggleInlineAttribute('bold'); }
    else if (k === 'i') { e.preventDefault(); toggleInlineAttribute('italic'); }
    else if (k === 'u') { e.preventDefault(); toggleInlineAttribute('underline'); }
    // undo/redo/copy/paste/select-all use the browser defaults (Ctrl+Z/Y/C/V/A)
  }

  // --- presence ---
  function setupMyUser(name) {
    const swatch = document.getElementById('myColorSwatch');
    const nameInput = document.getElementById('myNameInput');
    swatch.style.background = colorPalette[myColorId] || '#888';
    nameInput.value = name || savedName || '';
    nameInput.addEventListener('change', () => {
      const v = nameInput.value.trim();
      localStorage.setItem('etherpad_name', v);
      send({ type: 'USERINFO_UPDATE', name: v });
    });
  }

  function renderUserList(users) {
    const ul = document.getElementById('users');
    const count = document.getElementById('userCount');
    count.textContent = String(users.length);
    ul.innerHTML = '';
    users.forEach((u) => {
      const li = document.createElement('li');
      li.className = 'user';
      const sw = document.createElement('span');
      sw.className = 'color-swatch';
      sw.style.background = colorPalette[u.colorId] || '#888';
      const nm = document.createElement('span');
      nm.className = 'user-name';
      nm.textContent = (u.name || 'Unnamed') + (u.authorId === authorId ? ' (you)' : '');
      li.appendChild(sw);
      li.appendChild(nm);
      ul.appendChild(li);
    });
  }

  document.getElementById('usersBtn').addEventListener('click', () => {
    document.getElementById('userlist').classList.toggle('hidden');
  });

  // --- cursor presence (lightweight) ---
  let cursorTimer = null;
  function sendCursor() {
    if (cursorTimer) return;
    cursorTimer = setTimeout(() => {
      cursorTimer = null;
      const sel = editor.getSelectionOffsets();
      if (sel) send({ type: 'CURSOR_UPDATE', position: sel.start });
    }, 200);
  }
  function onCursorUpdate() { /* could render remote carets; presence list suffices */ }

  // --- chat ---
  const chatbox = document.getElementById('chatbox');
  document.getElementById('chatBtn').addEventListener('click', () => {
    chatbox.classList.toggle('hidden');
    document.getElementById('chatInput').focus();
  });
  document.getElementById('chatCloseBtn').addEventListener('click', () => chatbox.classList.add('hidden'));
  document.getElementById('chatForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = document.getElementById('chatInput');
    const text = input.value.trim();
    if (!text) return;
    send({ type: 'CHAT_MESSAGE', text });
    input.value = '';
  });

  function onChatMessage(m) {
    const box = document.getElementById('chatMessages');
    const div = document.createElement('div');
    div.className = 'chat-msg';
    const time = new Date(m.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    div.innerHTML = `<span class="chat-author">${escapeHtml(m.userName || 'Unnamed')}</span>` +
      `<span class="chat-time">${time}</span>` +
      `<div class="chat-text">${escapeHtml(m.text)}</div>`;
    box.appendChild(div);
    box.scrollTop = box.scrollHeight;
  }

  function escapeHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  // --- history button ---
  document.getElementById('timesliderBtn').addEventListener('click', () => {
    window.location.href = `/p/${encodeURIComponent(padId)}/timeslider`;
  });

  // --- import / export modal ---
  const ieModal = document.getElementById('ieModal');
  document.getElementById('importExportBtn').addEventListener('click', () => {
    document.getElementById('exportTxt').href = `/p/${encodeURIComponent(padId)}/export/txt`;
    document.getElementById('exportHtml').href = `/p/${encodeURIComponent(padId)}/export/html`;
    ieModal.classList.remove('hidden');
  });
  document.getElementById('ieCloseBtn').addEventListener('click', () => ieModal.classList.add('hidden'));
  ieModal.addEventListener('click', (e) => { if (e.target === ieModal) ieModal.classList.add('hidden'); });

  document.getElementById('importFile').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const text = await file.text();
    const isHtml = /\.html?$/i.test(file.name);
    await fetch(`/p/${encodeURIComponent(padId)}/import?type=${isHtml ? 'html' : 'txt'}&token=${encodeURIComponent(token)}`, {
      method: 'POST',
      headers: { 'Content-Type': isHtml ? 'text/html' : 'text/plain' },
      body: text,
    });
    ieModal.classList.add('hidden');
  });
})();
