/**
 * AttribsCodec (browser)
 * ----------------------
 * Helpers to translate between Etherpad's atext ({text, attribs}) and a
 * per-line / per-character representation that the editor DOM renderer can
 * consume, and back. Uses the shared Changeset + AttributePool libraries that
 * are already loaded on the page.
 *
 * Attribute keys we understand:
 *   inline: bold, italic, underline, strikethrough, link, color, author
 *   line:   heading (h1..h3), list (bullet/number), align (left/center/right)
 */
'use strict';

(function (root) {
  const Changeset = root.Changeset;

  /** Decode an attribute-ops string like "*0*3" into { key: value }. */
  const decodeAttribs = (attribString, pool) => {
    const result = {};
    if (!attribString) return result;
    const re = /\*([0-9a-z]+)/g;
    let m;
    while ((m = re.exec(attribString))) {
      const pair = pool.getAttrib(parseInt(m[1], 36));
      if (pair && pair[0]) result[pair[0]] = pair[1];
    }
    return result;
  };

  /** Encode { key: value } into a sorted attribute-ops string using the pool. */
  const encodeAttribs = (attrsObj, pool) => {
    const nums = [];
    Object.keys(attrsObj).forEach((k) => {
      const v = attrsObj[k];
      if (v === '' || v == null) return;
      nums.push(pool.putAttrib([k, String(v)]));
    });
    nums.sort((a, b) => a - b);
    return nums.map((n) => `*${n.toString(36)}`).join('');
  };

  /**
   * Build a per-character attribute array for the whole document text from an
   * atext attribs string.
   */
  const charAttribArray = (atext) => {
    const arr = [];
    const iter = Changeset.opIterator(atext.attribs);
    while (iter.hasNext()) {
      const op = iter.next();
      if (op.opcode === '+' || op.opcode === '=') {
        for (let i = 0; i < op.chars; i++) arr.push(op.attribs);
      }
    }
    return arr;
  };

  /**
   * Split atext into lines for rendering.
   * Returns [{ text, charAttribs:[attrString...], lineAttribs(string) }]
   * where lineAttribs are the attributes on the line's trailing newline char
   * (Etherpad attaches line-level attributes there).
   */
  const atextToLines = (atext, pool) => {
    const text = atext.text;
    const ca = charAttribArray(atext);
    const lines = [];
    let start = 0;
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '\n') {
        lines.push({
          text: text.substring(start, i),
          charAttribs: ca.slice(start, i),
          lineAttribs: ca[i] || '',
        });
        start = i + 1;
      }
    }
    return lines;
  };

  root.AttribsCodec = {
    decodeAttribs,
    encodeAttribs,
    charAttribArray,
    atextToLines,
  };
})(window);
