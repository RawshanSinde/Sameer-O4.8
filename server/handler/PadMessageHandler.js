/**
 * PadMessageHandler - the real-time collaboration engine
 * ------------------------------------------------------
 * Mirrors Etherpad's PadMessageHandler.ts. It owns the Socket.IO message
 * protocol used between the client editor and the server:
 *
 *   Client -> Server
 *     CLIENT_READY              join a pad; server replies CLIENT_VARS
 *     USER_CHANGES              a changeset generated against baseRev
 *     USERINFO_UPDATE           name/colour change
 *     CHAT_MESSAGE              send a chat message
 *     GET_CHAT_MESSAGES         request chat history page
 *     SAVE_REVISION             star/save current revision
 *
 *   Server -> Client
 *     CLIENT_VARS               full initial state (atext, pool, rev, users...)
 *     NEW_CHANGES               a committed changeset to apply (with author)
 *     ACCEPT_COMMIT             ack of this client's own change (newRev)
 *     USER_NEWINFO / USER_LEAVE presence updates
 *     CHAT_MESSAGE              broadcast chat
 *
 * Server-side OT: each pad has a linear sequence of revisions. When a client
 * submits a changeset based on revision `baseRev` that is older than head, the
 * server transforms (follows) it through every intervening revision so it
 * applies cleanly to head — exactly Etherpad's approach.
 */
'use strict';

const Changeset = require('../../shared/Changeset');
const AttributePool = require('../../shared/AttributePool');

class PadMessageHandler {
  constructor({ io, padManager, authorManager }) {
    this.io = io;
    this.padManager = padManager;
    this.authorManager = authorManager;
    // socket.id -> session { padId, authorId, name, colorId, rev }
    this.sessions = new Map();
    // padId -> Set<socket.id>
    this.pad2sessions = new Map();
  }

  attach() {
    this.io.on('connection', (socket) => this.handleConnection(socket));
  }

  handleConnection(socket) {
    socket.on('message', (msg) => {
      try {
        this.handleMessage(socket, msg);
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error('message error:', err);
        socket.emit('message', { type: 'ERROR', error: String(err.message || err) });
      }
    });
    socket.on('disconnect', () => this.handleDisconnect(socket));
  }

  send(socket, payload) {
    socket.emit('message', payload);
  }

  broadcastToPad(padId, payload, exceptSocketId) {
    const set = this.pad2sessions.get(padId);
    if (!set) return;
    for (const sid of set) {
      if (sid === exceptSocketId) continue;
      const s = this.io.sockets.sockets.get(sid);
      if (s) s.emit('message', payload);
    }
  }

  handleMessage(socket, msg) {
    if (!msg || typeof msg !== 'object') return;
    switch (msg.type) {
      case 'CLIENT_READY':
        return this.handleClientReady(socket, msg);
      case 'USER_CHANGES':
        return this.handleUserChanges(socket, msg);
      case 'USERINFO_UPDATE':
        return this.handleUserInfoUpdate(socket, msg);
      case 'CHAT_MESSAGE':
        return this.handleChatMessage(socket, msg);
      case 'GET_CHAT_MESSAGES':
        return this.handleGetChatMessages(socket, msg);
      case 'SAVE_REVISION':
        return this.handleSaveRevision(socket, msg);
      case 'CURSOR_UPDATE':
        return this.handleCursorUpdate(socket, msg);
      default:
        break;
    }
  }

  // --- CLIENT_READY: join pad, send initial state ---
  handleClientReady(socket, msg) {
    const padId = msg.padId;
    if (!this.padManager.isValidPadId(padId)) {
      return this.send(socket, { type: 'ERROR', error: 'invalid pad id' });
    }
    const token = msg.token || `t.${Math.random().toString(36).slice(2)}`;
    const authorId = this.authorManager.getAuthorForToken(token);
    if (msg.userName) this.authorManager.setAuthorName(authorId, msg.userName);

    const { pad } = this.padManager.getPad(padId);
    this.authorManager.addPad(authorId, padId);
    const author = this.authorManager.getAuthor(authorId);

    // Register session
    socket.join(padId);
    const session = {
      padId,
      authorId,
      token,
      name: author.name,
      colorId: author.colorId,
      rev: pad.getHeadRevisionNumber(),
    };
    this.sessions.set(socket.id, session);
    if (!this.pad2sessions.has(padId)) this.pad2sessions.set(padId, new Set());
    this.pad2sessions.get(padId).add(socket.id);

    // Build CLIENT_VARS
    this.send(socket, {
      type: 'CLIENT_VARS',
      data: {
        padId,
        authorId,
        token,
        rev: pad.getHeadRevisionNumber(),
        atext: pad.atext,
        apool: pad.pool.toJsonable(),
        colorPalette: this.authorManager.constructor.colorPalette,
        userColor: author.colorId,
        userName: author.name,
        publicStatus: pad.publicStatus,
        chatHead: pad.chatHead,
        savedRevisions: pad.savedRevisions,
        initialChat: pad.getChatMessages(Math.max(0, pad.chatHead - 99), pad.chatHead),
      },
    });

    // Notify others & send the new user the existing user list.
    this.sendUserList(socket, padId);
    this.broadcastUserNewInfo(padId);
  }

  collectUsers(padId) {
    const set = this.pad2sessions.get(padId) || new Set();
    const users = [];
    const seen = new Set();
    for (const sid of set) {
      const s = this.sessions.get(sid);
      if (!s) continue;
      if (seen.has(s.authorId)) continue;
      seen.add(s.authorId);
      users.push({
        authorId: s.authorId,
        name: s.name,
        colorId: s.colorId,
      });
    }
    return users;
  }

  sendUserList(socket, padId) {
    this.send(socket, { type: 'USER_LIST', users: this.collectUsers(padId) });
  }

  broadcastUserNewInfo(padId) {
    const users = this.collectUsers(padId);
    this.broadcastToPad(padId, { type: 'USER_LIST', users });
  }

  // --- USER_CHANGES: apply a changeset with server-side OT ---
  handleUserChanges(socket, msg) {
    const session = this.sessions.get(socket.id);
    if (!session) return;
    const { pad } = this.padManager.getPad(session.padId);
    const pool = pad.pool;

    let baseRev = msg.baseRev;
    let changeset = msg.changeset;

    // Validate structurally.
    try {
      Changeset.checkRep(changeset);
    } catch (err) {
      return this.send(socket, { type: 'ERROR', error: `invalid changeset: ${err.message}` });
    }

    const headRev = pad.getHeadRevisionNumber();
    // Transform the incoming changeset through any revisions it hasn't seen.
    for (let r = baseRev + 1; r <= headRev; r++) {
      const rec = pad.getRevision(r);
      if (!rec) continue;
      // follow(committed, incoming): rebase incoming on top of committed.
      changeset = Changeset.follow(rec.changeset, changeset, false, pool);
    }

    // If the changeset is now a no-op (only keeps), skip creating a revision
    // but still ack the client so it advances its rev pointer.
    const unpacked = Changeset.unpack(changeset);
    const isNoOp = !/[-+]/.test(unpacked.ops);

    let newRev = headRev;
    if (!isNoOp) {
      newRev = pad.appendRevision(changeset, session.authorId);
    }
    session.rev = newRev;

    // Ack the author with the (possibly transformed) changeset and new rev.
    this.send(socket, {
      type: 'ACCEPT_COMMIT',
      newRev,
    });

    if (!isNoOp) {
      // Broadcast to everyone else so they can apply.
      this.broadcastToPad(
        session.padId,
        {
          type: 'NEW_CHANGES',
          newRev,
          changeset,
          author: session.authorId,
          apool: pool.toJsonable(),
        },
        socket.id
      );
    }
  }

  // --- USERINFO_UPDATE: name / colour change ---
  handleUserInfoUpdate(socket, msg) {
    const session = this.sessions.get(socket.id);
    if (!session) return;
    if (typeof msg.name === 'string') {
      session.name = msg.name;
      this.authorManager.setAuthorName(session.authorId, msg.name);
    }
    if (typeof msg.colorId === 'number') {
      session.colorId = msg.colorId;
      this.authorManager.setAuthorColorId(session.authorId, msg.colorId);
    }
    this.broadcastUserNewInfo(session.padId);
  }

  // --- Chat ---
  handleChatMessage(socket, msg) {
    const session = this.sessions.get(socket.id);
    if (!session) return;
    const { pad } = this.padManager.getPad(session.padId);
    const text = String(msg.text || '').slice(0, 4000);
    if (!text.trim()) return;
    const chatMessage = {
      text,
      authorId: session.authorId,
      userName: session.name,
      time: Date.now(),
    };
    pad.appendChatMessage(chatMessage);
    this.broadcastToPad(session.padId, { type: 'CHAT_MESSAGE', message: chatMessage });
  }

  handleGetChatMessages(socket, msg) {
    const session = this.sessions.get(socket.id);
    if (!session) return;
    const { pad } = this.padManager.getPad(session.padId);
    const start = Math.max(0, msg.start || 0);
    const end = msg.end != null ? msg.end : pad.chatHead;
    this.send(socket, {
      type: 'CHAT_MESSAGES',
      messages: pad.getChatMessages(start, end),
    });
  }

  // --- Saved revisions / restore ---
  handleSaveRevision(socket, msg) {
    const session = this.sessions.get(socket.id);
    if (!session) return;
    const { pad } = this.padManager.getPad(session.padId);
    pad.addSavedRevision(pad.getHeadRevisionNumber(), session.authorId, msg.label);
    this.broadcastToPad(session.padId, {
      type: 'SAVED_REVISIONS',
      savedRevisions: pad.savedRevisions,
    });
  }

  // --- Cursor position broadcast (presence awareness) ---
  handleCursorUpdate(socket, msg) {
    const session = this.sessions.get(socket.id);
    if (!session) return;
    this.broadcastToPad(
      session.padId,
      {
        type: 'CURSOR_UPDATE',
        authorId: session.authorId,
        colorId: session.colorId,
        name: session.name,
        position: msg.position,
      },
      socket.id
    );
  }

  handleDisconnect(socket) {
    const session = this.sessions.get(socket.id);
    if (!session) return;
    const set = this.pad2sessions.get(session.padId);
    if (set) {
      set.delete(socket.id);
      if (set.size === 0) this.pad2sessions.delete(session.padId);
    }
    this.sessions.delete(socket.id);
    this.broadcastToPad(session.padId, { type: 'USER_LEAVE', authorId: session.authorId });
    this.broadcastUserNewInfo(session.padId);
  }
}

module.exports = PadMessageHandler;
void AttributePool;
