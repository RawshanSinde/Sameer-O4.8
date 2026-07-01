/**
 * Server entry point
 * ------------------
 * Wires up Express (HTTP + REST API + static assets), Socket.IO (real-time
 * collaboration) and the SQLite-backed database. Mirrors Etherpad's server.ts
 * responsibilities at a smaller scale.
 *
 * Routes:
 *   GET  /                          landing page (create / open a pad)
 *   GET  /p/:padId                  the pad editor (auto-creates the pad)
 *   GET  /p/:padId/timeslider       revision history view
 *   GET  /p/:padId/export/txt       export plain text
 *   GET  /p/:padId/export/html      export HTML
 *   POST /p/:padId/import           import txt/html into the pad
 *   GET  /api/pads                  list all pads
 *   GET  /api/p/:padId/revisions    list revisions metadata
 *   GET  /api/p/:padId/rev/:n       get text at a revision
 *   POST /api/p/:padId/restore/:n   restore a revision (append as new rev)
 */
'use strict';

const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');

const DB = require('./db/DB');
const PadManager = require('./db/PadManager');
const AuthorManager = require('./db/AuthorManager');
const PadMessageHandler = require('./handler/PadMessageHandler');
const ExportHandler = require('./handler/ExportHandler');
const ImportHandler = require('./handler/ImportHandler');
const Changeset = require('../shared/Changeset');

const PORT = process.env.PORT || 3201;
const DB_FILE = process.env.DB_FILE || path.join(__dirname, '..', 'var', 'etherpad.db');

// --- Core services ---
const db = new DB(DB_FILE);
const padManager = new PadManager(db);
const authorManager = new AuthorManager(db);

const app = express();
app.use(express.json({ limit: '5mb' }));
app.use(express.text({ type: ['text/*', 'text/html'], limit: '5mb' }));

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
app.use('/static', express.static(PUBLIC_DIR));
// Serve the shared changeset library to the browser.
app.use('/shared', express.static(path.join(__dirname, '..', 'shared')));

// --- HTML pages ---
app.get('/', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'index.html')));

app.get('/p/:padId', (req, res) => {
  // Auto-create the pad (Etherpad behaviour) and serve the editor shell.
  if (!padManager.isValidPadId(req.params.padId)) return res.status(400).send('Invalid pad name');
  padManager.getPad(req.params.padId);
  res.sendFile(path.join(PUBLIC_DIR, 'pad.html'));
});

app.get('/p/:padId/timeslider', (req, res) => {
  if (!padManager.isValidPadId(req.params.padId)) return res.status(400).send('Invalid pad name');
  padManager.getPad(req.params.padId);
  res.sendFile(path.join(PUBLIC_DIR, 'timeslider.html'));
});

// --- Export ---
app.get('/p/:padId/export/txt', (req, res) => {
  const { pad } = padManager.getPad(req.params.padId);
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${req.params.padId}.txt"`);
  res.send(ExportHandler.getText(pad));
});

app.get('/p/:padId/export/html', (req, res) => {
  const { pad } = padManager.getPad(req.params.padId);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${req.params.padId}.html"`);
  res.send(ExportHandler.getHtml(pad, req.params.padId));
});

// --- Import ---
app.post('/p/:padId/import', (req, res) => {
  const { pad } = padManager.getPad(req.params.padId);
  const type = (req.query.type === 'html' ? 'html' : 'txt');
  const content = typeof req.body === 'string' ? req.body : (req.body && req.body.content) || '';
  const token = (req.query.token) || 't.import';
  const authorId = authorManager.getAuthorForToken(token);
  const newRev = ImportHandler.importContent(pad, content, type, authorId);
  // Notify connected clients so they reload to the imported revision.
  messageHandler.broadcastToPad(pad.id, { type: 'FORCE_RELOAD' });
  res.json({ ok: true, newRev });
});

// --- REST API ---
app.get('/api/pads', (req, res) => {
  res.json({ pads: padManager.listAllPads() });
});

app.get('/api/p/:padId/revisions', (req, res) => {
  const { pad } = padManager.getPad(req.params.padId);
  res.json({
    head: pad.getHeadRevisionNumber(),
    revisions: pad.listRevisions(),
    savedRevisions: pad.savedRevisions,
  });
});

app.get('/api/p/:padId/rev/:n', (req, res) => {
  const { pad } = padManager.getPad(req.params.padId);
  const n = parseInt(req.params.n, 10);
  const rec = pad.getRevision(n);
  res.json({
    rev: n,
    text: pad.getTextAtRevision(n),
    atext: rec ? rec.atext : pad.atext,
    apool: rec ? rec.pool : pad.pool.toJsonable(),
  });
});

app.post('/api/p/:padId/restore/:n', (req, res) => {
  const { pad } = padManager.getPad(req.params.padId);
  const n = parseInt(req.params.n, 10);
  const targetText = pad.getTextAtRevision(n);
  const token = (req.body && req.body.token) || 't.restore';
  const authorId = authorManager.getAuthorForToken(token);
  const oldText = pad.atext.text;
  const cs = Changeset.makeSplice(oldText, 0, oldText.length - 1, targetText.slice(0, -1), '', pad.pool);
  const newRev = pad.appendRevision(cs, authorId);
  messageHandler.broadcastToPad(pad.id, { type: 'FORCE_RELOAD' });
  res.json({ ok: true, newRev });
});

// --- HTTP + Socket.IO ---
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });
const messageHandler = new PadMessageHandler({ io, padManager, authorManager });
messageHandler.attach();

server.listen(PORT, () => {
  // eslint-disable-next-line no-console
  console.log(`Etherpad recreation listening on http://localhost:${PORT}`);
});

module.exports = { app, server, db, padManager, authorManager };
