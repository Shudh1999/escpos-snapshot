export type Input = Uint8Array | ArrayBuffer | string | ReadonlyArray<number | Uint8Array>;

export type Rule =
  | 'utf8-text' | 'wrapped-line' | 'cut-too-soon' | 'no-cut' | 'no-init' | 'unprinted-text'
  | 'unknown-codepage' | 'unknown-command' | 'truncated' | 'page-mode';

export interface LayoutOptions {
  /** Font A characters per line. 48 for most 80mm printers, 32 for most 58mm ones. Default 48. */
  columns?: number;
}
export interface CheckOptions extends LayoutOptions {
  /** Rules to skip. */
  ignore?: Rule[];
  /** Lines that must be fed before a cut that does not feed by itself. Default 3. */
  minFeedBeforeCut?: number;
}
export interface Issue {
  rule: Rule;
  message: string;
  /** 1-based row in the rendered receipt. */
  row: number;
  /** Byte position in the input, when there is one. */
  offset?: number;
}
export type Token =
  | { type: 'text'; offset: number; bytes: Uint8Array }
  | { type: 'control'; offset: number; code: number }
  | { type: 'command'; offset: number; name: string; args: Uint8Array }
  | { type: 'unknown' | 'truncated'; offset: number; name: string };

export function parse(input: Input): Token[];
export function render(input: Input, options?: LayoutOptions): string;
export function text(input: Input, options?: LayoutOptions): string;
export function check(input: Input, options?: CheckOptions): Issue[];
export function assertPrintable(input: Input, options?: CheckOptions): void;
