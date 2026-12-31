'use strict';

const { createHash } = require('node:crypto');
const { parse } = require('./parse');
const CODEPAGES = require('./codepages');

const FONT_WIDTH = { A: 12, B: 9 };
const DEFAULT_LINE_DOTS = 30;
const BARCODES = ['UPC-A', 'UPC-E', 'EAN13', 'EAN8', 'CODE39', 'ITF', 'CODABAR', 'CODE93', 'CODE128'];

// `ESC R n` swaps these ASCII positions for national characters.
const NATIONAL_KEYS = '#$@[\\]^`{|}~';
const NATIONAL = { 1: '#$à°ç§^`éùè¨', 2: '#$§ÄÖÜ^`äöüß', 3: '£$@[\\]^`{|}~' };

const on = (n) => (n & 1) === 1;
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex').slice(0, 8);

function freshStyle() {
  return { font: 'A', bold: false, underline: false, invert: false, w: 1, h: 1 };
}

/** Run the byte stream through a small printer model. */
function layout(input, options = {}) {
  const columns = options.columns ?? 48;
  if (!Number.isInteger(columns) || columns < 1) throw new RangeError('columns must be a positive whole number');
  const minFeed = options.minFeedBeforeCut ?? 3;
  const paper = columns * FONT_WIDTH.A;

  const rows = [];
  const issues = [];
  let style, align, spacing, letterGap, tabs, marginLeft, areaWidth, codepage, national, qr;
  let cells = [];
  let x = 0;
  let feedSinceInk = Infinity;
  let inkSinceCut = false;
  let initialised = false;
  let pageModeReported = false;
  let wrapped = false;

  function reset() {
    style = freshStyle();
    align = 0;
    spacing = DEFAULT_LINE_DOTS;
    letterGap = 0;
    tabs = null;
    marginLeft = 0;
    areaWidth = paper;
    codepage = 0;
    national = 0;
    qr = '';
  }
  reset();

  const report = (rule, message, offset) => issues.push({ rule, message, row: rows.length + 1, offset });
  const width = () => Math.min(areaWidth, paper - marginLeft);

  function ink() {
    feedSinceInk = 0;
    inkSinceCut = true;
  }

  function flush(dots = spacing) {
    if (cells.length) {
      const used = Math.max(...cells.map((c) => c.x + c.size));
      const shift = marginLeft + (align === 0 ? 0 : ((width() - used) * (align === 1 ? 0.5 : 1)));
      rows.push({ type: 'line', cells: cells.map((c) => ({ ...c, x: c.x + shift })) });
      if (cells.some((c) => c.char !== ' ' || c.style.invert || c.style.underline)) ink();
    } else {
      rows.push({ type: 'blank' });
    }
    feedSinceInk += dots;
    cells = [];
    x = 0;
  }

  function object(row) {
    if (cells.length) flush();
    rows.push(row);
    ink();
  }

  function warnUtf8(bytes, offset) {
    const text = Buffer.from(bytes).toString('latin1');
    const seen = new Set();
    for (const match of text.matchAll(/[\xc2-\xdf][\x80-\xbf]|[\xe0-\xef][\x80-\xbf]{2}|[\xf0-\xf4][\x80-\xbf]{3}/g)) {
      const raw = Buffer.from(match[0], 'latin1');
      const meant = raw.toString('utf8');
      if (meant.includes('\ufffd') || seen.has(meant)) continue;
      seen.add(meant);
      const printed = [...raw].map(decode).join('');
      report('utf8-text', `"${meant}" was sent as UTF-8 and will print as "${printed}"`, offset + match.index);
    }
  }

  function decode(byte) {
    if (byte < 0x80) {
      const char = String.fromCharCode(byte);
      const at = NATIONAL_KEYS.indexOf(char);
      return at !== -1 && NATIONAL[national] ? [...NATIONAL[national]][at] : char;
    }
    return CODEPAGES[codepage] ? CODEPAGES[codepage].chars[byte - 0x80] : '\ufffd';
  }

  function write(item) {
    if (item.bytes.some((b) => b >= 0x80)) {
      if (!CODEPAGES[codepage]) {
        report('unknown-codepage', `Code page ${codepage} is not supported here, so non-ASCII text shows as \ufffd`, item.offset);
      }
      warnUtf8(item.bytes, item.offset);
    }
    item.bytes.forEach((byte, i) => {
      if (byte === 0x7f) return;
      const size = FONT_WIDTH[style.font] * style.w;
      if (x + size > width() && cells.length) {
        if (!wrapped) {
          const start = cells.map((c) => c.char).join('').trim().slice(0, 24);
          report('wrapped-line', `Text is wider than the paper and wraps: "${start}..."`, item.offset + i);
        }
        flush();
        wrapped = true;
      }
      cells.push({ char: decode(byte), x, size, style: { ...style } });
      x += size + letterGap * style.w;
    });
  }

  function tab() {
    const unit = FONT_WIDTH[style.font] * style.w;
    const stops = tabs || Array.from({ length: 32 }, (_, i) => (i + 1) * 8 * unit);
    const next = stops.find((stop) => stop > x);
    if (next !== undefined && next < width()) x = next;
  }

  function cut(kind, feeds, offset) {
    if (cells.length) flush();
    if (inkSinceCut && !feeds && feedSinceInk < minFeed * DEFAULT_LINE_DOTS) {
      report('cut-too-soon', `Only ${Math.floor(feedSinceInk / DEFAULT_LINE_DOTS)} line(s) fed before the cut (want ${minFeed}), so the blade may slice the last lines`, offset);
    }
    rows.push({ type: 'cut', kind });
    inkSinceCut = false;
    feedSinceInk = Infinity;
  }

  function symbol(args) {
    // GS ( k pL pH cn fn ...
    const [cn, fn] = [args[3], args[4]];
    const names = { 48: 'PDF417', 49: 'QR', 50: 'MaxiCode', 51: 'GS1 DataBar', 52: 'Composite', 53: 'Aztec', 54: 'DataMatrix' };
    if (fn === 80) qr = args.subarray(6).toString('utf8');
    if (fn === 81) object({ type: 'code', name: names[cn] || `2D symbol ${cn}`, data: qr });
  }

  const handlers = {
    'ESC @': () => { cells = []; x = 0; reset(); initialised = true; },
    'ESC !': ([n]) => Object.assign(style, { font: n & 1 ? 'B' : 'A', bold: !!(n & 8), h: n & 16 ? 2 : 1, w: n & 32 ? 2 : 1, underline: !!(n & 128) }),
    'GS !': ([n]) => Object.assign(style, { w: ((n >> 4) & 7) + 1, h: (n & 7) + 1 }),
    'ESC E': ([n]) => { style.bold = on(n); },
    'ESC G': ([n]) => { style.bold = on(n); },
    'ESC -': ([n]) => { style.underline = [1, 2, 49, 50].includes(n); },
    'GS B': ([n]) => { style.invert = on(n); },
    'ESC M': ([n]) => { style.font = n === 1 || n === 49 ? 'B' : 'A'; },
    'ESC a': ([n]) => { if (!cells.length) align = [0, 1, 2, 48, 49, 50].includes(n) ? n % 48 : align; },
    'ESC t': ([n]) => { codepage = n; },
    'ESC R': ([n]) => { national = n; },
    'ESC 2': () => { spacing = DEFAULT_LINE_DOTS; },
    'ESC 3': ([n]) => { spacing = n; },
    'ESC 0x20': ([n]) => { letterGap = n; },
    'ESC $': ([lo, hi]) => { x = lo + hi * 256; },
    'ESC \\': ([lo, hi]) => { x = Math.max(0, x + ((lo + hi * 256) << 16 >> 16)); },
    'ESC D': (args) => { tabs = [...args].filter(Boolean).map((n) => n * FONT_WIDTH[style.font] * style.w); },
    'GS L': ([lo, hi]) => { if (!cells.length) marginLeft = lo + hi * 256; },
    'GS W': ([lo, hi]) => { if (!cells.length) areaWidth = lo + hi * 256; },
    'ESC d': ([n]) => {
      const lines = cells.length ? Math.max(n, 1) : n;
      for (let i = 0; i < lines; i++) flush();
    },
    'ESC J': ([n]) => {
      if (cells.length) flush(n);
      else { rows.push({ type: 'note', text: `feed ${n} dots` }); feedSinceInk += n; }
    },
    'ESC p': ([pin]) => rows.push({ type: 'note', text: `open drawer ${pin % 48 === 1 ? 2 : 1}` }),
    'ESC i': (_, offset) => cut('partial', false, offset),
    'ESC m': (_, offset) => cut('partial', false, offset),
    'GS V': ([m], offset) => cut([0, 48, 65, 97, 103].includes(m) ? 'full' : 'partial', m >= 65, offset),
    'GS k': (args) => {
      const m = args[0];
      const data = m <= 6 ? args.subarray(1, -1) : args.subarray(2);
      object({ type: 'code', name: BARCODES[m <= 6 ? m : m - 65] || `barcode ${m}`, data: data.toString('latin1').replace(/[^\x20-\x7e]/g, (c) => '\\x' + c.charCodeAt(0).toString(16).padStart(2, '0')) });
    },
    'GS v': (args) => object({ type: 'image', w: (args[2] + args[3] * 256) * 8, h: args[4] + args[5] * 256, hash: hash(args.subarray(6)) }),
    'ESC *': (args) => {
      cells = [];
      object({ type: 'image', w: args[1] + args[2] * 256, h: args[0] >= 32 ? 24 : 8, hash: hash(args.subarray(3)) });
    },
    'GS (': (args) => {
      if (args[0] === 0x6b) symbol(args);
      if (args[0] === 0x4c) graphics(args.subarray(3));
    },
    'GS 8': (args) => graphics(args.subarray(5)),
    'FS p': ([n]) => object({ type: 'note', text: `stored logo ${n}` }),
    'ESC L': (_, offset) => {
      if (!pageModeReported) report('page-mode', 'Page mode is not laid out; positions in this part are approximate', offset);
      pageModeReported = true;
    },
  };

  let pending = null;
  function graphics(args) {
    if (args[1] === 112) pending = { type: 'image', w: args[6] + args[7] * 256, h: args[8] + args[9] * 256, hash: hash(args.subarray(10)) };
    if ((args[1] === 2 || args[1] === 50) && pending) { object(pending); pending = null; }
  }

  for (const item of parse(input)) {
    if (item.type === 'text') {
      if (!initialised) {
        report('no-init', 'Text is printed before ESC @, so it inherits styles from the previous job', item.offset);
        initialised = true;
      }
      write(item);
    } else if (item.type === 'control') {
      if (item.code === 0x0a) { flush(); wrapped = false; }
      else if (item.code === 0x09) tab();
    } else if (item.type === 'command') {
      handlers[item.name]?.(item.args, item.offset);
    } else if (item.type === 'unknown') {
      report('unknown-command', `Unknown command ${item.name}`, item.offset);
    } else {
      report('truncated', `${item.name} is cut off before its data ends`, item.offset);
    }
  }

  if (cells.length) {
    const text = cells.map((c) => c.char).join('').trim();
    if (text) report('unprinted-text', `"${text.slice(0, 24)}" has no line feed after it, so it stays in the printer buffer`);
    flush();
  }
  if (inkSinceCut) report('no-cut', 'The job ends without a paper cut');

  return { rows, issues, paper };
}

module.exports = { layout, FONT_WIDTH };
