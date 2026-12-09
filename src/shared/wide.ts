/**
 * Double-byte characters in the snapshot text (beta). A double-byte character takes two cells:
 * the first cell holds the glyph and the second WIDE_CONT; a character beyond U+FFFF holds its
 * surrogate pair over the two cells instead. Nothing here is used in a single-byte session.
 */

/** The cell after a double-byte character (a noncharacter that no table maps to). */
export const WIDE_CONT = '\uffff';

function isHigh(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLow(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

/** True when the text at a cell is the second cell of a double-byte character. */
export function isContinuation(text: string, i: number): boolean {
  const c = text.charAt(i);
  if (c === WIDE_CONT) return true;
  return isLow(c.charCodeAt(0)) && isHigh(text.charCodeAt(i - 1));
}

/** The glyph of the double-byte character that starts at a cell (it covers this cell and the next), or undefined. */
export function wideGlyphAt(text: string, i: number): string | undefined {
  const c = text.charAt(i);
  if (c === '' || c === WIDE_CONT) return undefined;
  if (isHigh(c.charCodeAt(0))) return isLow(text.charCodeAt(i + 1)) ? c + text.charAt(i + 1) : undefined;
  return text.charAt(i + 1) === WIDE_CONT ? c : undefined;
}

/**
 * How many cells the background of a cell covers when it is painted: 2 for the first cell of a
 * double-byte character (the glyph is drawn across both, so both are filled before it), 0 for
 * its second cell (already filled; filling it again would cover the right half of the glyph),
 * 1 for every other cell.
 */
export function backgroundCells(text: string, i: number): 0 | 1 | 2 {
  if (isContinuation(text, i)) return 0;
  return wideGlyphAt(text, i) === undefined ? 1 : 2;
}

/** The text of cells without the continuation markers: what Copy and Find see. A lone surrogate pair stays whole. */
export function withoutContinuations(text: string): string {
  return text.split(WIDE_CONT).join('');
}
