'use strict';

// Run: node examples/receipt.js
const { printer: Printer, types } = require('node-thermal-printer');
const { render, check } = require('../src');

// The printer is never contacted. We only read the buffer.
const p = new Printer({ type: types.EPSON, interface: 'tcp://127.0.0.1:9100', width: 48, characterSet: 'PC858_EURO' });
p.alignCenter();
p.bold(true);
p.println('MY CAFE');
p.bold(false);
p.alignLeft();
p.leftRight('2 x Tea', '£4.00');
p.leftRight('1 x Fish and chips', '£9.50');
p.drawLine();
p.bold(true);
p.leftRight('TOTAL', '£13.50');
p.bold(false);
p.openCashDrawer();
p.cut({ verticalTabAmount: 1 });

console.log(render(p.getBuffer()));
console.log(check(p.getBuffer(), { ignore: ['no-init'] }));
