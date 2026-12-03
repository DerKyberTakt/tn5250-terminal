import { describe, expect, it } from 'vitest';
import { WIDE_CONT, backgroundCells, isContinuation, wideGlyphAt, withoutContinuations } from '../../src/shared/wide';

// "AB" + a double-byte character over two cells + "C" + a character beyond U+FFFF over two cells.
const text = `AB\u7ba1${WIDE_CONT}C\ud842\udfb7`;

describe('double-byte cells', () => {
  it('finds the glyph at the first cell and the continuation at the second', () => {
    expect(wideGlyphAt(text, 2)).toBe('\u7ba1');
    expect(isContinuation(text, 3)).toBe(true);
    expect(wideGlyphAt(text, 5)).toBe('\ud842\udfb7');
    expect(isContinuation(text, 6)).toBe(true);
    expect(wideGlyphAt(text, 0)).toBeUndefined();
  });

  it('fills the background of both cells at the first cell and nothing at the second', () => {
    // Reverse image: filling the second cell after the glyph was drawn covered its right half.
    expect([0, 1, 2, 3, 4, 5, 6].map((i) => backgroundCells(text, i))).toEqual([1, 1, 2, 0, 1, 2, 0]);
  });

  it('gives a null or blank cell its own background', () => {
    expect(backgroundCells('\u0000 ', 0)).toBe(1);
    expect(backgroundCells('\u0000 ', 1)).toBe(1);
  });

  it('drops the continuation markers from copied text', () => {
    expect(withoutContinuations(text)).toBe('AB\u7ba1C\ud842\udfb7');
  });
});
