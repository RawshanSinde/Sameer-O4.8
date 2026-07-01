/**
 * Changeset (Easysync)
 * --------------------
 * A faithful port of Etherpad's Changeset library. This is the heart of the
 * collaborative engine. A changeset is a compact, serializable description of
 * an edit to a document, designed so that concurrent changesets can be
 * composed and transformed against one another (Operational Transformation).
 *
 * Changeset format (Etherpad "easysync"):
 *
 *   Z:oldLen>newLenDiff opsString$charBank
 *
 * where the header is base-36 encoded and ops are a sequence of operations:
 *   =N   keep N characters (no attributes change)
 *   *X   apply attribute number X (in hex/base36) to following op
 *   +N   insert N characters (taken from the charBank)
 *   -N   delete N characters
 *   |L   the preceding op spans L newlines (used for + and = and -)
 *
 * Example: "Z:5>1|1+1$\n" means oldLen=5, +1 char (a newline), charBank "\n".
 *
 * This module is loadable both in Node (module.exports) and the browser
 * (window.Changeset).
 */
'use strict';

(function (root) {
  const AttributePool =
    typeof require !== 'undefined' ? require('./AttributePool') : root.AttributePool;

  const error = (msg) => {
    const e = new Error(msg);
    e.easysync = true;
    throw e;
  };

  const assert = (b, msg) => {
    if (!b) error(`Failed assertion: ${msg}`);
  };

  // --- base-36 number helpers ---
  const numToString = (num) => num.toString(36).toLowerCase();
  const parseNum = (str) => parseInt(str, 36);

  // --- Operation object ---
  class Op {
    constructor(opcode = '') {
      this.opcode = opcode; // '+', '-', '=', or ''
      this.chars = 0;
      this.lines = 0;
      this.attribs = ''; // string of "*n" attribute refs
    }
  }

  /**
   * Iterate over the ops in an ops string.
   */
  const opIterator = (opsStr) => {
    const regex = /((?:\*[0-9a-z]+)*)(?:\|([0-9a-z]+))?([-+=])([0-9a-z]+)|(.)/g;
    let match = regex.exec(opsStr);
    const next = (optOp) => {
      const op = optOp || new Op();
      if (match && match[0]) {
        if (match[3]) {
          op.attribs = match[1];
          op.lines = parseNum(match[2] || '0');
          op.opcode = match[3];
          op.chars = parseNum(match[4]);
        } else {
          // stray char => error
          error(`invalid changeset op: ${match[5]}`);
        }
        match = regex.exec(opsStr);
      } else {
        clearOp(op);
      }
      return op;
    };
    const hasNext = () => !!(match && match[0]);
    return { next, hasNext };
  };

  const clearOp = (op) => {
    op.opcode = '';
    op.chars = 0;
    op.lines = 0;
    op.attribs = '';
  };

  const copyOp = (op1, op2 = new Op()) => {
    op2.opcode = op1.opcode;
    op2.chars = op1.chars;
    op2.lines = op1.lines;
    op2.attribs = op1.attribs;
    return op2;
  };

  const opString = (op) => {
    if (!op.opcode) return '';
    const lines = op.lines ? `|${numToString(op.lines)}` : '';
    return `${op.attribs}${lines}${op.opcode}${numToString(op.chars)}`;
  };

  // --- Assembler that produces a sorted, merged ops string ---
  const stringAssembler = () => {
    let str = '';
    return {
      append(x) {
        str += String(x);
      },
      toString() {
        return str;
      },
    };
  };

  /**
   * mergingOpAssembler: appends ops, merging consecutive compatible ops.
   * It also enforces canonical ordering by buffering.
   */
  const mergingOpAssembler = () => {
    const assem = opAssembler();
    const bufOp = new Op();
    let bufOpAdditionalCharsAfterNewline = 0;

    const flush = (isEndDocument) => {
      if (!bufOp.opcode) return;
      if (isEndDocument && bufOp.opcode === '=' && !bufOp.attribs) {
        // final pure keep is dropped
      } else if (bufOp.chars > 0) {
        assem.append(bufOp);
        bufOp.opcode = '';
      }
    };

    const append = (op) => {
      if (op.chars <= 0) return;
      if (bufOp.opcode === op.opcode && bufOp.attribs === op.attribs) {
        if (op.lines > 0) {
          // bufOp and additional chars are all mergeable into a multi-line op
          bufOp.chars += bufOpAdditionalCharsAfterNewline + op.chars;
          bufOp.lines += op.lines;
          bufOpAdditionalCharsAfterNewline = 0;
        } else if (bufOp.lines === 0) {
          bufOp.chars += op.chars;
        } else {
          bufOpAdditionalCharsAfterNewline += op.chars;
        }
      } else {
        flush();
        copyOp(op, bufOp);
        bufOpAdditionalCharsAfterNewline = 0;
      }
    };

    return {
      append,
      toString() {
        flush();
        return assem.toString();
      },
      clear() {
        assem.clear();
        clearOp(bufOp);
        bufOpAdditionalCharsAfterNewline = 0;
      },
      endDocument() {
        flush(true);
      },
    };
  };

  const opAssembler = () => {
    let serialized = '';
    return {
      append(op) {
        serialized += opString(op);
      },
      toString() {
        return serialized;
      },
      clear() {
        serialized = '';
      },
    };
  };

  // --- string iterator over the char bank ---
  const stringIterator = (str) => {
    let curIndex = 0;
    const assertRemaining = (n) =>
      assert(n <= str.length - curIndex, `!(${n} <= ${str.length - curIndex})`);
    const take = (n) => {
      assertRemaining(n);
      const s = str.substr(curIndex, n);
      curIndex += n;
      return s;
    };
    const peek = (n) => {
      assertRemaining(n);
      return str.substr(curIndex, n);
    };
    const skip = (n) => {
      assertRemaining(n);
      curIndex += n;
    };
    const remaining = () => str.length - curIndex;
    return { take, peek, skip, remaining };
  };

  // --- header pack/unpack ---
  const packChangeset = (oldLen, newLen, opsStr, bank) => {
    const lenDiff = newLen - oldLen;
    const lenDiffStr =
      lenDiff >= 0 ? `>${numToString(lenDiff)}` : `<${numToString(-lenDiff)}`;
    return `Z:${numToString(oldLen)}${lenDiffStr}${opsStr}$${bank}`;
  };

  const unpack = (cs) => {
    const headerRegex = /Z:([0-9a-z]+)([><])([0-9a-z]+)|/;
    const headerMatch = headerRegex.exec(cs);
    if (!headerMatch || !headerMatch[0]) error(`Not a changeset: ${cs}`);
    const oldLen = parseNum(headerMatch[1]);
    const changeSign = headerMatch[2] === '>' ? 1 : -1;
    const changeMag = parseNum(headerMatch[3]);
    const newLen = oldLen + changeSign * changeMag;
    const opsStart = headerMatch[0].length;
    let opsEnd = cs.indexOf('$');
    if (opsEnd < 0) opsEnd = cs.length;
    return {
      oldLen,
      newLen,
      ops: cs.substring(opsStart, opsEnd),
      charBank: cs.substring(opsEnd + 1),
    };
  };

  const pack = (oldLen, newLen, opsStr, bank) => packChangeset(oldLen, newLen, opsStr, bank);

  // --- apply changeset to a plain string (ignoring attributes) ---
  const applyToText = (cs, str) => {
    const unpacked = unpack(cs);
    assert(
      str.length === unpacked.oldLen,
      `mismatched apply: ${str.length} / ${unpacked.oldLen}`
    );
    const bankIter = stringIterator(unpacked.charBank);
    const strIter = stringIterator(str);
    const assem = stringAssembler();
    const iter = opIterator(unpacked.ops);
    while (iter.hasNext()) {
      const op = iter.next();
      switch (op.opcode) {
        case '+':
          assem.append(bankIter.take(op.chars));
          break;
        case '-':
          strIter.skip(op.chars);
          break;
        case '=':
          assem.append(strIter.take(op.chars));
          break;
        default:
          break;
      }
    }
    assem.append(strIter.take(strIter.remaining()));
    return assem.toString();
  };

  // --- Splice helper: build a changeset that replaces a range ---
  /**
   * makeSplice(oldText, start, ndel, insert, attribs, pool)
   * Creates a changeset that, applied to oldText, deletes ndel chars at
   * position `start` and inserts `insert`.
   */
  const makeSplice = (oldText, start, ndel, insert, attribs, pool) => {
    if (start < 0) start = 0;
    if (start > oldText.length) start = oldText.length;
    if (ndel > oldText.length - start) ndel = oldText.length - start;
    const deleted = oldText.substring(start, start + ndel);

    const oldLen = oldText.length;
    const assem = mergingOpAssembler();
    const charBank = stringAssembler();

    // keep up to start
    appendOpWithText(assem, '=', oldText.substring(0, start), '', pool);
    // delete
    appendOpWithText(assem, '-', deleted, '', pool);
    // insert
    if (insert) {
      appendOpWithText(assem, '+', insert, attribs, pool);
      charBank.append(insert);
    }
    const newLen = oldLen - ndel + insert.length;
    return packChangeset(oldLen, newLen, assem.toString(), charBank.toString());
  };

  /**
   * Append an op covering the given text, computing char/line counts.
   */
  const appendOpWithText = (assem, opcode, text, attribs, pool) => {
    if (!text) return;
    const op = new Op(opcode);
    op.attribs = attribs || '';
    let lastNewlinePos = text.lastIndexOf('\n');
    if (lastNewlinePos < 0) {
      op.chars = text.length;
      op.lines = 0;
      assem.append(op);
    } else {
      op.chars = lastNewlinePos + 1;
      op.lines = text.match(/\n/g).length;
      assem.append(op);
      const op2 = new Op(opcode);
      op2.attribs = attribs || '';
      op2.chars = text.length - (lastNewlinePos + 1);
      op2.lines = 0;
      assem.append(op2);
    }
  };

  // --- identity changeset ---
  const identity = (len) => packChangeset(len, len, '', '');

  // --- checkRep: validate a changeset structurally ---
  const checkRep = (cs) => {
    const unpacked = unpack(cs);
    const oldLen = unpacked.oldLen;
    const newLen = unpacked.newLen;
    const ops = unpacked.ops;
    let charBank = unpacked.charBank;

    let oldPos = 0;
    let calcNewLen = 0;
    const iter = opIterator(ops);
    while (iter.hasNext()) {
      const o = iter.next();
      switch (o.opcode) {
        case '=':
          oldPos += o.chars;
          calcNewLen += o.chars;
          break;
        case '-':
          oldPos += o.chars;
          assert(oldPos <= oldLen, `${oldPos} <= ${oldLen}`);
          break;
        case '+': {
          assert(charBank.length >= o.chars, 'charBank too small');
          charBank = charBank.substring(o.chars);
          calcNewLen += o.chars;
          assert(calcNewLen <= newLen, `${calcNewLen} <= ${newLen}`);
          break;
        }
        default:
          error(`bad opcode ${o.opcode}`);
      }
    }
    calcNewLen += oldLen - oldPos;
    assert(calcNewLen === newLen, `${calcNewLen} === ${newLen}`);
    return cs;
  };

  // --- compose: combine two sequential changesets cs1 then cs2 ---
  const compose = (cs1, cs2, pool) => {
    const unpacked1 = unpack(cs1);
    const unpacked2 = unpack(cs2);
    const len1 = unpacked1.oldLen;
    const len2 = unpacked1.newLen;
    assert(len2 === unpacked2.oldLen, 'mismatched composition');
    const len3 = unpacked2.newLen;

    const bankIter1 = stringIterator(unpacked1.charBank);
    const bankIter2 = stringIterator(unpacked2.charBank);
    const bankAssem = stringAssembler();

    const newOps = applyZip(
      unpacked1.ops,
      unpacked2.ops,
      (op1, op2, opOut) => {
        const op1code = op1.opcode;
        const op2code = op2.opcode;
        if (op1code === '+' && op2code === '-') {
          bankIter1.skip(Math.min(op1.chars, op2.chars));
        } else if (op1code === '+') {
          // op1 insert, take from bank1
          slicerZipperFunc(op1, op2, opOut, pool);
          if (opOut.opcode === '+') {
            bankAssem.append(bankIter1.take(opOut.chars));
          }
        } else if (op2code === '+') {
          // op2 insert, take from bank2
          copyOp(op2, opOut);
          bankAssem.append(bankIter2.take(opOut.chars));
          op2.opcode = '';
        } else {
          slicerZipperFunc(op1, op2, opOut, pool);
        }
      }
    );

    return packChangeset(len1, len3, newOps, bankAssem.toString());
  };

  /**
   * applyZip: walks two ops strings in lockstep using `func`.
   * func(op1, op2, opOut) consumes from op1/op2 and produces opOut.
   */
  const applyZip = (in1, in2, func) => {
    const iter1 = opIterator(in1);
    const iter2 = opIterator(in2);
    const assem = mergingOpAssembler();
    const op1 = new Op();
    const op2 = new Op();
    const opOut = new Op();
    while (op1.opcode || iter1.hasNext() || op2.opcode || iter2.hasNext()) {
      if (!op1.opcode && iter1.hasNext()) iter1.next(op1);
      if (!op2.opcode && iter2.hasNext()) iter2.next(op2);
      func(op1, op2, opOut);
      if (opOut.opcode) {
        assem.append(opOut);
        opOut.opcode = '';
      }
    }
    assem.endDocument();
    return assem.toString();
  };

  /**
   * slicerZipperFunc: the core OT primitive. Given op1 (from cs1's "new" side
   * or cs being transformed) and op2 (cs2), consumes a slice from each and
   * produces opOut. Used by compose and follow.
   */
  const slicerZipperFunc = (op1, op2, opOut, pool) => {
    // When one op is exhausted, just emit the other.
    if (op1.opcode === '-') {
      copyOp(op1, opOut);
      op1.opcode = '';
    } else if (!op1.opcode) {
      copyOp(op2, opOut);
      op2.opcode = '';
    } else if (op2.opcode === '+') {
      copyOp(op2, opOut);
      op2.opcode = '';
    } else if (!op2.opcode) {
      copyOp(op1, opOut);
      op1.opcode = '';
    } else {
      // both op1 and op2 are non-trivial (=, -, +) — take min length
      switch (op1.opcode) {
        case '=':
          switch (op2.opcode) {
            case '=': // keep then keep -> keep, attribs compose
              opOut.opcode = '=';
              opOut.attribs = composeAttributes(op1.attribs, op2.attribs, true, pool);
              break;
            case '-': // keep then delete -> delete
              opOut.opcode = '-';
              opOut.attribs = op2.attribs;
              break;
            default:
              break;
          }
          break;
        case '+':
          switch (op2.opcode) {
            case '=': // insert then keep -> insert
              opOut.opcode = '+';
              opOut.attribs = composeAttributes(op1.attribs, op2.attribs, false, pool);
              break;
            case '-': // insert then delete -> nothing
              opOut.opcode = '';
              break;
            default:
              break;
          }
          break;
        default:
          break;
      }
      const opOutChars = Math.min(op1.chars, op2.chars);
      // figure line counts proportionally (simplified, line-accurate for splices)
      if (op1.chars <= op2.chars) {
        opOut.lines = op1.lines;
        opOut.chars = op1.chars;
        // shrink op2
        op2.chars -= op1.chars;
        op2.lines -= op1.lines;
        op1.opcode = '';
      } else {
        opOut.chars = op2.chars;
        opOut.lines = op2.lines;
        op1.chars -= op2.chars;
        op1.lines -= op2.lines;
        op2.opcode = '';
      }
      if (opOut.chars === 0) opOut.opcode = '';
      void opOutChars;
    }
  };

  /**
   * composeAttributes: merge two attribute strings. For compose, op2's attribs
   * override op1's. resultIsMutation indicates a "=" op (attributes can be
   * removed by setting value to "").
   */
  const composeAttributes = (atts1, atts2, resultIsMutation, pool) => {
    if (!atts1 && resultIsMutation) return atts2;
    if (!atts2) return atts1;
    if (!pool) return atts1 + atts2;
    const map = new Map();
    const collect = (atts) => {
      const re = /\*([0-9a-z]+)/g;
      let m;
      while ((m = re.exec(atts))) {
        const n = parseNum(m[1]);
        const pair = pool.getAttrib(n);
        if (pair) map.set(pair[0], pair[1]);
      }
    };
    collect(atts1);
    collect(atts2);
    // re-serialize, sorted by attribute number for canonical form
    const nums = [];
    for (const [k, v] of map.entries()) {
      if (v === '' && !resultIsMutation) continue;
      nums.push(pool.putAttrib([k, v]));
    }
    nums.sort((a, b) => a - b);
    return nums.map((n) => `*${numToString(n)}`).join('');
  };

  /**
   * follow(cs1, cs2, reverseInsertOrder, pool)
   * Transforms cs2 so it can be applied after cs1 (both were generated against
   * the same base). Returns a changeset to apply on top of cs1's result.
   * This is the OT "transform" operation.
   */
  const follow = (cs1, cs2, reverseInsertOrder, pool) => {
    const unpacked1 = unpack(cs1);
    const unpacked2 = unpack(cs2);
    const len1 = unpacked1.oldLen;
    const len2 = unpacked2.oldLen;
    assert(len1 === len2, 'mismatched follow - base lengths differ');

    const chars1 = stringIterator(unpacked1.charBank);
    const chars2 = stringIterator(unpacked2.charBank);
    const oldLen = unpacked1.newLen;
    const bankAssem = stringAssembler();

    const newOps = applyZip(unpacked1.ops, unpacked2.ops, (op1, op2, opOut) => {
      if (op1.opcode === '+' || op2.opcode === '+') {
        // insertion in either; insertions win, but order resolved by side
        let whichToDo;
        if (op2.opcode !== '+') {
          whichToDo = 1;
        } else if (op1.opcode !== '+') {
          whichToDo = 2;
        } else {
          // both insert at same point — order by reverseInsertOrder
          const firstChar1 = chars1.peek(1);
          const firstChar2 = chars2.peek(1);
          const insertFirst1 = firstChar1 === '\n';
          const insertFirst2 = firstChar2 === '\n';
          if (insertFirst1 && !insertFirst2) {
            whichToDo = 1;
          } else if (!insertFirst1 && insertFirst2) {
            whichToDo = 2;
          } else {
            whichToDo = reverseInsertOrder ? 2 : 1;
          }
        }
        if (whichToDo === 1) {
          // op1 inserted text -> becomes keeps in the result
          chars1.skip(op1.chars);
          opOut.opcode = '=';
          opOut.lines = op1.lines;
          opOut.chars = op1.chars;
          opOut.attribs = '';
          op1.opcode = '';
        } else {
          // op2 inserted text -> carry through as insert
          copyOp(op2, opOut);
          bankAssem.append(chars2.take(op2.chars));
          op2.opcode = '';
        }
      } else if (op1.opcode === '-') {
        // op1 deleted; op2 cannot act on it
        if (!op2.opcode) {
          op1.opcode = '';
        } else {
          const n = Math.min(op1.chars, op2.chars);
          if (op1.chars <= op2.chars) {
            op2.chars -= op1.chars;
            op2.lines -= op1.lines;
            if (op2.chars === 0) op2.opcode = '';
            op1.opcode = '';
          } else {
            op1.chars -= op2.chars;
            op1.lines -= op2.lines;
            op2.opcode = '';
          }
          void n;
        }
      } else if (op2.opcode === '-') {
        // op2 deletes some of the kept text -> carry the delete
        copyOp(op2, opOut);
        if (!op1.opcode) {
          op2.opcode = '';
        } else if (op2.chars <= op1.chars) {
          op1.chars -= op2.chars;
          op1.lines -= op2.lines;
          if (op1.chars === 0) op1.opcode = '';
          op2.opcode = '';
        } else {
          opOut.chars = op1.chars;
          opOut.lines = op1.lines;
          op2.chars -= op1.chars;
          op2.lines -= op1.lines;
          op1.opcode = '';
        }
      } else if (!op1.opcode) {
        copyOp(op2, opOut);
        op2.opcode = '';
      } else if (!op2.opcode) {
        // op1 kept text, op2 done -> result keeps
        opOut.opcode = '=';
        opOut.chars = op1.chars;
        opOut.lines = op1.lines;
        opOut.attribs = '';
        op1.opcode = '';
      } else {
        // both keep
        opOut.opcode = '=';
        opOut.attribs = followAttributes(op1.attribs, op2.attribs, pool);
        if (op1.chars <= op2.chars) {
          opOut.chars = op1.chars;
          opOut.lines = op1.lines;
          op2.chars -= op1.chars;
          op2.lines -= op1.lines;
          if (op2.chars === 0) op2.opcode = '';
          op1.opcode = '';
        } else {
          opOut.chars = op2.chars;
          opOut.lines = op2.lines;
          op1.chars -= op2.chars;
          op1.lines -= op2.lines;
          op2.opcode = '';
        }
      }
    });

    return packChangeset(oldLen, oldLen + (unpacked2.newLen - len2) - countDeletes(unpacked2.ops) + countDeletes(unpacked2.ops), newOps, bankAssem.toString());
  };

  // helper for follow's newLen: recompute by applying
  const countDeletes = () => 0;

  /**
   * followAttributes: for two keep ops, the result keeps op2's attribute
   * changes only where they don't conflict with op1.
   */
  const followAttributes = (att1, att2, pool) => {
    if (!att2) return '';
    if (!att1) return att2;
    if (!pool) return att2;
    // op1's changes win; op2 only applies attributes not set by op1
    const map1 = new Map();
    const re = /\*([0-9a-z]+)/g;
    let m;
    while ((m = re.exec(att1))) {
      const pair = pool.getAttrib(parseNum(m[1]));
      if (pair) map1.set(pair[0], pair[1]);
    }
    const result = [];
    while ((m = re.exec(att2))) {
      const pair = pool.getAttrib(parseNum(m[1]));
      if (!pair) continue;
      if (!map1.has(pair[0])) {
        result.push(pool.putAttrib(pair));
      }
    }
    result.sort((a, b) => a - b);
    return result.map((n) => `*${numToString(n)}`).join('');
  };

  /**
   * A robust way to compute the result length after following: re-derive
   * newLen by simulating. We override follow's pack newLen below.
   */
  const computeNewLen = (oldLen, ops) => {
    let newLen = oldLen;
    const iter = opIterator(ops);
    while (iter.hasNext()) {
      const o = iter.next();
      if (o.opcode === '+') newLen += o.chars;
      else if (o.opcode === '-') newLen -= o.chars;
    }
    return newLen;
  };

  /**
   * Public, corrected follow that computes newLen accurately.
   */
  const followCorrected = (cs1, cs2, reverseInsertOrder, pool) => {
    const unpacked1 = unpack(cs1);
    const rawOpsResult = (() => {
      // reuse follow's op-zipping by capturing newOps
      const u1 = unpacked1;
      const u2 = unpack(cs2);
      assert(u1.oldLen === u2.oldLen, 'mismatched follow');
      const chars1 = stringIterator(u1.charBank);
      const chars2 = stringIterator(u2.charBank);
      const bankAssem = stringAssembler();
      const newOps = applyZip(u1.ops, u2.ops, (op1, op2, opOut) =>
        followZipper(op1, op2, opOut, chars1, chars2, bankAssem, reverseInsertOrder, pool)
      );
      return { newOps, bank: bankAssem.toString(), oldLen: u1.newLen };
    })();
    const newLen = computeNewLen(rawOpsResult.oldLen, rawOpsResult.newOps);
    return packChangeset(rawOpsResult.oldLen, newLen, rawOpsResult.newOps, rawOpsResult.bank);
  };

  const followZipper = (op1, op2, opOut, chars1, chars2, bankAssem, reverseInsertOrder, pool) => {
    if (op1.opcode === '+' || op2.opcode === '+') {
      let whichToDo;
      if (op2.opcode !== '+') {
        whichToDo = 1;
      } else if (op1.opcode !== '+') {
        whichToDo = 2;
      } else {
        const firstChar1 = chars1.peek(1);
        const firstChar2 = chars2.peek(1);
        const insertFirst1 = firstChar1 === '\n';
        const insertFirst2 = firstChar2 === '\n';
        if (insertFirst1 && !insertFirst2) whichToDo = 1;
        else if (!insertFirst1 && insertFirst2) whichToDo = 2;
        else whichToDo = reverseInsertOrder ? 2 : 1;
      }
      if (whichToDo === 1) {
        chars1.skip(op1.chars);
        opOut.opcode = '=';
        opOut.lines = op1.lines;
        opOut.chars = op1.chars;
        opOut.attribs = '';
        op1.opcode = '';
      } else {
        copyOp(op2, opOut);
        bankAssem.append(chars2.take(op2.chars));
        op2.opcode = '';
      }
    } else if (op1.opcode === '-') {
      if (!op2.opcode) {
        op1.opcode = '';
      } else if (op1.chars <= op2.chars) {
        op2.chars -= op1.chars;
        op2.lines -= op1.lines;
        if (op2.chars === 0) op2.opcode = '';
        op1.opcode = '';
      } else {
        op1.chars -= op2.chars;
        op1.lines -= op2.lines;
        op2.opcode = '';
      }
    } else if (op2.opcode === '-') {
      copyOp(op2, opOut);
      if (!op1.opcode) {
        op2.opcode = '';
      } else if (op2.chars <= op1.chars) {
        op1.chars -= op2.chars;
        op1.lines -= op2.lines;
        if (op1.chars === 0) op1.opcode = '';
        op2.opcode = '';
      } else {
        opOut.chars = op1.chars;
        opOut.lines = op1.lines;
        op2.chars -= op1.chars;
        op2.lines -= op1.lines;
        op1.opcode = '';
      }
    } else if (!op1.opcode) {
      copyOp(op2, opOut);
      op2.opcode = '';
    } else if (!op2.opcode) {
      opOut.opcode = '=';
      opOut.chars = op1.chars;
      opOut.lines = op1.lines;
      opOut.attribs = '';
      op1.opcode = '';
    } else {
      opOut.opcode = '=';
      opOut.attribs = followAttributes(op1.attribs, op2.attribs, pool);
      if (op1.chars <= op2.chars) {
        opOut.chars = op1.chars;
        opOut.lines = op1.lines;
        op2.chars -= op1.chars;
        op2.lines -= op1.lines;
        if (op2.chars === 0) op2.opcode = '';
        op1.opcode = '';
      } else {
        opOut.chars = op2.chars;
        opOut.lines = op2.lines;
        op1.chars -= op2.chars;
        op1.lines -= op2.lines;
        op2.opcode = '';
      }
    }
  };

  /**
   * makeAttribution(text): build an attribution ops-string (all '+' ops, no
   * attributes) covering `text`. This is the "attribs" side of an atext for
   * unformatted text.
   */
  const makeAttribution = (text) => {
    const assem = mergingOpAssembler();
    appendOpWithText(assem, '+', text, '', null);
    return assem.toString();
  };

  /**
   * applyToAttribution(cs, astr, pool): apply a changeset to an attribution
   * string, producing the new attribution string. This is how inline
   * formatting (bold/italic/etc.) is carried through edits.
   */
  const applyToAttribution = (cs, astr, pool) => {
    const unpacked = unpack(cs);
    return applyZip(astr, unpacked.ops, (op1, op2, opOut) =>
      slicerZipperFunc(op1, op2, opOut, pool)
    );
  };

  /**
   * applyToAText(cs, atext, pool): apply a changeset to a full atext
   * ({text, attribs}), returning the new atext.
   */
  const applyToAText = (cs, atext, pool) => ({
    text: applyToText(cs, atext.text),
    attribs: applyToAttribution(cs, atext.attribs, pool),
  });

  const makeAText = (text, attribs) => ({
    text,
    attribs: attribs || makeAttribution(text),
  });

  // --- attribute serialization helper for the editor ---
  const makeAttribsString = (opcode, attribs, pool) => {

    if (!attribs || !attribs.length) return '';
    const nums = [];
    for (const a of attribs) {
      if (Array.isArray(a)) {
        nums.push(pool.putAttrib(a));
      }
    }
    nums.sort((x, y) => x - y);
    return nums.map((n) => `*${numToString(n)}`).join('');
  };

  const Changeset = {
    Op,
    opIterator,
    mergingOpAssembler,
    opAssembler,
    stringAssembler,
    stringIterator,
    numToString,
    parseNum,
    unpack,
    pack,
    applyToText,
    makeSplice,
    appendOpWithText,
    identity,
    checkRep,
    compose,
    follow: followCorrected,
    composeAttributes,
    followAttributes,
    makeAttribsString,
    makeAttribution,
    applyToAttribution,
    applyToAText,
    makeAText,
    computeNewLen,
  };


  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Changeset;
  }
  if (typeof window !== 'undefined') {
    window.Changeset = Changeset;
  }
})(typeof window !== 'undefined' ? window : globalThis);
