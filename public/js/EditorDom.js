/**
 * EditorDom (browser)
 * -------------------
 * Bridges the contenteditable DOM and Etherpad's atext model.
 *
 * Rendering model: every document line is a block-level <div class="line">.
 * Inline formatting is rendered with nested tags (b/i/u/s/a/span). Line-level
 * attributes (heading/list/align) become attributes on the block element.
 *
 * The model text always ends in a trailing "\n"; line count === number of
 * newlines in the model text === number of block elements in the DOM.
 *
 * This module provides:
 *   render(atext, pool)       -> rebuild the DOM from the model
 *   getDocText()              -> read the current plain text (with trailing \n)
 *   getSelectionOffsets()     -> { start, end } char offsets into the doc text
 *   setSelectionOffsets(s,e)  -> restore a selection from char offsets
 */
'use strict';

(function (root) {
  const AttribsCodec = root.AttribsCodec;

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

  class EditorDom {
    constructor(rootEl) {
      this.root = rootEl;
    }

    /** Render an atext + pool into the editor DOM. */
    render(atext, pool) {
      const lines = AttribsCodec.atextToLines(atext, pool);
      let html = '';
      for (const line of lines) {
        html += this.renderLine(line, pool);
      }
      this.root.innerHTML = html || '<div class="line"><br></div>';
    }

    renderLine(line, pool) {
      const lineAttrs = AttribsCodec.decodeAttribs(line.lineAttribs, pool);
      const inner = this.renderInline(line, pool) || '<br>';

      const dataAttrs = [];
      let styleAttr = '';
      if (lineAttrs.align) styleAttr = ` style="text-align:${lineAttrs.align}"`;
      if (lineAttrs.list) dataAttrs.push(`data-list="${escapeHtml(lineAttrs.list)}"`);
      if (lineAttrs.heading) dataAttrs.push(`data-heading="${escapeHtml(lineAttrs.heading)}"`);
      if (lineAttrs.align) dataAttrs.push(`data-align="${escapeHtml(lineAttrs.align)}"`);

      let cls = 'line';
      if (lineAttrs.list) {
        cls += String(lineAttrs.list).startsWith('number') ? ' list-number' : ' list-bullet';
      }
      if (lineAttrs.heading) cls += ` ${lineAttrs.heading}`;

      const tag = lineAttrs.heading || 'div';
      // Always wrap in a .line block; if heading, the block itself is the heading tag.
      if (lineAttrs.heading) {
        return `<${tag} class="${cls}" ${dataAttrs.join(' ')}${styleAttr}>${inner}</${tag}>`;
      }
      return `<div class="${cls}" ${dataAttrs.join(' ')}${styleAttr}>${inner}</div>`;
    }

    renderInline(line, pool) {
      if (line.text.length === 0) return '';
      let html = '';
      let runStart = 0;
      const keyAt = (i) => JSON.stringify(AttribsCodec.decodeAttribs(line.charAttribs[i], pool));
      let prevKey = keyAt(0);

      const flush = (endExclusive, attribString) => {
        const attrs = AttribsCodec.decodeAttribs(attribString, pool);
        let open = '';
        let close = '';
        for (const [key, tag] of INLINE_TAGS) {
          if (attrs[key]) {
            open += `<${tag}>`;
            close = `</${tag}>` + close;
          }
        }
        let inner = escapeHtml(line.text.substring(runStart, endExclusive));
        if (attrs.color) {
          inner = `<span style="color:${escapeHtml(attrs.color)}">${inner}</span>`;
        }
        if (attrs.link) {
          inner = `<a href="${escapeHtml(attrs.link)}" target="_blank" rel="noopener">${inner}</a>`;
        }
        if (attrs.author) {
          // colourise by author for "authorship colours"
          inner = `<span class="author" data-author="${escapeHtml(attrs.author)}">${inner}</span>`;
        }
        html += open + inner + close;
      };

      for (let i = 1; i <= line.text.length; i++) {
        const key = i < line.text.length ? keyAt(i) : null;
        if (i === line.text.length || key !== prevKey) {
          flush(i, line.charAttribs[runStart]);
          runStart = i;
          prevKey = key;
        }
      }
      return html;
    }

    /** Get the block (line) elements. */
    lineElements() {
      return Array.from(this.root.children).filter((el) => el.nodeType === 1);
    }

    /** Read the current plain text of the document (always ends with \n). */
    getDocText() {
      const blocks = this.lineElements();
      if (blocks.length === 0) return '\n';
      const lines = blocks.map((b) => this.blockText(b));
      return lines.join('\n') + '\n';
    }

    blockText(block) {
      // textContent but treating <br> at end as empty; collapse a lone <br>.
      let t = '';
      const walk = (node) => {
        if (node.nodeType === 3) {
          t += node.nodeValue;
        } else if (node.nodeName === 'BR') {
          // a <br> used as an empty-line placeholder adds nothing
        } else {
          for (const c of node.childNodes) walk(c);
        }
      };
      walk(block);
      return t;
    }

    /**
     * Compute the character offset of a DOM (node, offset) position within the
     * whole document text.
     */
    pointToOffset(node, offset) {
      const blocks = this.lineElements();
      let total = 0;
      for (let bi = 0; bi < blocks.length; bi++) {
        const block = blocks[bi];
        const within = this.offsetWithinBlock(block, node, offset);
        if (within != null) {
          return total + within;
        }
        total += this.blockText(block).length + 1; // +1 for the newline
      }
      return total > 0 ? total - 1 : 0;
    }

    offsetWithinBlock(block, node, offset) {
      // If node is the block itself, offset counts child nodes.
      let found = null;
      let acc = 0;
      const contains = block === node || block.contains(node);
      if (!contains) return null;

      const walk = (n) => {
        if (found != null) return;
        if (n === node && n.nodeType === 3) {
          found = acc + offset;
          return;
        }
        if (n.nodeType === 3) {
          acc += n.nodeValue.length;
          return;
        }
        if (n.nodeName === 'BR') {
          return;
        }
        // element node: if it is the selection node, offset = child index
        if (n === node) {
          // sum text of children before `offset`
          let childAcc = acc;
          for (let i = 0; i < offset && i < n.childNodes.length; i++) {
            childAcc += this.nodeTextLength(n.childNodes[i]);
          }
          found = childAcc;
          return;
        }
        for (const c of n.childNodes) {
          walk(c);
          if (found != null) return;
        }
      };
      walk(block);
      return found != null ? found : acc;
    }

    nodeTextLength(n) {
      if (n.nodeType === 3) return n.nodeValue.length;
      if (n.nodeName === 'BR') return 0;
      let t = 0;
      for (const c of n.childNodes) t += this.nodeTextLength(c);
      return t;
    }

    /** Current selection as document char offsets, or null if outside. */
    getSelectionOffsets() {
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return null;
      const range = sel.getRangeAt(0);
      if (!this.root.contains(range.startContainer)) return null;
      const start = this.pointToOffset(range.startContainer, range.startOffset);
      const end = this.pointToOffset(range.endContainer, range.endOffset);
      return { start: Math.min(start, end), end: Math.max(start, end) };
    }

    /** Convert a document char offset to a DOM (node, offset) point. */
    offsetToPoint(targetOffset) {
      const blocks = this.lineElements();
      let total = 0;
      for (let bi = 0; bi < blocks.length; bi++) {
        const block = blocks[bi];
        const blockLen = this.blockText(block).length;
        if (targetOffset <= total + blockLen) {
          const within = targetOffset - total;
          return this.pointWithinBlock(block, within);
        }
        total += blockLen + 1;
      }
      // fallback: end of last block
      const last = blocks[blocks.length - 1];
      return this.pointWithinBlock(last, this.blockText(last).length);
    }

    pointWithinBlock(block, within) {
      let remaining = within;
      let result = null;
      const walk = (n) => {
        if (result) return;
        if (n.nodeType === 3) {
          if (remaining <= n.nodeValue.length) {
            result = { node: n, offset: remaining };
            return;
          }
          remaining -= n.nodeValue.length;
        } else if (n.nodeName === 'BR') {
          if (remaining === 0) {
            result = { node: block, offset: 0 };
          }
        } else {
          for (const c of n.childNodes) {
            walk(c);
            if (result) return;
          }
        }
      };
      walk(block);
      if (!result) {
        // place at end of block
        result = { node: block, offset: block.childNodes.length };
      }
      return result;
    }

    setSelectionOffsets(start, end) {
      try {
        const s = this.offsetToPoint(start);
        const e = this.offsetToPoint(end != null ? end : start);
        const range = document.createRange();
        range.setStart(s.node, s.offset);
        range.setEnd(e.node, e.offset);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
      } catch (err) {
        /* selection restore is best-effort */
      }
    }
  }

  root.EditorDom = EditorDom;
})(window);
