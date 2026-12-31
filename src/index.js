'use strict';

const { parse } = require('./parse');
const { layout, FONT_WIDTH } = require('./layout');

const sameStyle = (a, b) => ['font', 'bold', 'underline', 'invert', 'w', 'h'].every((k) => a[k] === b[k]);

function describe(style) {
  const parts = [];
  if (style.bold) parts.push('bold');
  if (style.underline) parts.push('underline');
  if (style.invert) parts.push('invert');
  if (style.font === 'B') parts.push('font B');
  if (style.w > 1 || style.h > 1) parts.push(`${style.w}x${style.h}`);
  return parts.join(' ');
}

function runs(cells) {
  const out = [];
  for (const cell of cells) {
    const last = out[out.length - 1];
    if (last && sameStyle(last.style, cell.style)) last.text += cell.char;
    else out.push({ style: cell.style, text: cell.char });
  }
  return out.filter((r) => r.text.trim());
}

function renderLine(cells, paper) {
  const unit = Math.min(...cells.map((c) => FONT_WIDTH[c.style.font]));
  const cols = Math.floor(paper / unit);
  let line = '';
  for (const cell of cells) {
    const col = Math.max(0, Math.round(cell.x / unit));
    if (col < line.length && cell.char === ' ') continue;
    line = line.padEnd(col) + cell.char;
  }
  const segments = runs(cells);
  const notes = segments
    .map((r) => [describe(r.style), r.text.trim()])
    .filter(([style]) => style)
    .map(([style, text]) => (segments.length === 1 ? style : `${style} "${text}"`));
  return `|${line.padEnd(cols)}|${notes.length ? ' ' + notes.join(', ') : ''}`;
}

/** Draw the receipt as readable text, ready for a snapshot test. */
function render(input, options) {
  const { rows, paper } = layout(input, options);
  const cols = Math.floor(paper / FONT_WIDTH.A);
  return rows.map((row) => {
    switch (row.type) {
      case 'line': return renderLine(row.cells, paper);
      case 'blank': return `|${' '.repeat(cols)}|`;
      case 'cut': return `${'-'.repeat(cols + 2)} ${row.kind} cut`;
      case 'code': return `<${row.name} ${JSON.stringify(row.data)}>`;
      case 'image': return `<image ${row.w}x${row.h} ${row.hash}>`;
      default: return `<${row.text}>`;
    }
  }).join('\n');
}

/** Only the printed words, one receipt line per text line. */
function text(input, options) {
  return layout(input, options).rows
    .filter((row) => row.type === 'line')
    .map((row) => {
      let line = '';
      let end = null;
      for (const c of row.cells) {
        if (end !== null && c.x - end >= c.size) line += ' ';
        line += c.char;
        end = c.x + c.size;
      }
      return line.trim();
    })
    .join('\n');
}

/** List likely printing problems. An empty array means none were found. */
function check(input, options = {}) {
  const ignore = new Set(options.ignore || []);
  return layout(input, options).issues.filter((issue) => !ignore.has(issue.rule));
}

/** Throw when `check` finds a problem. */
function assertPrintable(input, options) {
  const issues = check(input, options);
  if (!issues.length) return;
  const list = issues.map((i) => `  - [${i.rule}] row ${i.row}: ${i.message}`).join('\n');
  const error = new Error(`Receipt has ${issues.length} problem(s):\n${list}\n\n${render(input, options)}`);
  error.issues = issues;
  throw error;
}

module.exports = { parse, render, text, check, assertPrintable };
