import { describe, expect, it } from 'vitest';
import {
  composedCells,
  imeFieldGone,
  imeForCursor,
  isImeKey,
  pressKeepsFocus,
  reseatsOnFocus,
  reseatTakesBack,
  reseatWanted,
} from '../../src/webview/ime';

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

describe('the window comes back to the front', () => {
  const windows = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0';
  const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)';

  it('only the desktop app on Windows re-seats the text element', () => {
    expect(reseatsOnFocus('desktop', windows)).toBe(true);
    expect(reseatsOnFocus('desktop', mac)).toBe(false);
    expect(reseatsOnFocus('vscode', windows)).toBe(false);
  });

  it('not while text is being composed, and not when the element does not have the focus', () => {
    expect(reseatWanted(false, true)).toBe(true);
    expect(reseatWanted(true, true)).toBe(false);
    expect(reseatWanted(false, false)).toBe(false);
  });

  it('the focus is taken back only when nothing else has it', () => {
    expect(reseatTakesBack(null)).toBe(true);
    expect(reseatTakesBack('BODY')).toBe(true);
    expect(reseatTakesBack('body')).toBe(true);
    expect(reseatTakesBack('INPUT')).toBe(false);
    expect(reseatTakesBack('TEXTAREA')).toBe(false);
  });
});

describe('a press on the screen and the keyboard focus', () => {
  // What the press is on: `inside` is the control it is in, if any.
  const on = (inside: string | null) => ({ closest: (selector: string) => (inside && selector.split(', ').includes(inside) ? {} : null) });

  it('a press on the screen or beside it keeps the focus on the text element of a double-byte session', () => {
    expect(pressKeepsFocus(on(null), true)).toBe(true);
    expect(pressKeepsFocus(null, true)).toBe(true);
  });

  it('a control that takes the focus itself gets it', () => {
    for (const control of ['input', 'textarea', 'select', 'button', 'a[href]', '[contenteditable]']) expect(pressKeepsFocus(on(control), true)).toBe(false);
  });

  it('a single-byte session is as it was', () => {
    expect(pressKeepsFocus(on(null), false)).toBe(false);
  });
});

describe('the input method after the screen it was opened on', () => {
  const j = { start: 84, length: 10, bypass: false, takes: 'dbcs' as const };
  const screen = (fields: Array<{ start: number; length: number; bypass: boolean; takes?: 'dbcs' | 'mixed' | 'kana' }>) => ({ cols: 80, cursor: { row: 0, col: 0 }, fields });

  it('the field is still there: another field of the same screen', () => {
    expect(imeFieldGone(screen([j, { start: 120, length: 10, bypass: false, takes: 'mixed' }]), 84)).toBe(false);
    expect(imeFieldGone(screen([{ ...j, takes: 'kana' }]), 84)).toBe(false);
  });

  it('gone: another screen, with a command line or with another kind of field in that place', () => {
    expect(imeFieldGone(screen([{ start: 1527, length: 153, bypass: false, takes: 'mixed' }]), 84)).toBe(true);
    expect(imeFieldGone(screen([{ start: 84, length: 10, bypass: false }]), 84)).toBe(true);
    expect(imeFieldGone(screen([{ ...j, bypass: true }]), 84)).toBe(true);
    expect(imeFieldGone(screen([]), 84)).toBe(true);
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
