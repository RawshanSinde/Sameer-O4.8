/**
 * AuthorManager - author (user) records with colors and display names
 * -------------------------------------------------------------------
 * Mirrors Etherpad's AuthorManager.ts. Each browser is assigned a persistent
 * "token" stored in localStorage; the token maps to a global author id. The
 * author record holds a colour (index into the palette) and a display name.
 */
'use strict';

const crypto = require('crypto');

// Etherpad's default 64-colour palette (clientVars.colorPalette).
const COLOR_PALETTE = [
  '#ffc7c7', '#fff1c7', '#e3ffc7', '#c7ffd5', '#c7ffff', '#c7d5ff', '#e3c7ff', '#ffc7f1',
  '#ffa8a8', '#ffe699', '#cfff9e', '#99ffb3', '#a3ffff', '#99b3ff', '#cc99ff', '#ff99e5',
  '#e7b1b1', '#e9dca1', '#cde9a1', '#a1e9b1', '#a1e9e9', '#a1b1e9', '#cba1e9', '#e9a1dc',
  '#e9cece', '#e9e6ce', '#dee9ce', '#cee9d6', '#cee9e9', '#ced6e9', '#d6cee9', '#e9cee6',
  '#e1c2c2', '#e1ddc2', '#d8e1c2', '#c2e1cb', '#c2e1e1', '#c2cbe1', '#cdc2e1', '#e1c2dd',
  '#d2a0a0', '#d2c8a0', '#c2d2a0', '#a0d2ab', '#a0d2d2', '#a0abd2', '#b9a0d2', '#d2a0c8',
  '#c2027', '#c2c202', '#94c202', '#02c235', '#02c2c2', '#0235c2', '#5102c2', '#c202c2',
  '#a08c8c', '#a09f8c', '#968c8c', '#8c96a0', '#8ca0a0', '#8c96a0', '#8c8ca0', '#a08c9f',
];

class AuthorManager {
  constructor(db) {
    this.db = db;
  }

  static get colorPalette() {
    return COLOR_PALETTE;
  }

  /** Map a browser token to a (possibly new) author id. */
  getAuthorForToken(token) {
    const key = `token2author:${token}`;
    let authorId = this.db.get(key);
    if (authorId) return authorId;
    authorId = `a.${crypto.randomBytes(8).toString('hex')}`;
    this.db.set(key, authorId);
    this.createAuthor(authorId);
    return authorId;
  }

  createAuthor(authorId, name) {
    const existing = this.getAuthor(authorId);
    if (existing) return existing;
    const colorId = Math.floor(Math.random() * COLOR_PALETTE.length);
    const author = {
      colorId,
      name: name || null,
      timestamp: Date.now(),
      padIDs: {},
    };
    this.db.set(`globalAuthor:${authorId}`, author);
    return author;
  }

  getAuthor(authorId) {
    return this.db.get(`globalAuthor:${authorId}`);
  }

  setAuthorName(authorId, name) {
    const author = this.getAuthor(authorId) || this.createAuthor(authorId);
    author.name = name;
    this.db.set(`globalAuthor:${authorId}`, author);
    return author;
  }

  setAuthorColorId(authorId, colorId) {
    const author = this.getAuthor(authorId) || this.createAuthor(authorId);
    author.colorId = colorId;
    this.db.set(`globalAuthor:${authorId}`, author);
    return author;
  }

  getAuthorColorId(authorId) {
    const a = this.getAuthor(authorId);
    return a ? a.colorId : 0;
  }

  getAuthorName(authorId) {
    const a = this.getAuthor(authorId);
    return a ? a.name : null;
  }

  /** Record that an author has visited a pad (for analytics / listing). */
  addPad(authorId, padId) {
    const author = this.getAuthor(authorId) || this.createAuthor(authorId);
    author.padIDs = author.padIDs || {};
    author.padIDs[padId] = 1;
    this.db.set(`globalAuthor:${authorId}`, author);
  }
}

module.exports = AuthorManager;
