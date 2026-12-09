/**
 * Double-byte (DBCS) display, BETA step 1: what a host with a Japanese, Korean, Simplified or
 * Traditional Chinese language reads and shows. Nothing here has been tried against a real
 * system; every place that rests on a reading of the documentation instead of a trace is
 * marked UNCONFIRMED.
 *
 * Data on the wire is EBCDIC "mixed" text: single-byte characters, and double-byte characters
 * between SO (X'0E') and SI (X'0F'). The regeneration buffer keeps one byte per cell, as for a
 * single-byte host: SO and SI each take a cell (drawn blank; UNCONFIRMED, item 6c) and a
 * double-byte character takes two cells, so what the host sends back for a field is exactly
 * what the buffer holds. Only the view of the buffer (the snapshot) decodes it.
 */
import { isAttribute } from './attributes';
import { CodePage, UNPRINTABLE } from './codepage';
import { KEYBOARD_TYPES } from './nls';
import { WIDE_CONT } from '../shared/wide';

/** The tables of one mixed code page, as src/engine/dbcs/cpNNN.generated.ts export them. */
export interface DbcsTables {
  /** 256 characters, index = single byte; U+001A where the page assigns none. */
  sb: string;
  /** Lead byte -> 191 UTF-16 units for the trail bytes X'40'..X'FE'; U+FFFF = no character (or one beyond the BMP, see dbx). */
  db: Record<number, string>;
  /** lead * 256 + trail -> code point, for the characters beyond U+FFFF. */
  dbx: Record<number, number>;
  /** lead * 256 + trail of the pairs ICU maps to a base character plus a combining mark (JIS2004 in 1399): only the base character is shown. */
  baseOnly?: number[];
}

export { WIDE_CONT, isContinuation, wideGlyphAt } from '../shared/wide';

/** What a cell is, as the view of the buffer sees it. */
export const CELL_NARROW = 0;
export const CELL_WIDE = 1;
export const CELL_CONTINUATION = 2;
/** SO or SI: a cell of its own, drawn blank. */
export const CELL_SHIFT = 3;

export const SO = 0x0e;
export const SI = 0x0f;

export type DbcsLetter = 'J' | 'K' | 'S' | 'C';

/** A host code page the beta offers. */
export interface DbcsLanguage {
  ccsid: number;
  letter: DbcsLetter;
  /** What the list shows. */
  label: string;
  /** Keyboard type sent with the sign-on (IBM's national language keyboard table). */
  kbdType: string;
}

/**
 * The double-byte host code pages, by language. The keyboard type: JKB for Japanese Katakana
 * pages (930), JPB for the Latin extended ones (939, 1399), KOB, RCB, TAB.
 *
 * Checked against a host (IBM i 7.5, device descriptions read with DSPDEVD, 2026-11-30): the
 * reference client's sessions for 930, 939, 933 and a Traditional Chinese page were created as
 * 5555-C01 with KBDTYPE and CHRID equal to the rows used here (JKB 1172/290, JPB 1172/1027,
 * KOB 1173/833, TAB 1175/37) and with the device feature 2424J4 for every language.
 * Simplified Chinese (RCB) was not checked.
 */
export const DBCS_LANGUAGES: readonly DbcsLanguage[] = [
  { ccsid: 930, letter: 'J', label: '930 Japanese (Katakana-Kanji)', kbdType: 'JKB' },
  { ccsid: 939, letter: 'J', label: '939 Japanese (Latin-Kanji)', kbdType: 'JPB' },
  { ccsid: 1399, letter: 'J', label: '1399 Japanese (Latin-Kanji, euro, JIS2004)', kbdType: 'JPB' },
  { ccsid: 933, letter: 'K', label: '933 Korean', kbdType: 'KOB' },
  { ccsid: 1364, letter: 'K', label: '1364 Korean (euro)', kbdType: 'KOB' },
  { ccsid: 935, letter: 'S', label: '935 Simplified Chinese', kbdType: 'RCB' },
  { ccsid: 1388, letter: 'S', label: '1388 Simplified Chinese (GB18030 characters)', kbdType: 'RCB' },
  { ccsid: 937, letter: 'C', label: '937 Traditional Chinese', kbdType: 'TAB' },
  { ccsid: 1371, letter: 'C', label: '1371 Traditional Chinese (euro)', kbdType: 'TAB' },
];

export function dbcsLanguage(ccsid: number): DbcsLanguage | undefined {
  return DBCS_LANGUAGES.find((l) => l.ccsid === ccsid);
}

/**
 * The terminal type of the double-byte colour display (RFC 1205: IBM-5555-C01), for both screen
 * sizes: a session of 27 x 132 says in its Query reply that it shows both, and the host then
 * sends its wide screens. Checked against an IBM i 7.5 host (2026-12-08): IBM-5555-G02 is taken
 * but stays 24 x 80, and IBM-3477-FC with the double-byte variables is refused.
 */
export const DBCS_TERMINAL_TYPE = 'IBM-5555-C01';

/**
 * IBMIGCFEAT. RFC 4777 section 8 describes the value as 2424 + a language letter + 0. The devices
 * a host created for the reference client had 2424J4 for Japanese, Korean and Traditional Chinese
 * alike, so that is what is sent here. OPEN: the same host recorded 2424J0 for this terminal's
 * device whether 2424J0 or 2424J4 was sent, so it may not be taking the value from this variable
 * as it is sent here; the session works either way.
 */
export const DBCS_FEATURE = '2424J4';

/** The NEW-ENVIRON values a double-byte session sends. */
export interface DbcsEnvironment {
  /** IBMIGCFEAT: the same value for every language, see DBCS_FEATURE. */
  feature: string;
  kbdType: string;
  /** CODEPAGE and CHARSET of the keyboard type's row in IBM's table (the single-byte code page and character set id). */
  codePage: number;
  charset: string;
}

export function dbcsEnvironment(ccsid: number, keyboardOverride = ''): DbcsEnvironment | undefined {
  const lang = dbcsLanguage(ccsid);
  if (!lang) return undefined;
  const kbdType = keyboardOverride.trim().toUpperCase() || lang.kbdType;
  const row = KEYBOARD_TYPES.find((k) => k.type === kbdType);
  if (!row) return undefined;
  return { feature: DBCS_FEATURE, kbdType, codePage: row.ccsid, charset: row.charset };
}

/** The result of reading a buffer: one character (or marker) per cell, and what each cell is. */
export interface DbcsView {
  text: string;
  kinds: Uint8Array;
}

/**
 * Characters a Windows keyboard or input method produces for which IBM's tables hold the
 * neighbour: the wave dash, the double vertical line, the minus sign, cent, pound, not sign
 * and the long dash. Looked up when the character itself has no double-byte pair.
 */
const INPUT_VARIANTS: Record<string, string> = {
  '\uff5e': '\u301c',
  '\u301c': '\uff5e',
  '\u2225': '\u2016',
  '\u2016': '\u2225',
  '\uff0d': '\u2212',
  '\u2212': '\uff0d',
  '\uffe0': '\u00a2',
  '\u00a2': '\uffe0',
  '\uffe1': '\u00a3',
  '\u00a3': '\uffe1',
  '\uffe2': '\u00ac',
  '\u00ac': '\uffe2',
  '\u2015': '\u2014',
  '\u2014': '\u2015',
};

export class DbcsDecoder {
  readonly codePage: CodePage;
  private pairs: Map<string, number> | undefined;

  constructor(
    readonly ccsid: number,
    private readonly tables: DbcsTables,
  ) {
    this.codePage = CodePage.fromTable(ccsid, tables.sb);
  }

  /** The character of a double-byte pair, or undefined when the page has none (X'4040' is the double-byte space). */
  pair(lead: number, trail: number): string | undefined {
    const row = this.tables.db[lead];
    if (!row || trail < 0x40 || trail > 0xfe) return undefined;
    const c = row.charAt(trail - 0x40);
    if (c !== '￿') return c;
    const x = this.tables.dbx[lead * 256 + trail];
    return x === undefined ? undefined : String.fromCodePoint(x);
  }

  /**
   * The double-byte pair of a character as lead * 256 + trail, for typing; undefined when the
   * code page has none. Where several pairs show the same character the lowest one is taken.
   */
  encodePair(ch: string): number | undefined {
    if (!this.pairs) {
      const map = new Map<string, number>();
      const skip = new Set(this.tables.baseOnly ?? []);
      const leads = Object.keys(this.tables.db)
        .map(Number)
        .sort((a, b) => a - b);
      for (const lead of leads) {
        const row = this.tables.db[lead] as string;
        for (let t = 0; t < row.length; t++) {
          const c = row.charAt(t);
          const key = lead * 256 + 0x40 + t;
          if (c === '\uffff' || skip.has(key) || map.has(c)) continue;
          map.set(c, key);
        }
      }
      for (const key of Object.keys(this.tables.dbx).map(Number).sort((a, b) => a - b)) {
        const c = String.fromCodePoint(this.tables.dbx[key] as number);
        if (!skip.has(key) && !map.has(c)) map.set(c, key);
      }
      this.pairs = map;
    }
    const hit = this.pairs.get(ch);
    if (hit !== undefined) return hit;
    const other = INPUT_VARIANTS[ch];
    return other === undefined ? undefined : this.pairs.get(other);
  }

  /**
   * Reads the buffer. `graphic[i]` = 1 marks cells of a graphic field (FCW X'8220'): pairs
   * with no SO or SI. `hidden[i]` = 1 marks the cells of a non-display field: they come out as
   * blanks and are never read as double-byte data, so a hidden field cannot show through.
   * A new attribute byte ends double-byte mode (every field starts single-byte).
   */
  read(buffer: Uint8Array, cols: number, graphic: Uint8Array, hidden: Uint8Array): DbcsView {
    const size = buffer.length;
    const out: string[] = new Array<string>(size);
    const kinds = new Uint8Array(size);
    let double = false;
    let i = 0;
    while (i < size) {
      const b = buffer[i] as number;
      const lastOfRow = i % cols === cols - 1;
      if (hidden[i] === 1) {
        out[i] = ' ';
        double = false;
        i += 1;
      } else if (isAttribute(b)) {
        out[i] = ' ';
        double = false;
        i += 1;
      } else if (graphic[i] === 1 || double) {
        if (!(graphic[i] === 1) && (b === SI || b === SO)) {
          out[i] = ' ';
          kinds[i] = CELL_SHIFT;
          double = b === SO;
          i += 1;
        } else if (b < 0x40 && b !== 0x00) {
          // Something that cannot lead a pair (a stray control byte): a box, one cell.
          out[i] = UNPRINTABLE;
          i += 1;
        } else if (b === 0x00 && (graphic[i] !== 1 || (buffer[i + 1] ?? 1) !== 0x00)) {
          out[i] = '\u0000';
          i += 1;
        } else if (b === 0x00) {
          // Two nulls in a graphic field: an empty position of the field.
          out[i] = '\u0000';
          out[i + 1] = '\u0000';
          i += 2;
        } else {
          const trail = buffer[i + 1];
          const ok = !lastOfRow && trail !== undefined && trail >= 0x40 && !isAttribute(trail) && hidden[i + 1] !== 1 && !(graphic[i] !== 1 && (trail === SI || trail === SO));
          if (!ok || trail === undefined) {
            out[i] = UNPRINTABLE;
            i += 1;
          } else {
            const g = this.pair(b, trail) ?? UNPRINTABLE;
            kinds[i] = CELL_WIDE;
            kinds[i + 1] = CELL_CONTINUATION;
            if (g.length === 2) {
              // Beyond the BMP: the surrogate pair spans the two cells.
              out[i] = g.charAt(0);
              out[i + 1] = g.charAt(1);
            } else {
              out[i] = g;
              out[i + 1] = WIDE_CONT;
            }
            i += 2;
          }
        }
      } else if (b === SO) {
        out[i] = ' ';
        kinds[i] = CELL_SHIFT;
        double = true;
        i += 1;
      } else if (b === SI) {
        out[i] = ' ';
        kinds[i] = CELL_SHIFT;
        i += 1;
      } else if (b === 0) {
        out[i] = '\u0000';
        i += 1;
      } else {
        out[i] = this.codePage.decode(b);
        i += 1;
      }
    }
    return { text: out.join(''), kinds };
  }
}
