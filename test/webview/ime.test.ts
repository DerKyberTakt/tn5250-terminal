import { describe, expect, it } from 'vitest';
import { composedCells, imeForCursor, isImeKey, pressKeepsFocus } from '../../src/webview/ime';

describe('isImeKey: keys the input method takes', () => {
  it('a key during a composition, and the key that starts one', () => {
    expect(isImeKey({ key: 'a', isComposing: true })).toBe(true);
    expect(isImeKey({ key: 'Enter', isComposing: true })).toBe(true);
    expect(isImeKey({ key: 'Process', isComposing: false })).toBe(true);
    expect(isImeKey({ key: 'a', keyCode: 229 })).toBe(true);
  });

  it('the keys that switch the input method on, off or between modes', () => {
    for (const key of ['ZenkakuHankaku', 'Zenkaku', 'Hankaku', 'Convert', 'NonConvert', 'KanaMode', 'Hiragana', 'Katakana', 'Alphanumeric', 'HangulMode', 'HanjaMode']) {
      expect(isImeKey({ key })).toBe(true);
    }
  });

  it('ordinary keys are the terminal\'s', () => {
    for (const key of ['a', 'Enter', 'F3', 'Control', 'Tab', ' ', 'Backspace']) expect(isImeKey({ key, isComposing: false, keyCode: 65 })).toBe(false);
  });
});

describe('a press on the screen and the keyboard focus', () => {
  it('the main button keeps the focus on the text element of a double-byte session', () => {
    expect(pressKeepsFocus({ button: 0 }, true)).toBe(true);
  });

  it('the other buttons and a single-byte session are as they were', () => {
    expect(pressKeepsFocus({ button: 1 }, true)).toBe(false);
    expect(pressKeepsFocus({ button: 2 }, true)).toBe(false);
    expect(pressKeepsFocus({ button: 0 }, false)).toBe(false);
  });
});

describe('the input method by the field the cursor is in', () => {
  // Row 2: a J field at column 5, an A field at 20, an O field at 40, a Katakana field at 60;
  // row 3: an output field at 5.
  const fields = [
    { start: 80 + 4, length: 10, bypass: false, takes: 'dbcs' as const },
    { start: 80 + 19, length: 10, bypass: false },
    { start: 80 + 39, length: 10, bypass: false, takes: 'mixed' as const },
    { start: 80 + 59, length: 10, bypass: false, takes: 'kana' as const },
    { start: 160 + 4, length: 10, bypass: true, takes: 'dbcs' as const },
  ];
  const at = (row: number, col: number): { field: number; open: boolean | undefined } => imeForCursor({ cols: 80, cursor: { row, col }, fields });

  it('open in a field that takes only double-byte text, and in a Katakana field', () => {
    expect(at(1, 4)).toEqual({ field: 84, open: true });
    expect(at(1, 13)).toEqual({ field: 84, open: true });
    expect(at(1, 60)).toEqual({ field: 139, open: true });
  });

  it('closed in every other single-byte field', () => {
    expect(at(1, 19)).toEqual({ field: 99, open: false });
  });

  it('left as it is in a field that takes both kinds, in an output field and outside the fields', () => {
    expect(at(1, 40)).toEqual({ field: 119, open: undefined });
    expect(at(2, 5)).toEqual({ field: -1, open: undefined });
    expect(at(1, 14)).toEqual({ field: -1, open: undefined });
    expect(at(0, 0)).toEqual({ field: -1, open: undefined });
  });
});

describe('the box of the text being composed', () => {
  it('two positions for a full-width character, one for half-width katakana and Latin letters', () => {
    expect(composedCells('かんじ')).toBe(6);
    expect(composedCells('漢字')).toBe(4);
    expect(composedCells('ｶﾝｼﾞ')).toBe(4);
    expect(composedCells('ABC')).toBe(3);
    expect(composedCells('ＡＢ')).toBe(4);
    expect(composedCells('한글')).toBe(4);
  });
});
