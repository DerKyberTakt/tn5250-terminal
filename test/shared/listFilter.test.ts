import { describe, expect, it } from 'vitest';
import { codePageOptions, filterBy, keyboardOptions, matchesQuery, wordsOf } from '../../src/shared/listFilter';

const pages = codePageOptions();
const find = (q: string): string[] => filterBy(pages, (o) => o.words, q).map((o) => o.value);

describe('word-start matching', () => {
  it('splits words, drops accents and the zeros before a number', () => {
    expect(wordsOf('037 Español (euro), Latin-2')).toEqual(['37', 'espanol', 'euro', 'latin', '2']);
  });

  it('every typed word must start a word of the entry', () => {
    expect(matchesQuery(['united', 'states'], 'uni sta')).toBe(true);
    expect(matchesQuery(['united', 'states'], 'ted')).toBe(false);
    expect(matchesQuery(['united', 'states'], '')).toBe(true);
  });

  it('has no typo tolerance', () => {
    expect(matchesQuery(['german'], 'germna')).toBe(false);
    expect(find('germna')).toEqual([]);
  });
});

describe('host code page list', () => {
  it('finds a page by its number, with or without the leading zero', () => {
    expect(find('37')).toEqual(['37']);
    expect(find('037')).toEqual(['37']);
    expect(find('1112')).toEqual(['1112']);
    expect(find('114').sort()).toEqual(['1140', '1141', '1142', '1143', '1144', '1145', '1146', '1147', '1148', '1149']);
  });

  it('finds the language aliases', () => {
    expect(find('english').sort()).toEqual(['1140', '1146', '285', '37']);
    expect(find('german').sort()).toEqual(['1141', '273']);
    expect(find('japanese').sort()).toEqual(['1027', '290']);
    expect(find('korean')).toEqual(['833']);
    expect(find('chinese').sort()).toEqual(['28709', '836']);
    expect(find('thai').sort()).toEqual(['1160', '838']);
    expect(find('latvia').sort()).toEqual(['1112', '1156']);
    expect(find('czech').sort()).toEqual(['1153', '870']);
  });

  it('narrows with several words', () => {
    expect(find('english euro').sort()).toEqual(['1140', '1146']);
    expect(find('united kingdom')).toEqual(['285', '1146']);
  });

  it('lists every page when the field is empty, each value once', () => {
    expect(find('').length).toBe(pages.length);
    expect(new Set(pages.map((p) => p.value)).size).toBe(pages.length);
  });
});

describe('host code page order and labels', () => {
  it('is in the order of the number, the number first', () => {
    const labels = pages.map((p) => p.label);
    expect(labels).toContain('273 Germany / Austria');
    expect(labels).toContain('037 United States');
    expect(labels).toContain('838 Thai');
    const numbers = pages.map((p) => Number(p.value));
    expect(numbers).toEqual([...numbers].sort((a, b) => a - b));
    expect(labels.indexOf('037 United States')).toBeLessThan(labels.indexOf('273 Germany / Austria'));
    expect(labels.indexOf('838 Thai')).toBeLessThan(labels.indexOf(pages.find((p) => p.value === '1156')?.label ?? ''));
  });

  it('still finds a page typed as a number', () => {
    expect(find('273')).toEqual(['273']);
    expect(pages.find((p) => p.value === '273')?.label).toBe('273 Germany / Austria');
  });
});

describe('keyboard type list', () => {
  const kb = keyboardOptions();
  const types = (q: string): string[] => filterBy(kb, (o) => o.words, q).map((o) => o.value);

  it('finds a type by its letters, its country or its code page', () => {
    expect(types('usb')).toEqual(['USB']);
    expect(types('german')).toContain('AGB');
    expect(types('japanese')).toEqual(expect.arrayContaining(['JKB', 'JPB', 'JEB', 'KAB', 'JUB']));
    expect(types('korean')).toEqual(['KOB']);
    expect(types('285')).toEqual(['UKB']);
  });

  it('offers every row of IBM\'s table', () => {
    expect(kb.length).toBe(69);
  });
});
