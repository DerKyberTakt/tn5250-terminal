import { describe, expect, it } from 'vitest';
import { isImeKey } from '../../src/webview/ime';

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
