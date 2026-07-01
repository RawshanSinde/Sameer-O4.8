/**
 * timeslider.js - revision history viewer (Etherpad's timeslider)
 * ---------------------------------------------------------------
 * Loads the list of revisions for a pad and lets the user scrub through them
 * with a slider. Each revision is fetched on demand and rendered read-only.
 * The "Restore this revision" button appends the selected revision's content
 * as a new head revision (non-destructive history).
 */
'use strict';

(function () {
  const AttributePool = window.AttributePool;
  const EditorDom = window.EditorDom;

  const padId = decodeURIComponent(location.pathname.split('/p/')[1] || '').replace(/\/.*$/, '');
  const editor = new EditorDom(document.getElementById('padeditor'));

  const slider = document.getElementById('revSlider');
  const revLabel = document.getElementById('revLabel');
  const revMeta = document.getElementById('revMeta');

  let head = 0;
  let revisions = [];
  let current = 0;
  const cache = new Map();

  document.getElementById('backBtn').href = `/p/${encodeURIComponent(padId)}`;

  fetch(`/api/p/${encodeURIComponent(padId)}/revisions`)
    .then((r) => r.json())
    .then((data) => {
      head = data.head;
      revisions = data.revisions || [];
      slider.max = String(head);
      slider.value = String(head);
      goTo(head);
    });

  function goTo(n) {
    current = Math.max(0, Math.min(head, n));
    slider.value = String(current);
    revLabel.textContent = `Revision ${current}`;
    const meta = revisions[current];
    if (meta) {
      const when = meta.timestamp ? new Date(meta.timestamp).toLocaleString() : '';
      revMeta.textContent = when ? `• ${when}` : '';
    } else {
      revMeta.textContent = '';
    }
    loadRevision(current);
  }

  function loadRevision(n) {
    if (cache.has(n)) return render(cache.get(n));
    fetch(`/api/p/${encodeURIComponent(padId)}/rev/${n}`)
      .then((r) => r.json())
      .then((data) => {
        const pool = new AttributePool().fromJsonable(data.apool);
        const payload = { atext: data.atext, pool };
        cache.set(n, payload);
        if (n === current) render(payload);
      });
  }

  function render(payload) {
    editor.render(payload.atext, payload.pool);
  }

  slider.addEventListener('input', () => goTo(parseInt(slider.value, 10)));
  document.getElementById('firstBtn').addEventListener('click', () => goTo(0));
  document.getElementById('prevBtn').addEventListener('click', () => goTo(current - 1));
  document.getElementById('nextBtn').addEventListener('click', () => goTo(current + 1));
  document.getElementById('lastBtn').addEventListener('click', () => goTo(head));

  document.getElementById('restoreBtn').addEventListener('click', () => {
    if (!confirm(`Restore revision ${current} as the latest version?`)) return;
    const token = localStorage.getItem('etherpad_token') || 't.restore';
    fetch(`/api/p/${encodeURIComponent(padId)}/restore/${current}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    })
      .then((r) => r.json())
      .then(() => {
        window.location.href = `/p/${encodeURIComponent(padId)}`;
      });
  });
})();
