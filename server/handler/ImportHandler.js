/**
 * ImportHandler - import plain text or simple HTML into a pad
 * -----------------------------------------------------------
 * Mirrors Etherpad's import flow: parse the uploaded content into plain text
 * (stripping HTML to text for the simple case), then build a changeset that
 * replaces the entire pad content and append it as a new revision.
 */
'use strict';

const Changeset = require('../../shared/Changeset');

/** Very small HTML -> text reducer for txt/markdown-ish imports. */
const htmlToText = (html) => {
  let text = html;
  // line-breaking block tags -> newlines
  text = text.replace(/<\s*br\s*\/?>/gi, '\n');
  text = text.replace(/<\/(p|div|li|h[1-6])\s*>/gi, '\n');
  text = text.replace(/<\s*li[^>]*>/gi, '\u2022 ');
  // strip remaining tags
  text = text.replace(/<[^>]+>/g, '');
  // decode a few entities
  text = text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ');
  // collapse excessive blank lines
  text = text.replace(/\n{3,}/g, '\n\n');
  return text.trim();
};

/**
 * Import content into a pad, replacing its current text.
 * @param {Pad} pad
 * @param {string} content
 * @param {string} type  'txt' | 'html'
 * @param {string} authorId
 * @returns {number} new revision number
 */
const importContent = (pad, content, type, authorId) => {
  let text = type === 'html' ? htmlToText(content) : content;
  if (!text.endsWith('\n')) text += '\n';

  const oldText = pad.atext.text;
  // Replace everything except we keep a single trailing newline invariant.
  const cs = Changeset.makeSplice(oldText, 0, oldText.length - 1, text.slice(0, -1), '', pad.pool);
  return pad.appendRevision(cs, authorId);
};

module.exports = { importContent, htmlToText };
