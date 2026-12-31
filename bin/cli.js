#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const { parseArgs } = require('node:util');
const { render, check } = require('../src');

const usage = `Usage: escpos-snapshot [file] [--columns 48] [--no-check]

Prints a readable view of an ESC/POS file, or of stdin when no file is given.
Exits with code 1 when it finds a likely printing problem.`;

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { columns: { type: 'string' }, 'no-check': { type: 'boolean' }, help: { type: 'boolean', short: 'h' } },
  });
  if (values.help) {
    console.log(usage);
  } else {
    const data = fs.readFileSync(positionals[0] ?? 0);
    const options = values.columns ? { columns: Number(values.columns) } : {};
    console.log(render(data, options));
    const issues = values['no-check'] ? [] : check(data, options);
    for (const i of issues) console.error(`[${i.rule}] row ${i.row}: ${i.message}`);
    if (issues.length) process.exitCode = 1;
  }
} catch (error) {
  console.error(`${error.message}\n\n${usage}`);
  process.exitCode = 2;
}
