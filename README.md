# escpos-snapshot

Test ESC/POS receipts without a printer.

It reads the bytes you would send to a thermal printer, draws the receipt as text, and reports likely printing problems. It has no runtime dependencies and works with any library that gives you a buffer.

```
|                     MY CAFE                    | bold
|2 x Tea                                    £4.00|
|1 x Fish and chips                         £9.50|
|------------------------------------------------|
|TOTAL                                     £13.50| bold
<open drawer 1>
```

## Install

```bash
npm install --save-dev escpos-snapshot
```

Needs Node.js 20 or later.

## Use it in a test

```js
const { render, assertPrintable } = require('escpos-snapshot');

test('customer receipt', () => {
  const bytes = buildReceipt(order); // your code: a Buffer or Uint8Array

  assertPrintable(bytes);                  // throws if it finds a problem
  expect(render(bytes)).toMatchSnapshot(); // Jest or Vitest
});
```

With `node-thermal-printer`, pass `printer.getBuffer()`.

## What it checks

| Rule | Problem |
| --- | --- |
| `utf8-text` | Text was sent as UTF-8, so `£` prints as `┬ú` |
| `wrapped-line` | Text is wider than the paper and wraps |
| `cut-too-soon` | Too little paper is fed before the cut, so the last lines may be sliced |
| `no-cut` | The job ends without a cut |
| `unprinted-text` | The last line has no line feed and stays in the printer buffer |
| `no-init` | Text is printed before `ESC @`, so old styles can carry over |
| `unknown-codepage` | The code page is not supported by this library |
| `unknown-command` | The command is not recognised |
| `truncated` | A command ends before its data does |
| `page-mode` | Page mode is used, which is not laid out |

`node-thermal-printer` does not send `ESC @` by itself. Skip that rule if this is fine for you:

```js
assertPrintable(bytes, { ignore: ['no-init'] });
```

## API

- `render(bytes, options)` returns the receipt as text.
- `text(bytes, options)` returns only the words.
- `check(bytes, options)` returns a list of `{ rule, message, row, offset }`.
- `assertPrintable(bytes, options)` throws when `check` finds something.
- `parse(bytes)` returns the raw list of text runs and commands.

Options:

- `columns`: Font A characters per line. Default `48`, common for 80mm paper. Use `32` for most 58mm printers.
- `ignore`: rules to skip.
- `minFeedBeforeCut`: lines needed before a cut that does not feed by itself. Default `3`.

## Command line

```bash
npx escpos-snapshot receipt.bin --columns 32
```

It exits with code 1 when it finds a problem.

## Limits

- It follows Epson's ESC/POS commands. Printers differ, so still print once on the real model.
- StarPRNT, page mode and multi-byte text (Chinese, Japanese, Korean) are not supported.
- Images are shown as a size and a hash, so a snapshot changes when the image does.
- `ESC R` character sets are supported for the USA, France, Germany and the UK.

## Contributing

Bug reports are welcome. Please attach the receipt bytes as a file or hex, and name the printer model. Run `npm test` before you open a pull request.

## License

MIT
