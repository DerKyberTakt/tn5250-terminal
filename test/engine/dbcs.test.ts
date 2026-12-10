import { describe, expect, it } from 'vitest';
import { DBCS_LANGUAGES, DBCS_TERMINAL_TYPE, dbcsEnvironment, type DbcsTables } from '../../src/engine/dbcs';
import { CELL_CONTINUATION, CELL_NARROW, CELL_SHIFT, CELL_WIDE } from '../../src/engine/dbcs';
import * as cp1388 from '../../src/engine/dbcs/cp1388.generated';
import * as cp1364 from '../../src/engine/dbcs/cp1364.generated';
import * as cp1371 from '../../src/engine/dbcs/cp1371.generated';
import * as cp939 from '../../src/engine/dbcs/cp939.generated';
import * as cp1399 from '../../src/engine/dbcs/cp1399.generated';
import * as cp930 from '../../src/engine/dbcs/cp930.generated';
import * as cp933 from '../../src/engine/dbcs/cp933.generated';
import * as cp935 from '../../src/engine/dbcs/cp935.generated';
import * as cp937 from '../../src/engine/dbcs/cp937.generated';
import { parseEnvironment } from '../../src/engine/telnet';
import { Session5250 } from '../../src/engine/session';
import { CodePage, UNPRINTABLE } from '../../src/engine/codepage';
import { cellsText, visibleRows, wholeWideCharacters } from '../../src/shared/screenText';
import { findMatches } from '../../src/shared/screenFind';
import { WIDE_CONT } from '../../src/shared/wide';
import { bytesToHex, hexToBytes } from '../helpers/fixture';
import { readUcmFixture } from '../helpers/ucm';

const TABLES: Record<number, DbcsTables> = { 930: cp930, 939: cp939, 933: cp933, 935: cp935, 937: cp937, 1364: cp1364, 1371: cp1371, 1388: cp1388, 1399: cp1399 };

/** The bytes the page has for a character, read from the .ucm file (not from the generated tables). */
function bytesOf(ccsid: number, ch: string): number[] {
  const code = ch.codePointAt(0) as number;
  const hit = readUcmFixture(ccsid).find((e) => e.code === code && e.flag === 0);
  if (!hit) throw new Error(`U+${code.toString(16)} is not in ${ccsid}`);
  return hit.bytes;
}

/** Mixed text: single-byte characters as they are, runs of double-byte ones between SO and SI. */
function mixed(ccsid: number, text: string): number[] {
  const out: number[] = [];
  let inDouble = false;
  for (const ch of text) {
    const b = bytesOf(ccsid, ch);
    if (b.length === 2 && !inDouble) {
      out.push(0x0e);
      inDouble = true;
    } else if (b.length === 1 && inDouble) {
      out.push(0x0f);
      inDouble = false;
    }
    out.push(...b);
  }
  if (inDouble) out.push(0x0f);
  return out;
}

/** Graphic field data: pairs, no SO or SI. */
const graphic = (ccsid: number, text: string): number[] => Array.from(text).flatMap((ch) => bytesOf(ccsid, ch));

const SBA = (row: number, col: number): number[] => [0x11, row, col];
/** Start Field: FFW X'4000' (input), the FCWs, attribute X'20', length. */
const SF = (len: number, ...fcws: number[]): number[] => [0x1d, 0x40, 0x00, ...fcws.flatMap((w) => [w >> 8, w & 0xff]), 0x20, len >> 8, len & 0xff];
/** A Write To Display with the orders, then a Read MDT Fields so that the keyboard unlocks. */
const wtd = (...orders: number[][]): Uint8Array => Uint8Array.from([0x04, 0x11, 0x00, 0x00, ...orders.flat(), 0x04, 0x52, 0x00, 0x00]);

function session(ccsid: number): { s: Session5250; sent: Array<{ bytes: Uint8Array; forTrace?: Uint8Array }> } {
  const sent: Array<{ bytes: Uint8Array; forTrace?: Uint8Array }> = [];
  const s = new Session5250({ codePage: ccsid, dbcs: TABLES[ccsid] }, { send: (bytes, forTrace) => sent.push({ bytes, forTrace }) });
  return { s, sent };
}

const IAC = 255;
const SB = 250;
const SE = 240;

/** Runs the telnet negotiation the host starts and returns what the terminal said. */
function negotiate(s: Session5250, sent: Array<{ bytes: Uint8Array }>): { type: string; env: Map<string, string> } {
  s.feed(Uint8Array.from([IAC, 253, 24, IAC, 253, 39, IAC, SB, 24, 1, IAC, SE, IAC, SB, 39, 1, IAC, SE]));
  const all = Array.from(sent.flatMap((x) => Array.from(x.bytes)));
  const find = (opt: number): number[] => {
    for (let i = 0; i < all.length - 3; i++) {
      if (all[i] === IAC && all[i + 1] === SB && all[i + 2] === opt) {
        let j = i + 3;
        while (!(all[j] === IAC && all[j + 1] === SE)) j++;
        return all.slice(i + 3, j);
      }
    }
    return [];
  };
  const tt = find(24);
  const ne = find(39);
  return { type: String.fromCharCode(...tt.slice(1)), env: parseEnvironment(ne.slice(1)) };
}

describe('double-byte beta: negotiation', () => {
  const EXPECT: Array<[number, string, string, string, string]> = [
    // CCSID, IBMIGCFEAT, KBDTYPE, CODEPAGE, CHARSET (the row of IBM's keyboard table)
    [930, '2424J4', 'JKB', '290', '1172'],
    [939, '2424J4', 'JPB', '1027', '1172'],
    [1399, '2424J4', 'JPB', '1027', '1172'],
    [933, '2424J4', 'KOB', '833', '1173'],
    [1364, '2424J4', 'KOB', '833', '1173'],
    [935, '2424J4', 'RCB', '836', '1174'],
    [1388, '2424J4', 'RCB', '836', '1174'],
    [937, '2424J4', 'TAB', '37', '1175'],
    [1371, '2424J4', 'TAB', '37', '1175'],
  ];

  for (const [ccsid, feature, kbd, codePage, charset] of EXPECT) {
    it(`${ccsid}: IBM-5555-C01, IBMIGCFEAT ${feature}, KBDTYPE ${kbd}, CODEPAGE ${codePage}, CHARSET ${charset}`, () => {
      const env = dbcsEnvironment(ccsid);
      expect(env).toEqual({ feature, kbdType: kbd, codePage: Number(codePage), charset });
      const tables = TABLES[ccsid] as DbcsTables;
      const sent: Array<{ bytes: Uint8Array }> = [];
      const s = new Session5250({ codePage: ccsid, dbcs: tables, screenSize: '27x132', deviceName: 'DBCS1' }, { send: (b) => sent.push({ bytes: b }) });
      const said = negotiate(s, sent);
      // Both screen sizes use the double-byte terminal type; the Query reply carries the size.
      expect(said.type).toBe(DBCS_TERMINAL_TYPE);
      expect(said.type).toBe('IBM-5555-C01');
      expect(said.env.get('IBMIGCFEAT')).toBe(feature);
      expect(said.env.get('KBDTYPE')).toBe(kbd);
      expect(said.env.get('CODEPAGE')).toBe(codePage);
      expect(said.env.get('CHARSET')).toBe(charset);
      expect(said.env.get('DEVNAME')).toBe('DBCS1');
      expect(s.negotiation()).toContain('TERMINAL-TYPE IBM-5555-C01');
      expect(s.negotiation()).toContain(`NEW-ENVIRON IBMIGCFEAT=${feature}`);
    });
  }

  it('lists nine host code pages in four languages', () => {
    expect(DBCS_LANGUAGES.map((l) => l.ccsid)).toEqual([930, 939, 1399, 933, 1364, 935, 1388, 937, 1371]);
    expect(new Set(DBCS_LANGUAGES.map((l) => l.letter))).toEqual(new Set(['J', 'K', 'S', 'C']));
  });

  it('a keyboard type the user set overrides the language default', () => {
    expect(dbcsEnvironment(930, 'jpb')?.kbdType).toBe('JPB');
    expect(dbcsEnvironment(930, 'jpb')?.codePage).toBe(1027);
    expect(dbcsEnvironment(930, 'XXX')).toBeUndefined();
  });

  it('with the beta off nothing changes: the single-byte terminal type and no IBMIGCFEAT', () => {
    const sent: Array<{ bytes: Uint8Array }> = [];
    const s = new Session5250({ codePage: 37 }, { send: (b) => sent.push({ bytes: b }) });
    const said = negotiate(s, sent);
    expect(said.type).toBe('IBM-3179-2');
    expect([...said.env.keys()]).toEqual(['KBDTYPE', 'CODEPAGE', 'CHARSET']);
    expect(s.dbcs).toBeUndefined();
    // tables given but a code page that is not double-byte: ignored
    const s2 = new Session5250({ codePage: 37, dbcs: cp930 }, { send: () => undefined });
    expect(s2.dbcs).toBeUndefined();
    expect(s2.terminalType).toBe('IBM-3179-2');
  });
});

describe('double-byte beta: Query reply (RFC 1205 section 5)', () => {
  it('device type 5555 model C01 and byte 52 = B010 (double-byte text and the graphic data type)', () => {
    const { s } = session(930);
    const reply = s.processor.process(hexToBytes('04f30005d97000'))[0]?.data as Uint8Array;
    expect(reply.length).toBe(67);
    expect(bytesToHex(reply.subarray(0, 7))).toBe('0000880040d970');
    const e = (t: string): number[] => Array.from(t, (c) => s.codePage.encode(c));
    expect(Array.from(reply.subarray(30, 34))).toEqual(e('5555'));
    expect(Array.from(reply.subarray(34, 37))).toEqual(e('C01'));
    expect(reply[52]).toBe(0x40);
    expect((reply[52] as number) >> 5).toBe(2);
  });

  it('without the beta byte 52 stays zero', () => {
    const s = new Session5250({ codePage: 37 }, { send: () => undefined });
    const reply = s.processor.process(hexToBytes('04f30005d97000'))[0]?.data as Uint8Array;
    expect(reply[52]).toBe(0);
    expect(Array.from(reply.subarray(30, 34))).toEqual(Array.from('3179', (c) => s.codePage.encode(c)));
  });
});

describe('double-byte beta: mixed data on the screen', () => {
  it('Japanese (930): SO takes a blank cell, each character two cells, SI a blank cell', () => {
    const { s } = session(930);
    const data = [...mixed(930, 'ABC日本語'), 0xc4]; // ABC SO 日本語 SI D
    s.processor.process(wtd(SBA(3, 2), data));
    const snap = s.snapshot();
    const row = snap.text.slice(2 * 80, 3 * 80);
    expect(row.slice(1, 13)).toBe(`ABC 日${WIDE_CONT}本${WIDE_CONT}語${WIDE_CONT} D`);
    const kinds = Array.from({ length: 12 }, (_, i) => s.screen.cellKind(2 * 80 + 1 + i));
    expect(kinds).toEqual([0, 0, 0, CELL_SHIFT, CELL_WIDE, CELL_CONTINUATION, CELL_WIDE, CELL_CONTINUATION, CELL_WIDE, CELL_CONTINUATION, CELL_SHIFT, 0]);
    expect(snap.text.length).toBe(24 * 80);
    // The buffer keeps the bytes as the host sent them (what a read returns).
    expect(s.screen.buffer[2 * 80 + 4]).toBe(0x0e);
  });

  it('the snapshot names the cells of the shift characters; a copy that leaves them out is the text as it is typed', () => {
    const { s } = session(930);
    s.processor.process(wtd(SBA(3, 2), [0xc1, ...mixed(930, '日'), 0xc2, ...mixed(930, '本'), 0xc3]));
    const snap = s.snapshot();
    const at = 2 * 80 + 1;
    expect(snap.shifts).toEqual([at + 1, at + 4, at + 6, at + 9]);
    const rect = { row1: 2, col1: 1, row2: 2, col2: 11 };
    expect(cellsText(snap, rect, () => false)).toBe('A 日 B 本 C');
    expect(cellsText(snap, rect, () => false, true, new Set(snap.shifts))).toBe('A日B本C');
    // A single-byte session has no such cells.
    expect(new Session5250({ codePage: 37 }, { send: () => undefined }).snapshot().shifts).toBeUndefined();
  });

  it('the snapshot says what each field takes, for the input method', () => {
    const { s } = session(930);
    // J, G, E, O, a Katakana field (FFW shift 100), a plain field and an unknown double-byte word.
    const katakana = [0x1d, 0x44, 0x00, 0x20, 0x00, 0x06];
    s.processor.process(
      wtd(SBA(2, 1), SF(6, 0x8200), SBA(3, 1), SF(6, 0x8220), SBA(4, 1), SF(6, 0x8240), SBA(5, 1), SF(6, 0x8280), SBA(6, 1), katakana, SBA(7, 1), SF(6), SBA(8, 1), SF(6, 0x82c0)),
    );
    expect(s.snapshot().fields.map((f) => f.takes)).toEqual(['dbcs', 'dbcs', 'mixed', 'mixed', 'kana', undefined, 'mixed']);
    // A plain field carries no such word at all: the snapshot of a single-byte screen is as before.
    expect('takes' in (s.snapshot().fields[5] as object)).toBe(false);
  });

  it('Korean (933): two characters between SO and SI', () => {
    const { s } = session(933);
    s.processor.process(wtd(SBA(1, 1), mixed(933, '한글')));
    const row = s.snapshot().text.slice(0, 80);
    expect(row.slice(0, 6)).toBe(` 한${WIDE_CONT}글${WIDE_CONT} `);
  });

  it('Simplified Chinese (935) and Traditional Chinese (937)', () => {
    const a = session(935);
    a.s.processor.process(wtd(SBA(1, 1), mixed(935, '中文')));
    expect(a.s.snapshot().text.slice(0, 6)).toBe(` 中${WIDE_CONT}文${WIDE_CONT} `);
    const b = session(937);
    b.s.processor.process(wtd(SBA(1, 1), mixed(937, '中文')));
    expect(b.s.snapshot().text.slice(0, 6)).toBe(` 中${WIDE_CONT}文${WIDE_CONT} `);
  });

  it('the double-byte space X\'4040\' is the ideographic space', () => {
    const { s } = session(930);
    s.processor.process(wtd(SBA(1, 1), [0x0e, 0x40, 0x40, 0x0f]));
    expect(s.snapshot().text.slice(0, 4)).toBe(` \u3000${WIDE_CONT} `);
  });

  it('a graphic field (FCW X\'8220\') holds pairs with no SO or SI', () => {
    const { s } = session(930);
    const g = graphic(930, '日本語');
    s.processor.process(wtd(SBA(5, 1), SF(8, 0x8220), g, [0x40, 0x40]));
    const snap = s.snapshot();
    const start = 4 * 80 + 1;
    expect(snap.text.slice(start, start + 8)).toBe(`日${WIDE_CONT}本${WIDE_CONT}語${WIDE_CONT}\u3000${WIDE_CONT}`);
    expect(s.screen.fields[0]?.dbcsKind).toBe('graphic');
    // the cells, in order: wide, continuation, ...
    expect(Array.from({ length: 8 }, (_, i) => s.screen.cellKind(start + i))).toEqual([1, 2, 1, 2, 1, 2, 1, 2]);
  });

  it('a character beyond the BMP (1388) spans its two cells as a surrogate pair', () => {
    const entry = readUcmFixture(1388).find((e) => e.flag === 0 && e.bytes.length === 2 && e.code > 0xffff);
    expect(entry).toBeDefined();
    const { s } = session(1388);
    s.processor.process(wtd(SBA(1, 1), [0x0e, ...(entry?.bytes ?? []), 0x0f]));
    const text = s.snapshot().text;
    expect(text.slice(1, 3)).toBe(String.fromCodePoint(entry?.code ?? 0));
    expect(s.screen.cellKind(1)).toBe(CELL_WIDE);
    expect(s.screen.cellKind(2)).toBe(CELL_CONTINUATION);
  });

  it('a lone SO with no SI ends at the next attribute; strays show as a box', () => {
    const { s } = session(930);
    s.processor.process(wtd(SBA(1, 1), [0x0e, ...bytesOf(930, '日')], SBA(2, 1), [0x20, 0xc1], SBA(3, 1), [0x0f, 0xc2]));
    const t = s.snapshot().text;
    expect(t.slice(1, 3)).toBe(`日${WIDE_CONT}`);
    expect(t.charAt(81)).toBe('A');
    expect(t.charAt(160)).toBe(' ');
    expect(t.charAt(161)).toBe('B');
    // a byte that cannot lead a pair inside SO ... SI
    s.processor.process(wtd(SBA(4, 1), [0x0e, 0x1a, 0x0f]));
    expect(s.snapshot().text.charAt(3 * 80 + 1)).toBe(UNPRINTABLE);
  });

  it('the same bytes without the beta show SO and SI as boxes and no wide cells', () => {
    const s = new Session5250({ codePage: 37 }, { send: () => undefined });
    s.processor.process(wtd(SBA(1, 1), [0xc1, 0x0e, 0x44, 0x44, 0x0f]));
    const t = s.snapshot().text;
    expect(t.includes(WIDE_CONT)).toBe(false);
    expect(t.charAt(1)).toBe(UNPRINTABLE);
    expect(s.screen.cellKind(1)).toBe(CELL_NARROW);
  });
});

describe('double-byte beta: field control words', () => {
  const KINDS: Array<[number, string | undefined]> = [
    [0x8200, 'only'],
    [0x8220, 'graphic'],
    [0x8240, 'either'],
    [0x8280, 'open'],
    [0x8281, 'other'],
    [0x82c0, 'other'],
  ];
  for (const [fcw, kind] of KINDS) {
    it(`X'${fcw.toString(16)}' is recognised and kept on the field (${kind})`, () => {
      const { s } = session(930);
      s.processor.process(wtd(SBA(2, 1), SF(6, fcw)));
      const f = s.screen.fields[0];
      expect(f?.fcws).toContain(fcw);
      expect(f?.dbcsKind).toBe(kind);
    });
  }

  it('a field with no X\'82nn\' word has no double-byte kind', () => {
    const { s } = session(930);
    s.processor.process(wtd(SBA(2, 1), SF(6, 0x8601)));
    expect(s.screen.fields[0]?.dbcsKind).toBeUndefined();
  });
});

describe('double-byte typing', () => {
  const PASTE = { fieldWrap: true, stopAtProtected: true, moveCursorToEnd: true, tabMode: 'spaces' as const, tabSpaces: 1, tabColumns: 4 };
  const type = (ccsid: number, ...orders: number[][]): ReturnType<typeof session> => {
    const x = session(ccsid);
    x.s.processor.process(wtd(...orders));
    return x;
  };
  const field = (s: Session5250, n = 0): number[] => {
    const f = s.screen.fields[n];
    return f ? Array.from(s.screen.buffer.slice(f.start, f.end)) : [];
  };
  const start = (s: Session5250, n = 0): number => s.screen.fields[n]?.start ?? 0;
  /** A DBCS-only field as the host writes it: SO in the first position, SI in the last. */
  const bracketed = (len: number): number[] => [0x0e, ...new Array<number>(len - 2).fill(0), 0x0f];
  const pad = (bytes: number[], len: number): number[] => [...bytes, ...new Array<number>(len - bytes.length).fill(0)];

  it('single-byte typing into an ordinary field works as before', () => {
    const { s } = type(930, SBA(2, 1), SF(8), SBA(2, 1));
    s.screen.cursor = start(s);
    s.type('ABC');
    expect(s.state.inputInhibited).toBe('none');
    expect(s.snapshot().text.slice(81, 84)).toBe('ABC');
  });

  it('single-byte typing into an open field that holds no double-byte text is ordinary typing (a command line)', () => {
    const { s } = type(930, SBA(2, 1), SF(12, 0x8280));
    s.screen.cursor = start(s);
    s.type('WRKACTJOB');
    s.screen.cursor = start(s) + 3;
    s.type('X');
    expect(field(s)).toEqual(pad([0xe6, 0xd9, 0xd2, 0xe7, 0xc3, 0xe3, 0xd1, 0xd6, 0xc2], 12));
  });

  it('open field: double-byte characters are wrapped in SO and SI as they are typed, single-byte text goes on after them', () => {
    for (const ccsid of [930, 939, 933, 935, 937]) {
      const word = ccsid === 933 ? '한국' : ccsid === 935 ? '中国' : ccsid === 937 ? '中國' : '日本';
      const { s } = type(ccsid, SBA(2, 1), SF(12, 0x8280));
      s.screen.cursor = start(s);
      s.type(`${word}A`);
      expect(s.state.inputInhibited).toBe('none');
      expect(field(s)).toEqual(pad([...mixed(ccsid, word), 0xc1], 12));
      expect(s.screen.fields[0]?.mdt).toBe(true);
      // What the screen shows: the characters, each two cells wide.
      expect(cellsText(s.snapshot(), { row1: 1, col1: 0, row2: 1, col2: 79 }, () => false).trim()).toBe(`${word} A`);
    }
  });

  it('open field: A, then a double-byte word, then B', () => {
    const { s } = type(930, SBA(2, 1), SF(12, 0x8280));
    s.screen.cursor = start(s);
    s.type('A日本B');
    expect(field(s)).toEqual(pad([0xc1, ...mixed(930, '日本'), 0xc2], 12));
  });

  it('open field: typing on a double-byte character replaces it; a single-byte character there splits the run', () => {
    const { s } = type(930, SBA(2, 1), SF(14, 0x8280), SBA(2, 2), [0xc1, ...mixed(930, '日本語')]);
    const at = start(s);
    s.screen.cursor = at + 4; // A SO 日 [本] 語 SI
    expect(s.screen.cellKind(s.screen.cursor)).toBe(CELL_WIDE);
    s.type('X');
    expect(s.state.inputInhibited).toBe('none');
    expect(field(s)).toEqual(pad([0xc1, ...mixed(930, '日'), 0xe7, ...mixed(930, '語')], 14));
  });

  it('open field: insert mode puts a character in front; with no room left it is refused (0012)', () => {
    const { s } = type(930, SBA(2, 1), SF(8, 0x8280), SBA(2, 2), [0xc1, ...mixed(930, '日')]);
    s.screen.cursor = start(s);
    s.press('insert');
    s.type('Z');
    expect(field(s)).toEqual(pad([0xe9, 0xc1, ...mixed(930, '日')], 8));
    s.type('本');
    // Z 本 A 日 would need ten positions.
    expect(s.state.inputInhibited).toBe('error');
    expect(s.state.errorMessage).toContain('0012');
    expect(field(s)).toEqual(pad([0xe9, 0xc1, ...mixed(930, '日')], 8));
  });

  it('open field: Backspace and Delete take whole characters and the shift bytes of a run that empties', () => {
    const { s } = type(930, SBA(2, 1), SF(12, 0x8280));
    s.screen.cursor = start(s);
    s.type('A日本');
    s.press('backspace');
    expect(field(s)).toEqual(pad([0xc1, ...mixed(930, '日')], 12));
    s.press('backspace');
    expect(field(s)).toEqual(pad([0xc1], 12));
    expect(s.screen.cursor).toBe(start(s) + 1);
    s.type('日');
    s.screen.cursor = start(s) + 2;
    s.press('delete');
    expect(field(s)).toEqual(pad([0xc1], 12));
  });

  it('open field: Field Exit and Erase EOF inside a run close it', () => {
    const { s } = type(930, SBA(2, 1), SF(12, 0x8280), SBA(3, 1), SF(4));
    s.screen.cursor = start(s);
    s.type('日本語');
    s.screen.cursor = start(s) + 3; // on the second character
    s.press('eraseEof');
    expect(field(s)).toEqual(pad(mixed(930, '日'), 12));
    s.screen.cursor = start(s) + 1;
    s.press('fieldExit');
    expect(field(s)).toEqual(pad([], 12));
    expect(s.screen.cursor).toBe(start(s, 1));
  });

  it('DBCS-only field (J): the host has put SO first and SI last; characters go between them and the field comes back whole', () => {
    const { s, sent } = type(930, SBA(2, 1), SF(8, 0x8200), bracketed(8), SBA(3, 1), SF(4));
    s.press('home');
    expect(s.screen.cursor).toBe(start(s) + 1);
    s.type('日本');
    expect(field(s)).toEqual([0x0e, ...graphic(930, '日本'), 0, 0, 0x0f]);
    expect(s.screen.cursor).toBe(start(s) + 5);
    s.type('語');
    // Full: the cursor is in the next field.
    expect(field(s)).toEqual([0x0e, ...graphic(930, '日本語'), 0x0f]);
    expect(s.screen.cursor).toBe(start(s, 1));
    s.press('enter');
    const record = bytesToHex(sent[sent.length - 1]?.bytes ?? new Uint8Array());
    expect(record).toContain(bytesToHex(Uint8Array.from([0x0e, ...graphic(930, '日本語'), 0x0f])));
  });

  it('DBCS-only field: a single-byte character is refused (0060), the space bar gives the double-byte blank', () => {
    const { s } = type(930, SBA(2, 1), SF(8, 0x8200), bracketed(8));
    s.press('home');
    s.type('A');
    expect(s.state.inputInhibited).toBe('error');
    expect(s.state.errorMessage).toContain('0060');
    s.press('reset');
    s.type('日 ');
    expect(field(s)).toEqual([0x0e, ...graphic(930, '日'), 0x40, 0x40, 0, 0, 0x0f]);
  });

  it('DBCS-only field: Erase Input, Erase Field and Field Exit leave the SO and SI in place', () => {
    const { s } = type(930, SBA(2, 1), SF(8, 0x8200), bracketed(8), SBA(3, 1), SF(4));
    s.press('home');
    s.type('日本');
    s.press('eraseInput');
    expect(field(s)).toEqual(bracketed(8));
    expect(s.screen.cursor).toBe(start(s) + 1);
    s.type('日本');
    s.press('home');
    s.press('fieldExit');
    expect(field(s)).toEqual(bracketed(8));
    s.press('home');
    s.type('日');
    s.press('eraseField');
    expect(field(s)).toEqual(bracketed(8));
  });

  it('graphic field (G): pairs from the first position, no SO or SI', () => {
    const { s } = type(930, SBA(2, 1), SF(6, 0x8220), SBA(3, 1), SF(4));
    s.screen.cursor = start(s);
    s.type('日本');
    expect(field(s)).toEqual([...graphic(930, '日本'), 0, 0]);
    s.type('A');
    expect(s.state.errorMessage).toContain('0060');
    s.press('reset');
    s.type('語');
    expect(field(s)).toEqual(graphic(930, '日本語'));
    expect(s.screen.cursor).toBe(start(s, 1));
    expect(cellsText(s.snapshot(), { row1: 1, col1: 0, row2: 1, col2: 79 }, () => false).trim()).toBe('日本語');
  });

  it('a DBCS-only field the host sent without SO and SI (the graphic field of a display that does not announce the type) takes pairs', () => {
    const { s } = type(930, SBA(2, 1), SF(6, 0x8200));
    s.screen.cursor = start(s);
    s.type('日本');
    expect(field(s)).toEqual([...graphic(930, '日本'), 0, 0]);
    expect(cellsText(s.snapshot(), { row1: 1, col1: 0, row2: 1, col2: 79 }, () => false).trim()).toBe('日本');
  });

  it('either field (E): the first double-byte character makes it a double-byte field, SO first and SI last', () => {
    const { s } = type(930, SBA(2, 1), SF(8, 0x8240));
    s.screen.cursor = start(s);
    s.type('日本');
    expect(field(s)).toEqual([0x0e, ...graphic(930, '日本'), 0, 0, 0x0f]);
    s.type('A');
    expect(s.state.errorMessage).toContain('0060');
    s.press('reset');
    // Emptied, it is undecided again and takes single-byte text.
    s.press('eraseField');
    expect(field(s)).toEqual(pad([], 8));
    expect(s.screen.cursor).toBe(start(s));
    s.type('AB');
    expect(field(s)).toEqual(pad([0xc1, 0xc2], 8));
    s.type('日');
    expect(s.state.errorMessage).toContain('0061');
  });

  it('an ordinary field refuses a double-byte character (0061) and never writes a question mark', () => {
    const { s } = type(930, SBA(2, 1), SF(8), SBA(2, 2), [0xc1, 0xc2]);
    s.screen.cursor = start(s);
    s.type('日');
    expect(s.state.inputInhibited).toBe('error');
    expect(s.state.errorMessage).toContain('0061');
    expect(field(s)).toEqual(pad([0xc1, 0xc2], 8));
    expect(s.screen.fields[0]?.mdt).toBe(false);
  });

  it('pasting mixed text into an open field types it; into an ordinary field it stops at the first double-byte character with the reason on show', () => {
    const open = type(930, SBA(2, 1), SF(14, 0x8280)).s;
    open.screen.cursor = start(open);
    open.paste('AB日本C', PASTE);
    expect(field(open)).toEqual(pad([0xc1, 0xc2, ...mixed(930, '日本'), 0xc3], 14));
    expect(open.state.inputInhibited).toBe('none');
    const plain = type(930, SBA(2, 1), SF(8)).s;
    plain.screen.cursor = start(plain);
    plain.paste('XY日', PASTE);
    expect(field(plain)).toEqual(pad([0xe7, 0xe8], 8));
    expect(plain.state.errorMessage).toContain('0061');
  });

  it('a character the code page has in neither part is refused; half-width katakana are single-byte on 930', () => {
    const { s } = type(930, SBA(2, 1), SF(12, 0x8280));
    s.screen.cursor = start(s);
    s.type('\u{1F600}');
    expect(s.state.errorMessage).toContain('not in the host code page');
    s.press('reset');
    s.type('ｱｲｳ');
    expect(field(s)).toEqual(pad([0x81, 0x82, 0x83], 12));
  });

  it('the wave dash and the minus sign as Windows input methods give them find their double-byte pair', () => {
    const { s } = type(930, SBA(2, 1), SF(12, 0x8280));
    s.screen.cursor = start(s);
    s.type('～－');
    expect(s.state.inputInhibited).toBe('none');
    const f = field(s);
    expect(f[0]).toBe(0x0e);
    expect(f[5]).toBe(0x0f);
  });

  it('every double-byte character of 930 that the tables read is typed back as the same pair', () => {
    const dec = session(930).s.dbcs;
    let n = 0;
    for (const e of readUcmFixture(930)) {
      if (e.flag !== 0 || e.bytes.length !== 2) continue;
      const ch = String.fromCodePoint(e.code);
      const shown = dec?.pair(e.bytes[0] as number, e.bytes[1] as number);
      if (shown !== ch) continue; // shown as its base character only
      const pair = dec?.encodePair(ch);
      expect(pair, `U+${e.code.toString(16)}`).toBeDefined();
      expect(dec?.pair((pair as number) >> 8, (pair as number) & 0xff)).toBe(ch);
      n++;
    }
    expect(n).toBeGreaterThan(7000);
  });

  it('a question mark itself, and a paste on a single-byte host, are as before', () => {
    const { s } = type(930, SBA(2, 1), SF(12, 0x8280), SBA(2, 2));
    const at = start(s);
    s.screen.cursor = at;
    s.type('?');
    expect(s.state.inputInhibited).toBe('none');
    expect(s.screen.buffer[at]).toBe(0x6f);
    // No double-byte display: a character the page lacks is still the substitute, and the paste goes on.
    const sent: Uint8Array[] = [];
    const plain = new Session5250({ codePage: 37 }, { send: (bytes) => sent.push(bytes) });
    plain.processor.process(wtd(SBA(2, 1), SF(12), SBA(2, 2)));
    const p = plain.screen.fields[0]?.start ?? 0;
    plain.screen.cursor = p;
    plain.paste('A日B', PASTE);
    expect(Array.from(plain.screen.buffer.slice(p, p + 3))).toEqual([0xc1, 0x6f, 0xc2]);
    expect(plain.state.inputInhibited).toBe('none');
  });
});

describe('double-byte beta: cursor, selection, copy, find', () => {
  function jp(): Session5250 {
    const { s } = session(930);
    // ABC SO 日本語 SI DEF in an open field at row 3, col 2.
    s.processor.process(wtd(SBA(3, 1), SF(20, 0x8280), SBA(3, 2), [0xc1, 0xc2, 0xc3, ...mixed(930, '日本語'), 0xc4, 0xc5, 0xc6]));
    return s;
  }

  it('the cursor never rests on the second cell of a wide character', () => {
    const s = jp();
    const row = 2 * 80;
    const first = row + 5; // A B C SO then 日 (columns 1..4 hold A B C SO)
    expect(s.screen.cellKind(first)).toBe(CELL_WIDE);
    s.screen.cursor = first;
    s.press('right');
    expect(s.screen.cursor).toBe(first + 2);
    s.press('left');
    expect(s.screen.cursor).toBe(first);
    s.press('left');
    expect(s.screen.cursor).toBe(first - 1);
    // a click on the second cell lands on the first
    s.setCursor(2, 6);
    expect(s.screen.cursor).toBe(first);
    expect(s.snapshot().cursor).toEqual({ row: 2, col: 5 });
  });

  it('a selection never splits a wide character, and copy gives each character once', () => {
    const s = jp();
    const snap = s.snapshot();
    // From the second cell of 日 (column 6) to the first cell of 語 (column 9): widened on both sides.
    const r = wholeWideCharacters(snap, { row1: 2, col1: 6, row2: 2, col2: 9 });
    expect(r.col1).toBe(5);
    expect(r.col2).toBe(10);
    expect(cellsText(snap, r, () => false)).toBe('日本語');
    // the whole row: SO and SI are blanks, a wide character appears once
    const all = cellsText(snap, { row1: 2, col1: 0, row2: 2, col2: 79 }, () => false);
    expect(all.trim()).toBe('ABC 日本語 DEF');
    expect(all.includes(WIDE_CONT)).toBe(false);
    // a selection that already is whole is left alone
    expect(wholeWideCharacters(snap, { row1: 2, col1: 1, row2: 2, col2: 4 })).toEqual({ row1: 2, col1: 1, row2: 2, col2: 4 });
  });

  it('round trip of mixed text through copy: the copied text, encoded again, is the field data', () => {
    const s = jp();
    const copied = cellsText(s.snapshot(), { row1: 2, col1: 1, row2: 2, col2: 14 }, () => false, true);
    const noBlanks = copied.replace(/ /g, '');
    expect(noBlanks).toBe('ABC日本語DEF');
    const start = s.screen.fields[0]?.start ?? 0;
    const data = Array.from(s.screen.buffer.subarray(start, start + 14));
    expect(mixed(930, noBlanks)).toEqual(data);
  });

  it('find matches whole characters and covers both cells', () => {
    const s = jp();
    const rows = visibleRows(s.snapshot());
    expect(findMatches(rows, '本語')).toEqual([{ row: 2, col: 7, length: 4 }]);
    expect(findMatches(rows, 'abc')).toEqual([{ row: 2, col: 1, length: 3 }]);
    expect(findMatches(rows, '日語')).toEqual([]);
    expect(findMatches(rows, 'DEF')[0]?.col).toBe(12);
  });

  it('find and copy are unchanged on a screen with no double-byte characters', () => {
    const s = new Session5250({ codePage: 37 }, { send: () => undefined });
    s.processor.process(wtd(SBA(1, 1), Array.from('Hello', (c) => CodePage.get(37).encode(c))));
    const rows = visibleRows(s.snapshot());
    expect(findMatches(rows, 'ell')).toEqual([{ row: 0, col: 1, length: 3 }]);
    expect(cellsText(s.snapshot(), { row1: 0, col1: 0, row2: 0, col2: 4 }, () => false)).toBe('Hello');
  });
});

describe('double-byte beta: hidden fields and the trace', () => {
  it('a non-display field never shows its bytes, double-byte or not, and the trace copy is blanked', () => {
    const { s, sent } = session(930);
    // A non-display field (attribute X'27') of 8 cells at row 2 col 1; the host puts SO pair SI in it.
    const sf = [0x1d, 0x40, 0x00, 0x27, 0x00, 0x08];
    s.processor.process(wtd(SBA(2, 1), sf, SBA(2, 4), [0x0e, ...bytesOf(930, '日'), 0x0f]));
    const field = s.screen.fields[0];
    expect(field).toBeDefined();
    const start = field?.start ?? 0;
    expect(s.snapshot().text.slice(start, start + 8)).toBe(' '.repeat(8));
    // The operator types a password character into the first cell and presses Enter.
    s.screen.cursor = start;
    s.type('Q');
    s.press('enter');
    const frame = sent[sent.length - 1];
    expect(frame?.forTrace).toBeDefined();
    const wire = bytesToHex(frame?.bytes ?? []);
    const traced = bytesToHex(frame?.forTrace ?? []);
    const q = bytesToHex([s.codePage.encode('Q')]);
    expect(wire).toContain(q);
    expect(wire).toContain('0e' + bytesToHex(bytesOf(930, '日')) + '0f');
    expect(traced).not.toContain(q);
    expect(traced).not.toContain('0e' + bytesToHex(bytesOf(930, '日')));
    expect(traced).toContain('4040');
  });
});

describe('double-byte beta: tables', () => {
  const PAGES = [930, 939, 1399, 933, 1364, 935, 1388, 937, 1371];

  it('every generated mapping agrees with the .ucm file, read by an independent parser', () => {
    for (const ccsid of PAGES) {
      const t = TABLES[ccsid] as DbcsTables;
      const entries = readUcmFixture(ccsid);
      let singles = 0;
      let doubles = 0;
      const doubleKeys = new Set<number>();
      const sequenceKeys = new Set<number>();
      const round1 = new Set(entries.filter((x) => x.flag === 0 && x.bytes.length === 1).map((x) => x.bytes[0] as number));
      const round2 = new Set(entries.filter((x) => x.flag === 0 && x.bytes.length === 2).map((x) => (x.bytes[0] as number) * 256 + (x.bytes[1] as number)));
      for (const e of entries) {
        if (e.flag !== 0 && e.flag !== 3) continue;
        if (e.bytes.length === 1) {
          const b = e.bytes[0] as number;
          // a round-trip mapping always wins; a one-way place only fills an empty byte
          if (e.flag === 0 || !round1.has(b)) {
            expect(t.sb.codePointAt(b), `${ccsid} byte ${b.toString(16)}`).toBe(e.code);
            singles++;
          }
        } else {
          const lead = e.bytes[0] as number;
          const trail = e.bytes[1] as number;
          const key = lead * 256 + trail;
          if (e.flag === 3 && round2.has(key)) continue;
          if (e.sequence) sequenceKeys.add(key);
          const row = t.db[lead] as string;
          const unit = row.charCodeAt(trail - 0x40);
          const got = unit === 0xffff ? t.dbx[key] : row.codePointAt(trail - 0x40);
          expect(got, `${ccsid} ${lead.toString(16)}${trail.toString(16)}`).toBe(e.code);
          doubleKeys.add(key);
          doubles++;
        }
      }
      // and nothing extra: every character the tables hold is in the .ucm file
      let held = 0;
      for (const [lead, row] of Object.entries(t.db)) {
        for (let i = 0; i < row.length; i++) {
          const key = Number(lead) * 256 + 0x40 + i;
          if (row.charCodeAt(i) !== 0xffff || t.dbx[key] !== undefined) {
            held++;
            expect(doubleKeys.has(key), `${ccsid} extra ${key.toString(16)}`).toBe(true);
          }
        }
      }
      expect(held).toBe(doubleKeys.size);
      // base character plus combining mark: the tables keep the base character and list the pairs
      expect([...sequenceKeys].sort((a, b) => a - b)).toEqual((t.baseOnly ?? []).slice().sort((a, b) => a - b));
      expect(singles).toBeGreaterThan(150);
      expect(doubles).toBeGreaterThan(9000);
      expect(t.sb.length).toBe(256);
    }
  });

  it('the shift bytes are not characters of the single-byte part', () => {
    for (const ccsid of PAGES) {
      const t = TABLES[ccsid];
      if (!t) continue;
      expect(t.sb.charCodeAt(0x0e)).toBe(0x1a);
      expect(t.sb.charCodeAt(0x0f)).toBe(0x1a);
    }
  });
});
