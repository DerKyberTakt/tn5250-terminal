import { describe, expect, it } from 'vitest';
import { ComboModel } from '../../src/shared/comboModel';
import { codePageOptions, keyboardOptions } from '../../src/shared/listFilter';

const auto = { value: '', label: 'Automatic: USB', words: [] as string[] };
const kb = (current = ''): ComboModel => new ComboModel(keyboardOptions(), current, auto);
const cp = (current = '37'): ComboModel => new ComboModel(codePageOptions(), current);

describe('combobox model', () => {
  it('closed, shows the current choice; the automatic entry is its label', () => {
    expect(kb('').currentLabel()).toBe('Automatic: USB');
    expect(cp('273').currentLabel()).toBe('Germany / Austria (273)');
    expect(cp('37').isOpen).toBe(false);
  });

  it('opening lists everything with the current choice active', () => {
    const m = cp('273');
    m.open();
    expect(m.isOpen).toBe(true);
    expect(m.shown().length).toBe(codePageOptions().length);
    expect(m.shown()[m.active]?.value).toBe('273');
  });

  it('typing narrows with the existing matcher, by number, name and language', () => {
    const m = cp();
    m.open();
    m.type('german');
    expect(m.shown().map((o) => o.value).sort()).toEqual(['1141', '273']);
    m.type('1112');
    expect(m.shown().map((o) => o.value)).toEqual(['1112']);
    expect(m.active).toBe(0);
    m.type('zzzz');
    expect(m.shown()).toEqual([]);
    expect(m.active).toBe(-1);
    expect(m.choose()).toBeNull();
  });

  it('the automatic entry stays on top whatever is typed, but the first real hit is active', () => {
    const m = kb('');
    m.open();
    m.type('french');
    expect(m.shown()[0]).toBe(auto);
    expect(m.shown()[m.active]?.value).not.toBe('');
    m.type('zzzz');
    expect(m.shown()).toEqual([auto]);
    expect(m.shown()[m.active]).toBe(auto);
  });

  it('arrows move and wrap; Down on a closed box opens it', () => {
    const m = cp('37');
    m.move(1);
    expect(m.isOpen).toBe(true);
    const start = m.active;
    m.move(1);
    expect(m.active).toBe(start + 1);
    m.edge(false);
    expect(m.active).toBe(0);
    m.move(-1);
    expect(m.active).toBe(m.shown().length - 1);
    m.move(1);
    expect(m.active).toBe(0);
    m.edge(true);
    expect(m.active).toBe(m.shown().length - 1);
  });

  it('Enter chooses the active entry, closes, and the choice becomes current', () => {
    const m = cp('37');
    m.open();
    m.type('japan');
    m.move(1);
    const o = m.choose();
    expect(o?.value).toBe('1027');
    expect(m.isOpen).toBe(false);
    expect(m.current).toBe('1027');
    expect(m.shown().length).toBeGreaterThan(2);
  });

  it('a click chooses by index; choosing the automatic entry gives an empty value', () => {
    const m = kb('UKB');
    m.open();
    expect(m.choose(0)?.value).toBe('');
    expect(m.current).toBe('');
  });

  it('Esc (close) leaves the current choice alone and clears the typing', () => {
    const m = cp('285');
    m.open();
    m.type('german');
    m.close();
    expect(m.isOpen).toBe(false);
    expect(m.current).toBe('285');
    expect(m.query).toBe('');
    expect(m.choose()).toBeNull();
  });

  it('clearing the typed text puts the current choice back as active', () => {
    const m = cp('273');
    m.open();
    m.type('fr');
    m.type('');
    expect(m.shown()[m.active]?.value).toBe('273');
  });

  it('keeps IBM\'s order for keyboard types', () => {
    const m = kb();
    m.open();
    expect(m.shown().slice(1).map((o) => o.value)).toEqual(keyboardOptions().map((o) => o.value));
  });
});
