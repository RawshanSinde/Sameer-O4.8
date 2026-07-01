/**
 * Unit tests for the Changeset (Easysync) engine and the Pad model.
 * Run with: npm test
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs');

const Changeset = require('../shared/Changeset');
const AttributePool = require('../shared/AttributePool');
const DB = require('../server/db/DB');
const PadManager = require('../server/db/PadManager');

test('makeSplice + applyToText: basic insert', () => {
  const pool = new AttributePool();
  const cs = Changeset.makeSplice('hello\n', 5, 0, ' world', '', pool);
  assert.strictEqual(Changeset.applyToText(cs, 'hello\n'), 'hello world\n');
});

test('makeSplice + applyToText: delete', () => {
  const pool = new AttributePool();
  const cs = Changeset.makeSplice('hello world\n', 5, 6, '', '', pool);
  assert.strictEqual(Changeset.applyToText(cs, 'hello world\n'), 'hello\n');
});

test('compose: two sequential inserts', () => {
  const pool = new AttributePool();
  const cs1 = Changeset.makeSplice('\n', 0, 0, 'abc', '', pool);
  const after1 = Changeset.applyToText(cs1, '\n');
  const cs2 = Changeset.makeSplice(after1, 3, 0, 'def', '', pool);
  const composed = Changeset.compose(cs1, cs2, pool);
  assert.strictEqual(Changeset.applyToText(composed, '\n'), 'abcdef\n');
});

test('follow: concurrent inserts converge', () => {
  const pool = new AttributePool();
  const base = 'XY\n';
  // userA inserts "a" at pos 0; userB inserts "b" at pos 2
  const csA = Changeset.makeSplice(base, 0, 0, 'a', '', pool);
  const csB = Changeset.makeSplice(base, 2, 0, 'b', '', pool);
  // server applies A first, then transforms B over A
  const afterA = Changeset.applyToText(csA, base);
  const bFollow = Changeset.follow(csA, csB, false, pool);
  const afterB = Changeset.applyToText(bFollow, afterA);
  assert.strictEqual(afterB, 'aXYb\n');
});

test('Pad: create, append revisions, timeslider text', () => {
  const tmp = path.join(__dirname, 'tmp-test.db');
  if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
  const db = new DB(tmp);
  const pm = new PadManager(db);

  const { pad, created } = pm.getPad('testpad');
  assert.strictEqual(created, true);
  assert.strictEqual(pad.text(), '\n');

  const cs = Changeset.makeSplice(pad.text(), 0, 0, 'Hello', '', pad.pool);
  const rev = pad.appendRevision(cs, 'a.author1');
  assert.strictEqual(pad.text(), 'Hello\n');
  assert.strictEqual(rev, pad.getHeadRevisionNumber());

  // text at revision 0 (empty) differs from head
  assert.strictEqual(pad.getTextAtRevision(0), '\n');
  assert.strictEqual(pad.getTextAtRevision(rev), 'Hello\n');

  db.close();
  fs.unlinkSync(tmp);
});

test('Pad: chat persistence', () => {
  const tmp = path.join(__dirname, 'tmp-chat.db');
  if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
  const db = new DB(tmp);
  const pm = new PadManager(db);
  const { pad } = pm.getPad('chatpad');
  pad.appendChatMessage({ text: 'hi', authorId: 'a.1', userName: 'Bob', time: Date.now() });
  pad.appendChatMessage({ text: 'yo', authorId: 'a.2', userName: 'Al', time: Date.now() });
  const msgs = pad.getChatMessages(0, pad.chatHead);
  assert.strictEqual(msgs.length, 2);
  assert.strictEqual(msgs[0].text, 'hi');
  db.close();
  fs.unlinkSync(tmp);
});
