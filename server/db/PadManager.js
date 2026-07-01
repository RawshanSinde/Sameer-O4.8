/**
 * PadManager - pad lifecycle (create, retrieve, list, delete)
 * -----------------------------------------------------------
 * Mirrors Etherpad's PadManager.ts. Keeps an in-memory cache of loaded pads
 * and lazily loads/creates them from the database. Pad IDs follow Etherpad's
 * URL convention: anything after /p/ is the pad id.
 */
'use strict';

const Pad = require('./Pad');

// Pad ids: letters, numbers, and a few safe symbols, matching Etherpad.
const PAD_ID_REGEX = /^[^/\\?&#]+$/;

class PadManager {
  constructor(db) {
    this.db = db;
    this.cache = new Map(); // padId -> Pad
  }

  isValidPadId(padId) {
    return typeof padId === 'string' && padId.length > 0 && padId.length <= 200 && PAD_ID_REGEX.test(padId);
  }

  padExists(padId) {
    if (this.cache.has(padId)) return true;
    return !!this.db.get(`pad:${padId}`);
  }

  /**
   * Get a pad, creating it (with optional text) if it does not exist.
   * Returns { pad, created }.
   */
  getPad(padId, text) {
    if (!this.isValidPadId(padId)) {
      throw new Error(`invalid padId: ${padId}`);
    }
    if (this.cache.has(padId)) {
      return { pad: this.cache.get(padId), created: false };
    }
    const pad = new Pad(padId, this.db);
    const created = pad.init(text);
    this.cache.set(padId, pad);
    return { pad, created };
  }

  /** List all pad ids known to the database. */
  listAllPads() {
    const keys = this.db.findKeys('pad:*', 'pad:*:*');
    return keys.map((k) => k.substring('pad:'.length)).sort();
  }

  removePad(padId) {
    const { pad } = this.getPad(padId);
    pad.remove();
    this.cache.delete(padId);
  }
}

module.exports = PadManager;
