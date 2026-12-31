'use strict';

const ESC = 0x1b;
const GS = 0x1d;
const FS = 0x1c;
const DLE = 0x10;

// Number of fixed argument bytes that follow each two-byte command.
const FIXED = {
  [ESC]: {
    '@': 0, '!': 1, '-': 1, E: 1, G: 1, a: 1, d: 1, J: 1, e: 1, K: 1, M: 1, t: 1, R: 1,
    2: 0, 3: 1, ' ': 1, $: 2, '\\': 2, p: 3, i: 0, m: 0, '{': 1, V: 1, r: 1, T: 1, W: 8,
    S: 0, L: 0, '\f': 0, c: 2, '=': 1, '?': 1, '%': 1, U: 1, u: 1, v: 0,
  },
  [GS]: {
    '!': 1, B: 1, L: 2, W: 2, H: 1, h: 1, w: 1, f: 1, a: 1, r: 1, I: 1, '/': 1, ':': 0,
    P: 2, $: 2, '\\': 2, b: 1, c: 0, T: 1, '^': 3, g: 4, z: 2,
  },
  [FS]: { '&': 0, '.': 0, '!': 1, '-': 1, S: 2, W: 1, C: 1, p: 2 },
};

const PREFIX = { [ESC]: 'ESC', [GS]: 'GS', [FS]: 'FS', [DLE]: 'DLE' };

function toBytes(input) {
  if (typeof input === 'string') return Buffer.from(input, 'latin1');
  if (input instanceof Uint8Array) return Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  if (input instanceof ArrayBuffer) return Buffer.from(input);
  if (Array.isArray(input)) return Buffer.concat(input.map((part) => (typeof part === 'number' ? Buffer.from([part]) : toBytes(part))));
  throw new TypeError('Expected a Buffer, Uint8Array, ArrayBuffer, array of bytes or binary string');
}

// Length of the arguments after the two command bytes. Returns null for a
// command we do not know, and Infinity when the length bytes are missing.
function argLength(buf, i) {
  const lead = buf[i];
  const c = String.fromCharCode(buf[i + 1]);
  const a = i + 2;
  const at = (n) => (a + n < buf.length ? buf[a + n] : Infinity);
  const u16 = (n) => at(n) + at(n + 1) * 256;
  const untilNul = () => {
    const end = buf.indexOf(0, a);
    return end === -1 ? Infinity : end - a + 1;
  };

  if (lead === DLE) {
    if (c === '\x04') return at(0) === 7 || at(0) === 8 ? 2 : 1;
    if (c === '\x05') return 1;
    if (c === '\x14') return at(0) === 8 ? 8 : 3;
    return null;
  }

  const fixed = FIXED[lead][c];
  if (fixed !== undefined) return fixed;
  if (c === '(') return 3 + u16(1);

  if (lead === ESC) {
    if (c === 'D') return untilNul();
    if (c === '*') return 3 + u16(1) * (at(0) >= 32 ? 3 : 1);
    if (c === '&') {
      let n = 3;
      for (let ch = at(1); ch <= at(2) && n !== Infinity; ch++) n += 1 + at(0) * at(n);
      return Number.isNaN(n) ? Infinity : n;
    }
  }
  if (lead === GS) {
    if (c === 'k') return at(0) <= 6 ? 1 + (buf.indexOf(0, a + 1) === -1 ? Infinity : buf.indexOf(0, a + 1) - a) : 2 + at(1);
    if (c === 'V') return [65, 66, 97, 98, 103, 104].includes(at(0)) ? 2 : 1;
    if (c === 'v') return 6 + u16(2) * u16(4);
    if (c === '8') return 5 + u16(1) + u16(3) * 65536;
    if (c === '*') return 2 + at(0) * at(1) * 8;
  }
  if (lead === FS && c === '2') return 2 + 72;
  return null;
}

/** Split an ESC/POS byte stream into text runs, control characters and commands. */
function parse(input) {
  const buf = toBytes(input);
  const out = [];
  let i = 0;

  while (i < buf.length) {
    const b = buf[i];
    if (b >= 0x20) {
      const start = i;
      while (i < buf.length && buf[i] >= 0x20) i++;
      out.push({ type: 'text', offset: start, bytes: buf.subarray(start, i) });
      continue;
    }
    if (!PREFIX[b]) {
      out.push({ type: 'control', offset: i, code: b });
      i++;
      continue;
    }
    if (i + 1 >= buf.length) {
      out.push({ type: 'truncated', offset: i, name: PREFIX[b] });
      break;
    }
    const char = String.fromCharCode(buf[i + 1]);
    const label = buf[i + 1] > 0x20 && buf[i + 1] < 0x7f ? char : '0x' + buf[i + 1].toString(16).padStart(2, '0');
    const name = `${PREFIX[b]} ${label}`;
    const len = argLength(buf, i);
    if (len === null) {
      out.push({ type: 'unknown', offset: i, name });
      i += 2;
      continue;
    }
    const end = i + 2 + len;
    if (!(end <= buf.length)) {
      out.push({ type: 'truncated', offset: i, name });
      break;
    }
    out.push({ type: 'command', offset: i, name, args: buf.subarray(i + 2, end) });
    i = end;
  }
  return out;
}

module.exports = { parse };
