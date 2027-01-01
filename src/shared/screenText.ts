import { ATTR_NORMAL, decodeAttribute, isAttribute } from '../engine/attributes';
import type { KeyAction } from './keymap';
import type { ScreenSnapshot } from './protocol';
import { WIDE_CONT, isContinuation, wideGlyphAt } from './wide';

const NULL = '\u0000';

/** One horizontal run of a field on a row. */
export interface FieldRange {
  row: number;
  col: number;
  length: number;
  fieldIndex: number;
  bypass: boolean;
}

/** Splits every field of the snapshot into per-row runs (fields can wrap). */
export function fieldRanges(s: Pick<ScreenSnapshot, 'rows' | 'cols' | 'fields'>): FieldRange[] {
  const out: FieldRange[] = [];
  s.fields.forEach((f, fieldIndex) => {
    let start = f.start;
    let remaining = f.length;
    while (remaining > 0 && start < s.rows * s.cols) {
      const row = Math.floor(start / s.cols);
      const col = start % s.cols;
      const length = Math.min(remaining, s.cols - col);
      out.push({ row, col, length, fieldIndex, bypass: f.bypass });
      start += length;
      remaining -= length;
    }
  });
  return out;
}

/**
 * The parts of each field run the host actually marks as input: cells whose
 * attribute in effect is underlined or reverse. Programs such as WRKDBF define
 * a long input field and then write a plain attribute after the data length,
 * so ACS shows only the data length as the field; boxes should do the same.
 * A field with no marked cell at all (nondisplay password, plain field) is
 * kept whole, so it still gets a box.
 */
export function markedFieldRanges(s: Pick<ScreenSnapshot, 'rows' | 'cols' | 'fields' | 'attrs'>): FieldRange[] {
  const all = fieldRanges(s);
  const runs: FieldRange[] = [];
  for (const r of all) {
    const start = r.row * s.cols + r.col;
    let attr = ATTR_NORMAL;
    for (let i = start - 1; i >= 0; i--) {
      if (isAttribute(s.attrs[i] ?? 0)) {
        attr = s.attrs[i]!;
        break;
      }
    }
    let marked = isMarked(attr);
    let runStart = -1;
    for (let c = 0; c <= r.length; c++) {
      if (c < r.length && isAttribute(s.attrs[start + c] ?? 0)) marked = isMarked(s.attrs[start + c]!);
      const on = c < r.length && marked;
      if (on && runStart < 0) runStart = c;
      if (!on && runStart >= 0) {
        runs.push({ ...r, col: r.col + runStart, length: c - runStart });
        runStart = -1;
      }
    }
  }
  const markedFields = new Set(runs.map((r) => r.fieldIndex));
  return [...runs, ...all.filter((r) => !markedFields.has(r.fieldIndex))].sort(
    (x, y) => x.fieldIndex - y.fieldIndex || x.row - y.row || x.col - y.col,
  );
}

/**
 * Cells covered by an Enhanced-mode field decoration (box or long-field line):
 * every cell of an input field that is not bypass (protected). Everywhere else
 * the host's own underline attribute is drawn as it is (underlined headings,
 * protected fields), the same as ACS and Classic mode.
 */
export function decoratedFieldCells(s: Pick<ScreenSnapshot, 'rows' | 'cols' | 'fields'>): Uint8Array<ArrayBuffer> {
  const mask = new Uint8Array(s.rows * s.cols);
  for (const f of s.fields) {
    if (!f.bypass) mask.fill(1, f.start, Math.min(mask.length, f.start + f.length));
  }
  return mask;
}

function isMarked(attr: number): boolean {
  const a = decodeAttribute(attr);
  return !a.nondisplay && (a.underline || a.reverse);
}

/**
 * Whether the screen text (one line per row) is an IBM i sign-on screen: a row near the
 * top says "Sign On" (QDSIGNON, QDSIGNON2 and the usual customised copies keep that title).
 */
export function isSignonScreen(screenText: string): boolean {
  return screenText.split(/\r?\n/, 4).some((r) => /\bSign\s*On\b/i.test(r));
}

export function rowText(s: Pick<ScreenSnapshot, 'cols' | 'text'>, row: number): string {
  return s.text.slice(row * s.cols, (row + 1) * s.cols).split(NULL).join(' ');
}

/**
 * Every row as it is seen on the screen: nulls, and the cells after a nondisplay attribute
 * up to the next attribute, are spaces, the same rule Copy follows, so nothing hidden can
 * be found or copied. Each row is the full width of the screen, so a position in the
 * string is the column on the screen.
 */
export function visibleRows(s: Pick<ScreenSnapshot, 'rows' | 'cols' | 'text' | 'attrs'>): string[] {
  const rows: string[] = [];
  let hidden = decodeAttribute(ATTR_NORMAL).nondisplay;
  for (let row = 0; row < s.rows; row++) {
    let line = '';
    for (let col = 0; col < s.cols; col++) {
      const idx = row * s.cols + col;
      const a = s.attrs[idx] ?? 0;
      if (isAttribute(a)) hidden = decodeAttribute(a).nondisplay;
      const ch = s.text.charAt(idx);
      line += ch === '' || ch === NULL || hidden ? ' ' : ch;
    }
    rows.push(line);
  }
  return rows;
}

/** The run of non-blank characters under a column. */
export function wordAt(line: string, col: number): { text: string; start: number } {
  let a = col;
  let b = col;
  while (a > 0 && line.charAt(a - 1) !== ' ') a -= 1;
  while (b < line.length && line.charAt(b) !== ' ') b += 1;
  return { text: line.slice(a, b), start: a };
}

type ClickRange = { start: number; end: number };
type ClickField = { col: number; length: number };

function clipToField(start: number, end: number, field?: ClickField): ClickRange {
  if (!field) return { start, end };
  return { start: Math.max(start, field.col), end: Math.min(end, field.col + field.length - 1) };
}

/**
 * What a triple-click at `col` selects on a row (inclusive columns): everything between the
 * blanks around the pointer, quotes and punctuation included, clipped to the input field it
 * sits in; a blank inside an input field selects the field's run on that row; a blank
 * anywhere else selects nothing.
 */
export function tripleClickRange(line: string, col: number, field?: ClickField): ClickRange | undefined {
  if (line.charAt(col) !== ' ' && col < line.length) {
    const w = wordAt(line, col);
    return clipToField(w.start, w.start + w.text.length - 1, field);
  }
  return field ? { start: field.col, end: field.col + field.length - 1 } : undefined;
}

const WORD_CHAR = /[\p{L}\p{N}]/u;

/**
 * The quoted strings on a row: the columns of the opening and the closing quote. A quote
 * opens a string when no letter or digit stands before it, and closes it when none follows,
 * so the apostrophe in "don't" or "user's" is neither; a doubled quote inside the string
 * ('it''s') belongs to it. A quote with no partner on the row is plain text.
 */
export function quotedSpans(line: string): Array<{ open: number; close: number }> {
  const out: Array<{ open: number; close: number }> = [];
  for (let i = 0; i < line.length; i++) {
    const q = line.charAt(i);
    if (q !== "'" && q !== '"') continue;
    if (i > 0 && WORD_CHAR.test(line.charAt(i - 1))) continue;
    let j = i + 1;
    for (; j < line.length; j++) {
      if (line.charAt(j) !== q) continue;
      if (line.charAt(j + 1) === q) {
        j += 1;
        continue;
      }
      if (j + 1 < line.length && WORD_CHAR.test(line.charAt(j + 1))) continue;
      break;
    }
    if (j >= line.length) continue;
    out.push({ open: i, close: j });
    i = j;
  }
  return out;
}

/** Punctuation that ends a word without being part of it: `ABC;` `ABC,` `Enter.` `Name:`. */
const TRAILING = /[;,.:]+$/;

/**
 * What a double-click at `col` selects on a row (inclusive columns): inside a quoted string,
 * the text between the quotes without the quotes; otherwise the word under the pointer
 * without the punctuation that ends it. Both are clipped to the input field the pointer sits
 * in. On a blank it selects what the triple-click does: the field's run inside an input
 * field, nothing elsewhere. The triple-click selects the word with everything around it.
 */
export function doubleClickRange(line: string, col: number, field?: ClickField): ClickRange | undefined {
  if (line.charAt(col) === ' ' || col >= line.length) return tripleClickRange(line, col, field);
  const span = quotedSpans(line).find((s) => col >= s.open && col <= s.close);
  if (span && span.close > span.open + 1) {
    const inner = clipToField(span.open + 1, span.close - 1, field);
    if (inner.start <= inner.end) return inner;
  }
  const w = wordAt(line, col);
  const text = w.text.replace(TRAILING, '');
  const bare = clipToField(w.start, w.start + text.length - 1, field);
  if (text.length > 0 && bare.start <= bare.end) return bare;
  return tripleClickRange(line, col, field);
}

export interface UrlHit {
  url: string;
  start: number;
  end: number;
}

const URL_RE = /https?:\/\/[^\s"'<>]+/gi;

/** URLs on a line, with their column spans. */
export function urlsIn(line: string): UrlHit[] {
  const out: UrlHit[] = [];
  for (const m of line.matchAll(URL_RE)) {
    const url = m[0].replace(/[.,;:)]+$/, '');
    out.push({ url, start: m.index, end: m.index + url.length });
  }
  return out;
}

export function urlAt(line: string, col: number): string | undefined {
  return urlsIn(line).find((u) => col >= u.start && col < u.end)?.url;
}

export interface HotspotOptions {
  pf: boolean;
  fp: boolean;
  f: boolean;
  number: boolean;
}

export type Hotspot = { kind: 'key'; action: KeyAction; start: number; length: number } | { kind: 'option'; text: string; start: number; length: number };

/** Classifies the word under a column as a function-key or menu-number hotspot. */
export function hotspotAt(line: string, col: number, opt: HotspotOptions): Hotspot | undefined {
  const w = wordAt(line, col);
  if (!w.text) return undefined;
  const fkey = (n: number, length: number): Hotspot | undefined =>
    n >= 1 && n <= 24 ? { kind: 'key', action: `pf${n}` as KeyAction, start: w.start, length } : undefined;
  let m = /^PF(\d{1,2})\b/i.exec(w.text);
  if (m && opt.pf) return fkey(Number(m[1]), m[0].length);
  m = /^FP(\d{1,2})\b/i.exec(w.text);
  if (m && opt.fp) return fkey(Number(m[1]), m[0].length);
  m = /^F(\d{1,2})\b/i.exec(w.text);
  if (m && opt.f) return fkey(Number(m[1]), m[0].length);
  m = /^(\d{1,2})\.?$/.exec(w.text);
  if (m && opt.number) return { kind: 'option', text: m[1] as string, start: w.start, length: w.text.length };
  return undefined;
}

/**
 * The hotspot a click on a column means. The blank right after a word has always counted as
 * that word (see wordAt); the blank right before a function-key label now counts as that key
 * too: its button is drawn a little wider than its text, so a click on the left rim of the
 * button falls on the position before it. (Seen in a user's trace: the click went one position
 * left of `F9=Retrieve`, moved the cursor there and, with Enter at cursor click on, sent Enter
 * instead of F9.) Only function keys: a menu number has no button.
 */
export function hotspotForClick(line: string, col: number, opt: HotspotOptions): Hotspot | undefined {
  const exact = hotspotAt(line, col, opt);
  if (exact) return exact;
  if (col < 0 || col >= line.length || line.charAt(col) !== ' ') return undefined;
  const after = hotspotAt(line, col + 1, opt);
  return after?.kind === 'key' && after.start === col + 1 ? after : undefined;
}

/** Spans of function-key labels on a line (for 3-D buttons). */
export function keyLabelsIn(line: string): Array<{ start: number; length: number; action: KeyAction }> {
  const out: Array<{ start: number; length: number; action: KeyAction }> = [];
  for (const m of line.matchAll(/(?:^|\s)((?:PF|FP|F)(\d{1,2}))(?=[=:\s]|$)/gi)) {
    const n = Number(m[2]);
    if (n < 1 || n > 24) continue;
    const start = m.index + m[0].length - (m[1] as string).length;
    out.push({ start, length: (m[1] as string).length, action: `pf${n}` as KeyAction });
  }
  return out;
}

export interface PasteOptions {
  tabMode: 'spaces' | 'nextField' | 'tabStop';
  tabSpaces: number;
  tabColumns: number;
}

/** Everything the engine needs to paste a block of text (the Paste settings). */
export interface PasteSettings extends PasteOptions {
  /** A line that runs past the end of its field continues in the next field; off: the rest of the line is dropped. */
  fieldWrap: boolean;
  /** Stop when the next line's position is protected; off: skip to the next row where it is not. */
  stopAtProtected: boolean;
  /** Leave the cursor after the pasted text; off: put it back where the paste started. */
  moveCursorToEnd: boolean;
}

/** Splits a pasted line into text runs and tab actions according to the paste options. */
export function expandTabs(line: string, opt: PasteOptions): Array<{ text: string } | { action: 'tab' }> {
  const out: Array<{ text: string } | { action: 'tab' }> = [];
  let col = 0;
  let buf = '';
  for (const ch of line) {
    if (ch !== '\t') {
      buf += ch;
      col += 1;
      continue;
    }
    if (opt.tabMode === 'nextField') {
      if (buf) out.push({ text: buf });
      buf = '';
      out.push({ action: 'tab' });
      col = 0;
    } else if (opt.tabMode === 'tabStop') {
      const n = Math.max(1, opt.tabColumns);
      const pad = n - (col % n);
      buf += ' '.repeat(pad);
      col += pad;
    } else {
      buf += ' '.repeat(Math.max(0, opt.tabSpaces));
      col += opt.tabSpaces;
    }
  }
  if (buf) out.push({ text: buf });
  return out;
}

/** A subfile found on the screen by its SFLEND marker; rows are 0-based and inclusive. */
export interface SubfileArea {
  top: number;
  bottom: number;
  /** 'more' = More... or + (there are records after this page); 'bottom' = Bottom (the last page). */
  end: 'more' | 'bottom';
  /** Column of the marker text, where the scroll bar should sit. */
  col: number;
}

/**
 * Finds subfiles by the text SFLEND(*MORE) / (*PLUS) puts at the right end of the row
 * after the last record: "More...", "Bottom" or "+". The subfile is taken to be the block
 * of rows above the marker up to (not including) the nearest row that is blank or holds
 * an underlined heading, which is how subfile headings are usually written. Rows with
 * host scroll bars are not considered; the host's own bar wins.
 */
export function detectSubfiles(s: Pick<ScreenSnapshot, 'rows' | 'cols' | 'text' | 'attrs'>): SubfileArea[] {
  const out: SubfileArea[] = [];
  const underlined = (row: number): boolean => {
    let attr = ATTR_NORMAL;
    for (let i = row * s.cols; i < (row + 1) * s.cols; i++) {
      const a = s.attrs[i] ?? 0;
      if (isAttribute(a)) attr = a;
      else if (s.text.charAt(i) !== ' ' && s.text.charAt(i) !== NULL && decodeAttribute(attr).underline) return true;
    }
    return false;
  };
  const blank = (row: number): boolean => rowText(s, row).trim() === '';
  for (let row = 1; row < s.rows; row++) {
    const line = rowText(s, row);
    const trimmed = line.trimEnd();
    const m = /(More\.\.\.|Bottom|\+)$/.exec(trimmed);
    if (!m || m.index < s.cols - 12) continue;
    // The marker row itself is the row after the last record; the records are above it.
    let top = row - 1;
    // A last page that is not full leaves blank rows between its records and Bottom.
    if (m[1] === 'Bottom') while (top > 0 && blank(top) && !underlined(top)) top--;
    while (top > 0 && !blank(top - 1) && !underlined(top - 1)) top--;
    if (top > row - 1 || blank(top) || underlined(top)) continue;
    out.push({ top, bottom: row, end: m[1] === 'Bottom' ? 'bottom' : 'more', col: m.index });
    row = row + 1;
  }
  return out;
}

/** A rectangle of cells, inclusive. */
export interface CellRect {
  row1: number;
  col1: number;
  row2: number;
  col2: number;
}

/**
 * Widens a rectangle so that it does not cut a double-byte character (beta): a left edge on the
 * second cell of one moves to its first cell, a right edge on the first cell moves to the second.
 */
export function wholeWideCharacters(s: Pick<ScreenSnapshot, 'rows' | 'cols' | 'text'>, r: CellRect): CellRect {
  let { col1, col2 } = r;
  if (isContinuation(s.text, r.row1 * s.cols + col1) && col1 > 0) col1 -= 1;
  // Each row has its own edge: the widest right edge wins, so a character on any row is whole.
  for (let row = r.row1; row <= r.row2; row++) {
    if (col2 + 1 < s.cols && wideGlyphAt(s.text, row * s.cols + col2) !== undefined) {
      col2 += 1;
      break;
    }
  }
  for (let row = r.row1; row <= r.row2; row++) {
    if (col1 > 0 && isContinuation(s.text, row * s.cols + col1)) {
      col1 -= 1;
      break;
    }
  }
  return { row1: r.row1, row2: r.row2, col1, col2 };
}

/**
 * The text of the cells of a rectangle, one line per row, as Copy puts it on the clipboard:
 * nulls and non-display cells are blanks, the second cell of a double-byte character adds
 * nothing (a double-byte character is copied once), and trailing blanks are dropped on request.
 */
export function cellsText(s: Pick<ScreenSnapshot, 'cols' | 'text'>, r: CellRect, nondisplay: (idx: number) => boolean, trimTrailing = true, leaveOut?: ReadonlySet<number>): string {
  const lines: string[] = [];
  for (let row = r.row1; row <= r.row2; row++) {
    let line = '';
    for (let col = r.col1; col <= r.col2; col++) {
      const idx = row * s.cols + col;
      const ch = s.text.charAt(idx);
      if (ch === WIDE_CONT || leaveOut?.has(idx)) continue;
      line += ch === NULL || nondisplay(idx) ? ' ' : ch;
    }
    lines.push(trimTrailing ? line.trimEnd() : line);
  }
  return lines.join('\n');
}
