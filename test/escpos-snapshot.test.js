'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { parse, render, text, check, assertPrintable } = require('../src');

const INIT = '\x1b@';
const END = '\n\n\n\n\x1dV\x00';
const job = (body) => Buffer.from(INIT + body + END, 'latin1');
const rules = (input, options) => check(input, options).map((i) => i.rule);
const firstRow = (input, options) => render(input, options).split('\n')[0];

test('a clean receipt has no issues', () => {
  assert.deepEqual(check(job('Tea')), []);
  assert.doesNotThrow(() => assertPrintable(job('Tea')));
});

test('alignment places text on the paper', () => {
  assert.equal(firstRow(job('\x1ba\x01ab'), { columns: 10 }), '|    ab    |');
  assert.equal(firstRow(job('\x1ba\x02ab'), { columns: 10 }), '|        ab|');
});

test('styles are written next to the line', () => {
  assert.match(firstRow(job('\x1bE\x01TOTAL')), /\| bold$/);
  assert.match(firstRow(job('\x1bE\x01TOTAL\x1bE\x00 5')), /\| bold "TOTAL"$/);
  assert.match(firstRow(job('\x1d!\x11AB')), /^\|A B .*\| 2x2$/);
  assert.match(firstRow(job('\x1b!\x01small')), /\| font B$/);
});

test('double-width text uses twice the space', () => {
  assert.deepEqual(rules(job('\x1d!\x10ABCDE'), { columns: 10 }), []);
  assert.deepEqual(rules(job('\x1d!\x10ABCDEF'), { columns: 10 }), ['wrapped-line']);
});

test('a full line is fine and one more character wraps', () => {
  assert.deepEqual(rules(job('x'.repeat(48))), []);
  assert.deepEqual(rules(job('x'.repeat(49))), ['wrapped-line']);
  assert.deepEqual(rules(job('x'.repeat(200))), ['wrapped-line']);
});

test('UTF-8 text is caught and shows what will print', () => {
  const [issue] = check(Buffer.from(INIT + '£5' + END, 'utf8'));
  assert.equal(issue.rule, 'utf8-text');
  assert.match(issue.message, /"£".*"┬ú"/);
  assert.equal(issue.offset, 2);
  assert.deepEqual(rules(Buffer.from(INIT + '₹5' + END, 'utf8')), ['utf8-text']);
});

test('code pages and the UK character set decode the pound sign', () => {
  assert.equal(text(job('\x9c5')), '£5');
  assert.equal(text(job('\x1bt\x10\xa35')), '£5');
  assert.equal(text(job('\x1bt\x13\xd55')), '€5');
  assert.equal(text(job('\x1bR\x03#5')), '£5');
  assert.deepEqual(rules(job('\x1bt\xc8\x9c')), ['unknown-codepage']);
});

test('cuts need enough paper feed first', () => {
  assert.deepEqual(rules(Buffer.from(INIT + 'Tea\n\x1dV\x00')), ['cut-too-soon']);
  assert.deepEqual(rules(Buffer.from(INIT + 'Tea\n\x1dV\x00'), { minFeedBeforeCut: 1 }), []);
  assert.deepEqual(rules(Buffer.from(INIT + 'Tea\n\x1dV\x42\x00', 'latin1')), []);
  assert.deepEqual(rules(Buffer.from(INIT + 'Tea\n\x1bd\x03\x1bm')), []);
});

test('missing cut, missing line feed and missing init', () => {
  assert.deepEqual(rules(Buffer.from(INIT + 'Tea\n')), ['no-cut']);
  assert.deepEqual(rules(Buffer.from(INIT + 'Tea')), ['unprinted-text', 'no-cut']);
  assert.deepEqual(rules(Buffer.from('Tea' + END)), ['no-init']);
  assert.deepEqual(rules(Buffer.from('Tea' + END), { ignore: ['no-init'] }), []);
});

test('QR codes, barcodes, images and the drawer are shown', () => {
  const store = '\x1d(k\x05\x001P0hi';
  const out = render(job(`${store}\x1d(k\x03\x001Q0\x1dk\x04AB1\x00\x1dv0\x00\x01\x00\x02\x00\xff\x0f\x1bp\x00\x19\xfa`));
  assert.match(out, /<QR "hi">/);
  assert.match(out, /<CODE39 "AB1">/);
  assert.match(out, /<image 8x2 [0-9a-f]{8}>/);
  assert.match(out, /<open drawer 1>/);
});

test('image data is never read as text', () => {
  const out = text(job('\x1dv0\x00\x02\x00\x01\x00ABTea'));
  assert.equal(out, 'Tea');
});

test('bad streams are reported, not thrown', () => {
  assert.ok(rules(job('\x1b~Tea')).includes('unknown-command'));
  assert.ok(rules(Buffer.from('\x1b@\x1dv0\x00\xff\xff\x01\x00A', 'latin1')).includes('truncated'));
  assert.ok(rules(Buffer.from([0x1b])).includes('truncated'));
  assert.deepEqual(check(Buffer.alloc(0)), []);
});

test('random bytes never crash and parsing covers every byte in order', () => {
  let seed = 7;
  const next = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 16;
  const leads = [0x1b, 0x1d, 0x1c, 0x10];
  for (let i = 0; i < 3000; i++) {
    const bytes = Uint8Array.from({ length: 80 }, () => (next() % 4 === 0 ? leads[next() % 4] : next() & 0xff));
    render(bytes);
    check(bytes);
    const offsets = parse(bytes).map((t) => t.offset);
    assert.ok(offsets.every((o, n) => n === 0 || o > offsets[n - 1]));
  }
});

test('assertPrintable lists the problems and draws the receipt', () => {
  assert.throws(() => assertPrintable(Buffer.from(INIT + 'Tea\n')), (error) => {
    assert.equal(error.issues.length, 1);
    assert.match(error.message, /\[no-cut\]/);
    assert.match(error.message, /\|Tea /);
    return true;
  });
});

test('input types and invalid options', () => {
  assert.equal(text([0x1b, 0x40, 0x54, 0x0a]), 'T');
  assert.equal(text(new Uint8Array([0x54, 0x0a]).buffer), 'T');
  assert.throws(() => render(null), TypeError);
  assert.throws(() => render('x', { columns: 0 }), RangeError);
});

test('reads output from node-thermal-printer', () => {
  const { printer: Printer } = require('node-thermal-printer');
  const p = new Printer({ type: 'epson', interface: 'tcp://127.0.0.1:9', width: 48, characterSet: 'PC858_EURO' });
  p.leftRight('Tea', '£2.00');
  p.cut();
  assert.equal(firstRow(p.getBuffer()), '|Tea' + ' '.repeat(40) + '£2.00|');
  assert.deepEqual(rules(p.getBuffer(), { ignore: ['no-init'] }), []);
});

test('reads output from @point-of-sale/receipt-printer-encoder', async () => {
  const { default: Encoder } = await import('@point-of-sale/receipt-printer-encoder');
  const bytes = new Encoder({ language: 'esc-pos', columns: 48 })
    .initialize().codepage('cp858').align('center').line('£5 or €6').qrcode('https://example.com').newline(4).cut().encode();
  assert.match(text(bytes), /£5 or €6/);
  assert.match(render(bytes), /<QR "https:\/\/example.com">/);
  assert.deepEqual(check(bytes), []);
});

test('the CLI prints the receipt and sets the exit code', () => {
  const cli = path.join(__dirname, '../bin/cli.js');
  const run = (input, ...args) => spawnSync(process.execPath, [cli, ...args], { input, encoding: 'utf8' });
  const good = run(job('Tea'));
  assert.equal(good.status, 0);
  assert.match(good.stdout, /\|Tea/);
  const bad = run(Buffer.from(INIT + 'Tea\n'));
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /no-cut/);
  assert.equal(run('', 'missing.bin').status, 2);
});
