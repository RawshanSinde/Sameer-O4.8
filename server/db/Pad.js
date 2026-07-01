/**
 * Pad - the core collaborative document model
 * -------------------------------------------
 * Mirrors Etherpad's Pad.ts. A pad holds:
 *   - atext: the attributed text (plain text + an attributes line for the editor)
 *   - pool:  the AttributePool for this pad
 *   - head:  the current (latest) revision number
 *   - revisions: stored as pad:PADID:revs:N
 *   - chat messages: stored as pad:PADID:chat:N
 *
 * For simplicity and faithfulness we store, per revision, the changeset that
 * produced it plus the resulting plain text (so the timeslider can jump to any
 * revision without replaying from zero).
 */
'use strict';

const Changeset = require('../../shared/Changeset');
const AttributePool = require('../../shared/AttributePool');

class Pad {
  constructor(id, db) {
    this.id = id;
    this.db = db;
    this.head = -1;
    this.atext = { text: '\n', attribs: '' };
    this.pool = new AttributePool();
    this.chatHead = -1;
    this.savedRevisions = [];
    this.publicStatus = false;
    this.created = Date.now();
  }

  /** Initialise a brand-new pad with optional starting text. */
  init(text) {
    const existing = this.db.get(`pad:${this.id}`);
    if (existing) {
      this.head = existing.head;
      this.atext = existing.atext;
      this.pool = new AttributePool().fromJsonable(existing.pool);
      this.chatHead = existing.chatHead != null ? existing.chatHead : -1;
      this.savedRevisions = existing.savedRevisions || [];
      this.publicStatus = !!existing.publicStatus;
      this.created = existing.created || Date.now();
      return false; // not newly created
    }
    // Brand new pad
    this.created = Date.now();
    this.atext = { text: '\n', attribs: Changeset.makeAttribution('\n') };
    this.head = -1;
    const startText = text ? (text.endsWith('\n') ? text : `${text}\n`) : '';
    if (startText) {
      // Revision 0 is the keyframe that creates the initial content.
      const cs = Changeset.makeSplice('\n', 0, 0, startText.slice(0, -1), '', this.pool);
      this.appendRevision(cs, null);
    } else {
      // empty pad still has revision 0 = identity keyframe
      this.appendRevision(Changeset.identity(1), null);
    }
    this.saveToDB();
    return true; // newly created
  }


  /** Current plain text of the pad. */
  text() {
    return this.atext.text;
  }

  /** Number of revisions (head + 1). */
  getHeadRevisionNumber() {
    return this.head;
  }

  /**
   * Apply a changeset authored by `authorId`, creating a new revision.
   * Returns the new revision number.
   */
  appendRevision(changeset, authorId) {
    const newRev = this.head + 1;
    // Apply to the attributed text, carrying inline formatting forward.
    const newAtext = Changeset.applyToAText(changeset, this.atext, this.pool);
    this.atext = newAtext;
    this.head = newRev;

    const revRecord = {
      changeset,
      meta: {
        author: authorId || '',
        timestamp: Date.now(),
      },
      // Store the full atext at this revision for fast timeslider access.
      atext: newAtext,
      text: newAtext.text,
      pool: this.pool.toJsonable(),
    };
    this.db.set(`pad:${this.id}:revs:${newRev}`, revRecord);
    this.saveToDB();
    return newRev;
  }


  /** Retrieve a stored revision record. */
  getRevision(revNum) {
    return this.db.get(`pad:${this.id}:revs:${revNum}`);
  }

  /** Get the plain text at a particular revision (for the timeslider). */
  getTextAtRevision(revNum) {
    if (revNum < 0) return '\n';
    if (revNum >= this.head) return this.atext.text;
    const rec = this.getRevision(revNum);
    return rec ? rec.text : this.atext.text;
  }

  /** List revision metadata for the history UI. */
  listRevisions() {
    const out = [];
    for (let i = 0; i <= this.head; i++) {
      const rec = this.getRevision(i);
      out.push({
        rev: i,
        author: rec ? rec.meta.author : '',
        timestamp: rec ? rec.meta.timestamp : 0,
      });
    }
    return out;
  }

  // --- Chat ---
  appendChatMessage(msg) {
    this.chatHead += 1;
    this.db.set(`pad:${this.id}:chat:${this.chatHead}`, msg);
    this.saveToDB();
    return this.chatHead;
  }

  getChatMessage(num) {
    return this.db.get(`pad:${this.id}:chat:${num}`);
  }

  /** Return the last `count` chat messages (or all). */
  getChatMessages(start, end) {
    const s = start != null ? start : 0;
    const e = end != null ? end : this.chatHead;
    const out = [];
    for (let i = s; i <= e; i++) {
      const m = this.getChatMessage(i);
      if (m) out.push(m);
    }
    return out;
  }

  // --- Saved (starred) revisions for restore ---
  addSavedRevision(revNum, authorId, label) {
    this.savedRevisions.push({
      revNum,
      savedById: authorId,
      label: label || `Saved revision`,
      timestamp: Date.now(),
    });
    this.saveToDB();
  }

  setPublicStatus(status) {
    this.publicStatus = !!status;
    this.saveToDB();
  }

  /** Persist pad metadata. */
  saveToDB() {
    this.db.set(`pad:${this.id}`, {
      head: this.head,
      atext: this.atext,
      pool: this.pool.toJsonable(),
      chatHead: this.chatHead,
      savedRevisions: this.savedRevisions,
      publicStatus: this.publicStatus,
      created: this.created,
    });
  }

  /** Remove the pad and all its sub-keys. */
  remove() {
    for (let i = 0; i <= this.head; i++) this.db.remove(`pad:${this.id}:revs:${i}`);
    for (let i = 0; i <= this.chatHead; i++) this.db.remove(`pad:${this.id}:chat:${i}`);
    this.db.remove(`pad:${this.id}`);
  }
}

module.exports = Pad;
