/**
 * ExportHandler - convert a pad's attributed text to TXT or HTML
 * --------------------------------------------------------------
 * Mirrors Etherpad's export pipeline (ExportTxt / ExportHtml). We walk the
 * atext line by line, reading the AttributePool to discover inline attributes
 * (bold/italic/underline/strikethrough) and line attributes (heading, list,
 * alignment) and emit the corresponding HTML.
 */
'use strict';

const Changeset = require('../../shared/Changeset');
const AttributePool = require('../../shared/AttributePool');

/** Split atext into per-line {text, attribs(ops covering that line)}. */
const getLines = (atext) => {
  const text = atext.text;
  const lines = [];
  // Build a per-character attribute array by iterating the attribs ops.
  const charAttribs = [];
  const iter = Changeset.opIterator(atext.attribs);
  while (iter.hasNext()) {
    const op = iter.next();
    if (op.opcode === '+' || op.opcode === '=') {
      for (let i = 0; i < op.chars; i++) charAttribs.push(op.attribs);
    }
  }
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\n') {
      lines.push({
        text: text.substring(start, i),
        attribs: charAttribs.slice(start, i),
        lineMarkerAttribs: charAttribs[i] || '',
      });
      start = i + 1;
    }
  }
  return lines;
};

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

const escapeHtml = (s) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

const INLINE_TAGS = [
  ['bold', 'b'],
  ['italic', 'i'],
  ['underline', 'u'],
  ['strikethrough', 's'],
];

/** Render a single line's text with inline formatting to HTML. */
const renderLineInline = (line, pool) => {
  if (line.text.length === 0) return '';
  let html = '';
  let runStart = 0;
  let prevKey = JSON.stringify(decodeAttribs(line.attribs[0], pool));
  const flush = (endExclusive, attribString) => {
    const attrs = decodeAttribs(attribString, pool);
    let open = '';
    let close = '';
    for (const [key, tag] of INLINE_TAGS) {
      if (attrs[key]) {
        open += `<${tag}>`;
        close = `</${tag}>` + close;
      }
    }
    let inner = escapeHtml(line.text.substring(runStart, endExclusive));
    // hyperlink
    if (attrs.link) {
      const href = escapeHtml(attrs.link);
      inner = `<a href="${href}">${inner}</a>`;
    }
    if (attrs.color) {
      inner = `<span style="color:${escapeHtml(attrs.color)}">${inner}</span>`;
    }
    html += open + inner + close;
  };
  for (let i = 1; i <= line.text.length; i++) {
    const key = i < line.text.length ? JSON.stringify(decodeAttribs(line.attribs[i], pool)) : null;
    if (i === line.text.length || key !== prevKey) {
      flush(i, line.attribs[runStart]);
      runStart = i;
      prevKey = key;
    }
  }
  return html;
};

/** Produce the full HTML body for a pad atext. */
const getHtmlFromAtext = (atext, pool) => {
  const lines = getLines(atext);
  let html = '';
  let listType = null; // 'ul' | 'ol'
  const closeList = () => {
    if (listType) {
      html += `</${listType}>\n`;
      listType = null;
    }
  };
  for (const line of lines) {
    const lineAttrs = decodeAttribs(line.lineMarkerAttribs || line.attribs[0], pool);
    const inline = renderLineInline(line, pool);
    const align = lineAttrs.align ? ` style="text-align:${escapeHtml(lineAttrs.align)}"` : '';

    if (lineAttrs.list) {
      const isOrdered = String(lineAttrs.list).startsWith('number');
      const wantType = isOrdered ? 'ol' : 'ul';
      if (listType !== wantType) {
        closeList();
        html += `<${wantType}>\n`;
        listType = wantType;
      }
      html += `  <li${align}>${inline || '<br>'}</li>\n`;
      continue;
    }
    closeList();

    if (lineAttrs.heading) {
      const tag = lineAttrs.heading; // h1..h6
      html += `<${tag}${align}>${inline || '<br>'}</${tag}>\n`;
    } else if (inline === '') {
      html += `<p${align}><br></p>\n`;
    } else {
      html += `<p${align}>${inline}</p>\n`;
    }
  }
  closeList();
  return html;
};

const getHtml = (pad, title) => {
  const pool = pad.pool instanceof AttributePool ? pad.pool : new AttributePool().fromJsonable(pad.pool);
  const body = getHtmlFromAtext(pad.atext, pool);
  return `<!DOCTYPE HTML>
<html>
<head>
  <meta charset="utf-8">
  <title>${escapeHtml(title || pad.id)}</title>
  <style>
    body { font-family: Arial, sans-serif; }
    ul, ol { margin: 0 0 0 1.5em; }
  </style>
</head>
<body>
${body}</body>
</html>`;
};

const getText = (pad) => pad.atext.text;

module.exports = { getHtml, getText, getHtmlFromAtext, getLines, decodeAttribs };
