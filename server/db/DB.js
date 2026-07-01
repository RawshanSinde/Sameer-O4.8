/**
 * DB - UeberDB-style key/value abstraction
 * ----------------------------------------
 * Etherpad stores everything through a simple key/value interface (UeberDB)
 * backed by SQLite/MySQL/Postgres/Redis. We reproduce that here with a single
 * SQLite "store" table holding JSON values, exposing get/set/remove/findKeys.
 *
 * Keys follow Etherpad's conventions, e.g.:
 *   pad:PADID                       -> pad metadata + head revision
 *   pad:PADID:revs:N                -> revision N (changeset + meta)
 *   pad:PADID:chat:N                -> chat message N
 *   globalAuthor:AUTHORID           -> author record
 *   token2author:TOKEN              -> author id for a browser token
 *   readonly2pad / pad2readonly     -> read-only id mapping
 */
'use strict';

const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

class DB {
  constructor(dbFile) {
    const dir = path.dirname(dbFile);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    this.sqlite = new Database(dbFile);
    this.sqlite.pragma('journal_mode = WAL');
    this.sqlite.exec(`
      CREATE TABLE IF NOT EXISTS store (
        key TEXT PRIMARY KEY,
        value TEXT
      );
    `);
    this._get = this.sqlite.prepare('SELECT value FROM store WHERE key = ?');
    this._set = this.sqlite.prepare(
      'INSERT INTO store (key, value) VALUES (?, ?) ' +
      'ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    );
    this._del = this.sqlite.prepare('DELETE FROM store WHERE key = ?');
  }

  /** Get a parsed JSON value, or null if not present. */
  get(key) {
    const row = this._get.get(key);
    if (!row) return null;
    try {
      return JSON.parse(row.value);
    } catch {
      return null;
    }
  }

  /** Store a value (serialized as JSON). */
  set(key, value) {
    this._set.run(key, JSON.stringify(value));
  }

  /** Remove a key. */
  remove(key) {
    this._del.run(key);
  }

  /**
   * Find keys matching a glob-like pattern.
   * `key` may contain '*' wildcards; `notKey` (optional) excludes matches.
   * Mirrors UeberDB's findKeys(key, notKey).
   */
  findKeys(key, notKey) {
    const like = key.replace(/\*/g, '%');
    let rows;
    if (notKey) {
      const notLike = notKey.replace(/\*/g, '%');
      rows = this.sqlite
        .prepare('SELECT key FROM store WHERE key LIKE ? AND key NOT LIKE ?')
        .all(like, notLike);
    } else {
      rows = this.sqlite.prepare('SELECT key FROM store WHERE key LIKE ?').all(like);
    }
    return rows.map((r) => r.key);
  }

  close() {
    this.sqlite.close();
  }
}

module.exports = DB;
