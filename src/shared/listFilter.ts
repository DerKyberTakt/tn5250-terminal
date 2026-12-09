import { KEYBOARD_TYPES } from '../engine/nls';
import { CODE_PAGES } from './codepages';

/**
 * What typing into the host code page and keyboard type drop-downs matches: every word typed must
 * be the start of a word of the entry (its label, its country and language words, its number).
 * No typo tolerance: the lists are short and a wrong guess hides entries a person is looking for.
 */

/** Lower case, accents removed, split at everything that is not a letter or a digit. Leading zeros of numbers go: 037 = 37. */
export function wordsOf(text: string): string[] {
  const plain = text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
  return plain
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 0)
    .map((w) => (/^\d+$/.test(w) ? w.replace(/^0+(?=\d)/, '') : w));
}

/** True when every word of the query starts a word of the entry; an empty query matches everything. */
export function matchesQuery(entryWords: readonly string[], query: string): boolean {
  const tokens = wordsOf(query);
  return tokens.every((t) => entryWords.some((w) => w.startsWith(t)));
}

export function filterBy<T>(items: readonly T[], wordsFor: (item: T) => readonly string[], query: string): T[] {
  return items.filter((i) => matchesQuery(wordsFor(i), query));
}

export interface ListOption {
  value: string;
  label: string;
  words: string[];
}

/** The host code pages as list options (value = the CCSID), in the order of the number, then the name: "037 United States", "273 Germany / Austria". */
export function codePageOptions(): ListOption[] {
  const named = CODE_PAGES.map((c) => {
    const name = c.label.replace(/^\d+\s+/, '');
    return {
      name,
      ccsid: c.ccsid,
      option: {
        value: String(c.ccsid),
        label: `${String(c.ccsid).padStart(3, '0')} ${name}`,
        words: [...wordsOf(c.label), ...c.words.flatMap(wordsOf)],
      },
    };
  });
  named.sort((a, b) => a.ccsid - b.ccsid || a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
  return named.map((n) => n.option);
}

/** IBM's keyboard types by country (value = the 3-letter type). The same type can stand on more than one row. */
export function keyboardOptions(): ListOption[] {
  return KEYBOARD_TYPES.map((k) => ({
    value: k.type,
    label: `${k.type}  ${k.language}  (code page ${String(k.ccsid).padStart(3, '0')})`,
    words: [...wordsOf(k.type), ...wordsOf(k.language), ...wordsOf(String(k.ccsid))],
  }));
}
