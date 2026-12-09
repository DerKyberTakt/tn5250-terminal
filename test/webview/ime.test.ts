import { describe, expect, it } from 'vitest';
import { composedCells, isImeKey } from '../../src/webview/ime';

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
