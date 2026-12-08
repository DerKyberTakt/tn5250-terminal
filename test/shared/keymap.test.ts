import { describe, expect, it } from 'vitest';
import { ACS_KEYMAP, classifyKey, isTextKey, keyName, resolveAction } from '../../src/shared/keymap';
import type { KeyEventInfo } from '../../src/shared/protocol';

const k = (key: string, code = key, mods: Partial<KeyEventInfo> = {}): KeyEventInfo => ({
  key,
  code,
  ctrl: false,
  shift: false,
  alt: false,
  meta: false,
  ...mods,
});

describe('keyName', () => {
  it('names plain and modified keys', () => {
    expect(keyName(k('F3'))).toBe('F3');
    expect(keyName(k('F3', 'F3', { shift: true }))).toBe('Shift+F3');
    expect(keyName(k('Enter', 'Enter', { ctrl: true }))).toBe('Ctrl+Enter');
    expect(keyName(k('Enter', 'NumpadEnter'))).toBe('NumpadEnter');
    expect(keyName(k('+', 'NumpadAdd'))).toBe('NumpadAdd');
    expect(keyName(k('Control', 'ControlLeft', { ctrl: true }))).toBe('ControlLeft');
    expect(keyName(k('Control', 'ControlRight', { ctrl: true }))).toBe('ControlRight');
    expect(keyName(k(' ', 'Space'))).toBe('Space');
    expect(keyName(k('a', 'KeyA'))).toBe('A');
    expect(keyName(k('A', 'KeyA', { shift: true }))).toBe('A');
    expect(keyName(k('End', 'End', { alt: true }))).toBe('Alt+End');
    // Keypad with NumLock off: End/Home/arrows get their own names; digits keep the code.
    expect(keyName(k('End', 'Numpad1'))).toBe('NumpadEnd');
    expect(keyName(k('Home', 'Numpad7', { alt: true }))).toBe('Alt+NumpadHome');
    expect(keyName(k('1', 'Numpad1'))).toBe('Numpad1');
  });
});

describe('ACS keymap', () => {
  it('resolves the core 5250 functions', () => {
    expect(resolveAction(k('Enter'), ACS_KEYMAP)).toBe('enter');
    expect(resolveAction(k('Control', 'ControlRight', { ctrl: true }), ACS_KEYMAP)).toBe('newline');
    expect(resolveAction(k('Control', 'ControlLeft', { ctrl: true }), ACS_KEYMAP)).toBe('reset');
    expect(resolveAction(k('Enter', 'NumpadEnter'), ACS_KEYMAP)).toBe('fieldExit');
    expect(resolveAction(k('Enter', 'Enter', { shift: true }), ACS_KEYMAP)).toBe('fieldExit');
    expect(resolveAction(k('F1'), ACS_KEYMAP)).toBe('pf1');
    expect(resolveAction(k('F12'), ACS_KEYMAP)).toBe('pf12');
    expect(resolveAction(k('F1', 'F1', { shift: true }), ACS_KEYMAP)).toBe('pf13');
    expect(resolveAction(k('Escape'), ACS_KEYMAP)).toBe('attn');
    expect(resolveAction(k('Escape', 'Escape', { shift: true }), ACS_KEYMAP)).toBe('sysreq');
    expect(resolveAction(k('PageDown'), ACS_KEYMAP)).toBe('pageDown');
    expect(resolveAction(k('Tab', 'Tab', { shift: true }), ACS_KEYMAP)).toBe('backtab');
    // ACS: End and keypad End = End of Field, Alt+End = Erase Input; Erase EOF on Ctrl+End.
    expect(resolveAction(k('End'), ACS_KEYMAP)).toBe('endOfField');
    expect(resolveAction(k('End', 'Numpad1'), ACS_KEYMAP)).toBe('endOfField');
    expect(resolveAction(k('End', 'Numpad1', { alt: true }), ACS_KEYMAP)).toBe('eraseInput');
    expect(resolveAction(k('End', 'End', { ctrl: true }), ACS_KEYMAP)).toBe('eraseEof');
    expect(resolveAction(k('x', 'KeyX', { ctrl: true }), ACS_KEYMAP)).toBeUndefined();
  });

  it('binds the ACS cursor/edit functions added in 0.1.5 and copy/paste as actions', () => {
    expect(resolveAction(k('ArrowUp', 'ArrowUp', { ctrl: true }), ACS_KEYMAP)).toBe('fastUp');
    expect(resolveAction(k('ArrowDown', 'ArrowDown', { ctrl: true }), ACS_KEYMAP)).toBe('fastDown');
    expect(resolveAction(k('ArrowRight', 'ArrowRight', { alt: true }), ACS_KEYMAP)).toBe('wordRight');
    expect(resolveAction(k('ArrowLeft', 'ArrowLeft', { alt: true }), ACS_KEYMAP)).toBe('wordLeft');
    expect(resolveAction(k('Delete', 'Delete', { ctrl: true }), ACS_KEYMAP)).toBe('deleteWord');
    expect(resolveAction(k('F12', 'F12', { ctrl: true }), ACS_KEYMAP)).toBe('testRequest');
    expect(resolveAction(k('Home', 'Home', { ctrl: true }), ACS_KEYMAP)).toBe('rule');
    expect(resolveAction(k('c', 'KeyC', { ctrl: true }), ACS_KEYMAP)).toBe('copy');
    expect(resolveAction(k('Insert', 'Insert', { ctrl: true }), ACS_KEYMAP)).toBe('copy');
    expect(resolveAction(k('v', 'KeyV', { ctrl: true }), ACS_KEYMAP)).toBe('paste');
    expect(resolveAction(k('Insert', 'Insert', { shift: true }), ACS_KEYMAP)).toBe('paste');
    // macOS: Cmd+C / Cmd+V, and Cmd+Enter for Insert (no Insert key on Apple keyboards).
    expect(resolveAction(k('c', 'KeyC', { meta: true }), ACS_KEYMAP)).toBe('copy');
    expect(resolveAction(k('v', 'KeyV', { meta: true }), ACS_KEYMAP)).toBe('paste');
    expect(resolveAction(k('Enter', 'Enter', { meta: true }), ACS_KEYMAP)).toBe('insert');
    // Dup is assignable but unbound by default (ACS pastes on Shift+Insert).
    expect(Object.values(ACS_KEYMAP)).not.toContain('dup');
    // Paste Next too: ACS has no key for it, only the Edit menu and the Keyboard page.
    expect(Object.values(ACS_KEYMAP)).not.toContain('pasteNext');
  });

  it('binds Find on Screen to Ctrl+F, and to Cmd+F on macOS', () => {
    expect(resolveAction(k('f', 'KeyF', { ctrl: true }), ACS_KEYMAP)).toBe('find');
    expect(resolveAction(k('f', 'KeyF', { meta: true }), ACS_KEYMAP)).toBe('find');
  });

  it('classifies text keys', () => {
    expect(isTextKey(k('a', 'KeyA'))).toBe(true);
    expect(isTextKey(k('5', 'Numpad5'))).toBe(true);
    expect(isTextKey(k('a', 'KeyA', { ctrl: true }))).toBe(false);
    expect(isTextKey(k('Enter'))).toBe(false);
  });

  it('types the characters AltGr produces (Windows reports AltGr as Ctrl+Alt), not Ctrl+Alt chords', () => {
    // German keyboard: AltGr+Q = @, AltGr+E = EUR sign, AltGr+8 = [
    expect(isTextKey(k('@', 'KeyQ', { ctrl: true, alt: true }))).toBe(true);
    expect(isTextKey(k('\u20ac', 'KeyE', { ctrl: true, alt: true }))).toBe(true);
    expect(isTextKey(k('[', 'Digit8', { ctrl: true, alt: true }))).toBe(true);
    expect(classifyKey(k('@', 'KeyQ', { ctrl: true, alt: true }), ACS_KEYMAP)).toEqual({ kind: 'text', text: '@' });
    // Ctrl+Alt+P is a chord (ACS: print screen), Ctrl+Alt+x nothing to type.
    expect(classifyKey(k('p', 'KeyP', { ctrl: true, alt: true }), ACS_KEYMAP)).toEqual({ kind: 'action', action: 'printScreen' });
    expect(isTextKey(k('x', 'KeyX', { ctrl: true, alt: true }))).toBe(false);
    expect(isTextKey(k('@', 'KeyQ', { ctrl: true, alt: true, meta: true }))).toBe(false);
  });

  it('lets the keymap win over typing (10-key)', () => {
    // Keypad + and - produce "+" / "-" but are Field+ / Field- (NumLock on or off).
    expect(classifyKey(k('+', 'NumpadAdd'), ACS_KEYMAP)).toEqual({ kind: 'action', action: 'fieldPlus' });
    expect(classifyKey(k('-', 'NumpadSubtract'), ACS_KEYMAP)).toEqual({ kind: 'action', action: 'fieldMinus' });
    expect(classifyKey(k('Enter', 'NumpadEnter'), ACS_KEYMAP)).toEqual({ kind: 'action', action: 'fieldExit' });
    expect(classifyKey(k('Enter', 'Enter'), ACS_KEYMAP)).toEqual({ kind: 'action', action: 'enter' });
    // Keypad digits and the main-row + / - are still typed.
    expect(classifyKey(k('5', 'Numpad5'), ACS_KEYMAP)).toEqual({ kind: 'text', text: '5' });
    expect(classifyKey(k('.', 'NumpadDecimal'), ACS_KEYMAP)).toEqual({ kind: 'text', text: '.' });
    expect(classifyKey(k('+', 'Equal', { shift: true }), ACS_KEYMAP)).toEqual({ kind: 'text', text: '+' });
    expect(classifyKey(k('-', 'Minus'), ACS_KEYMAP)).toEqual({ kind: 'text', text: '-' });
    expect(classifyKey(k('x', 'KeyX', { ctrl: true }), ACS_KEYMAP)).toEqual({ kind: 'none' });
  });
});
