/**
 * AttributePool
 * -------------
 * A faithful port of Etherpad's AttributePool. Attributes are [key, value]
 * pairs (e.g. ["bold", "true"], ["author", "a.xyz"]). The pool maps each
 * unique attribute to a small integer so changesets can refer to attributes
 * compactly by number rather than repeating the full key/value text.
 *
 * This mirrors src/static/js/AttributePool.ts in the upstream project.
 */
'use strict';

class AttributePool {
  constructor() {
    // numToAttrib[n] = [key, value]
    this.numToAttrib = {};
    // attribToNum["key,value"] = n
    this.attribToNum = {};
    this.nextNum = 0;
  }

  /**
   * Add (or look up) an attribute pair, returning its pool number.
   * @param {[string, string]} attrib
   * @returns {number}
   */
  putAttrib(attrib, dontAddIfAbsent = false) {
    const str = String(attrib);
    if (Object.prototype.hasOwnProperty.call(this.attribToNum, str)) {
      return this.attribToNum[str];
    }
    if (dontAddIfAbsent) return -1;
    const num = this.nextNum++;
    this.attribToNum[str] = num;
    this.numToAttrib[num] = [String(attrib[0] || ''), String(attrib[1] || '')];
    return num;
  }

  getAttrib(num) {
    const pair = this.numToAttrib[num];
    if (!pair) return pair;
    return [pair[0], pair[1]];
  }

  getAttribKey(num) {
    const pair = this.numToAttrib[num];
    if (!pair) return '';
    return pair[0];
  }

  getAttribValue(num) {
    const pair = this.numToAttrib[num];
    if (!pair) return '';
    return pair[1];
  }

  eachAttrib(func) {
    for (const n in this.numToAttrib) {
      if (Object.prototype.hasOwnProperty.call(this.numToAttrib, n)) {
        const pair = this.numToAttrib[n];
        func(pair[0], pair[1]);
      }
    }
  }

  toJsonable() {
    return {
      numToAttrib: this.numToAttrib,
      nextNum: this.nextNum,
    };
  }

  fromJsonable(obj) {
    this.numToAttrib = obj.numToAttrib;
    this.nextNum = obj.nextNum;
    this.attribToNum = {};
    for (const n in this.numToAttrib) {
      if (Object.prototype.hasOwnProperty.call(this.numToAttrib, n)) {
        this.attribToNum[String(this.numToAttrib[n])] = Number(n);
      }
    }
    return this;
  }

  clone() {
    return new AttributePool().fromJsonable(this.toJsonable());
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = AttributePool;
}
if (typeof window !== 'undefined') {
  window.AttributePool = AttributePool;
}
