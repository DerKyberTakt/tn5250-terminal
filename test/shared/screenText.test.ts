import { describe, expect, it } from 'vitest';
import { decoratedFieldCells, quotedSpans, tripleClickRange, expandTabs, fieldRanges, hotspotAt, hotspotForClick, isSignonScreen, markedFieldRanges, keyLabelsIn, urlAt, urlsIn, visibleRows, wordAt, doubleClickRange } from '../../src/shared/screenText';
import { SETTINGS_DEFAULTS, buildTitle, copySessionAt, diffSettings, resolveSettings } from '../../src/shared/settings';

describe('fieldRanges', () => {
  it('splits wrapping fields into per-row runs', () => {
    const r = fieldRanges({ rows: 3, cols: 10, fields: [{ start: 7, length: 6, bypass: false }, { start: 20, length: 3, bypass: true }] });
    expect(r).toEqual([
      { row: 0, col: 7, length: 3, fieldIndex: 0, bypass: false },
      { row: 1, col: 0, length: 3, fieldIndex: 0, bypass: false },
      { row: 2, col: 0, length: 3, fieldIndex: 1, bypass: true },
    ]);
  });
});

describe('markedFieldRanges', () => {
  const attrs = (cells: Record<number, number>): number[] => {
    const a = new Array<number>(40).fill(0);
    for (const [i, v] of Object.entries(cells)) a[Number(i)] = v;
    return a;
  };

  it('ends the box where a plain attribute inside the field ends the underline', () => {
    // Underlined field 1..30, plain attribute at cell 5 (data length 4).
    const r = markedFieldRanges({ rows: 2, cols: 20, fields: [{ start: 1, length: 30, bypass: false }], attrs: attrs({ 0: 0x24, 5: 0x20 }) });
    expect(r).toEqual([{ row: 0, col: 1, length: 4, fieldIndex: 0, bypass: false }]);
  });

  it('keeps the whole field when nothing inside changes the attribute', () => {
    const r = markedFieldRanges({ rows: 2, cols: 20, fields: [{ start: 1, length: 6, bypass: false }], attrs: attrs({ 0: 0x24, 7: 0x20 }) });
    expect(r).toEqual([{ row: 0, col: 1, length: 6, fieldIndex: 0, bypass: false }]);
  });

  it('keeps unmarked fields whole (nondisplay password, plain)', () => {
    const r = markedFieldRanges({
      rows: 2,
      cols: 20,
      fields: [
        { start: 1, length: 10, bypass: false },
        { start: 22, length: 5, bypass: false },
      ],
      attrs: attrs({ 0: 0x27, 21: 0x20 }),
    });
    expect(r.map((x) => [x.col, x.length])).toEqual([
      [1, 10],
      [2, 5],
    ]);
  });

  it('follows a reverse-image field and continues across a colour change', () => {
    const r = markedFieldRanges({ rows: 1, cols: 40, fields: [{ start: 1, length: 12, bypass: false }], attrs: attrs({ 0: 0x21, 6: 0x2c, 10: 0x20 }) });
    expect(r.map((x) => [x.col, x.length])).toEqual([[1, 9]]);
  });
});

describe('decoratedFieldCells', () => {
  it('covers input fields only, not protected ones', () => {
    const m = decoratedFieldCells({
      rows: 1,
      cols: 20,
      fields: [
        { start: 1, length: 3, bypass: false },
        { start: 6, length: 3, bypass: true },
      ],
    });
    expect(Array.from(m.slice(0, 10))).toEqual([0, 1, 1, 1, 0, 0, 0, 0, 0, 0]);
  });
});

describe('hotspots and urls', () => {
  const all = { pf: true, fp: true, f: true, number: true };
  it('classifies function keys and menu numbers', () => {
    expect(hotspotAt('F3=Exit   F12=Cancel', 1, all)).toEqual({ kind: 'key', action: 'pf3', start: 0, length: 2 });
    expect(hotspotAt('F3=Exit   F12=Cancel', 12, all)).toEqual({ kind: 'key', action: 'pf12', start: 10, length: 3 });
    expect(hotspotAt('PF24 Help', 2, all)?.kind).toBe('key');
    expect(hotspotAt(' 15. Item Allocation', 2, all)).toEqual({ kind: 'option', text: '15', start: 1, length: 3 });
    expect(hotspotAt('F3=Exit', 1, { ...all, f: false })).toBeUndefined();
    expect(hotspotAt('F99=Nope', 1, all)).toBeUndefined();
    expect(hotspotAt('hello', 2, all)).toBeUndefined();
  });

  it('finds URLs and strips trailing punctuation', () => {
    const line = 'See https://pub400.com/news, and http://x.y/z.';
    expect(urlsIn(line).map((u) => u.url)).toEqual(['https://pub400.com/news', 'http://x.y/z']);
    expect(urlAt(line, 10)).toBe('https://pub400.com/news');
    expect(urlAt(line, 0)).toBeUndefined();
  });

  it('lists function-key labels for 3-D buttons', () => {
    expect(keyLabelsIn(' F3=Exit   F5=Operator  PF12=Cancel').map((k) => [k.start, k.action])).toEqual([
      [1, 'pf3'],
      [11, 'pf5'],
      [24, 'pf12'],
    ]);
    expect(wordAt('ab cd', 3)).toEqual({ text: 'cd', start: 3 });
  });
});

describe('doubleClickRange', () => {
  const line = 'Opt  CHOC CHIP COOKIES   12 oz'; // cols 0-29; field = cols 5-24 (20 bytes)
  const field = { col: 5, length: 20 };
  it('selects the word under the pointer, inside or outside a field', () => {
    expect(doubleClickRange(line, 11, field)).toEqual({ start: 10, end: 13 }); // CHIP
    expect(doubleClickRange(line, 1)).toEqual({ start: 0, end: 2 }); // Opt, no field
    expect(doubleClickRange(line, 26)).toEqual({ start: 25, end: 26 }); // 12, outside the field
  });
  it('clips a word to the field it starts in', () => {
    expect(doubleClickRange('ABCDEFGH', 2, { col: 0, length: 4 })).toEqual({ start: 0, end: 3 });
    expect(doubleClickRange('ABCDEFGH', 6, { col: 4, length: 4 })).toEqual({ start: 4, end: 7 });
  });
  it('selects the whole field run on a blank inside a field, nothing on a blank elsewhere', () => {
    expect(doubleClickRange(line, 9, field)).toEqual({ start: 5, end: 24 });
    expect(doubleClickRange(line, 4)).toBeUndefined();
    expect(doubleClickRange(line, 40)).toBeUndefined();
  });

  const pick = (l: string, col: number, f?: { col: number; length: number }): string | undefined => {
    const r = doubleClickRange(l, col, f);
    return r && l.slice(r.start, r.end + 1);
  };
  const whole = (l: string, col: number, f?: { col: number; length: number }): string | undefined => {
    const r = tripleClickRange(l, col, f);
    return r && l.slice(r.start, r.end + 1);
  };

  it('selects the text between quotes without the quotes; the triple-click takes all of it', () => {
    const cl = "CALL PGM(MYLIB/MYPGM) PARM('HELLO' 'BIG WORLD')";
    expect(pick(cl, cl.indexOf('HELLO') + 2)).toBe('HELLO');
    expect(pick(cl, cl.indexOf("'HELLO"))).toBe('HELLO'); // on the quote itself
    expect(pick(cl, cl.indexOf('WORLD'))).toBe('BIG WORLD'); // the whole string, blanks included
    expect(whole(cl, cl.indexOf('HELLO') + 2)).toBe("PARM('HELLO'");
    expect(whole(cl, cl.indexOf('WORLD'))).toBe("WORLD')");
    expect(pick('SET X = "abc";', 10)).toBe('abc');
  });

  it('drops the punctuation that ends a word; the triple-click keeps it', () => {
    const sql = 'SELECT A, B FROM LIB.FILE;';
    expect(pick(sql, sql.indexOf('A,'))).toBe('A');
    expect(pick(sql, sql.indexOf('FILE'))).toBe('LIB.FILE');
    expect(whole(sql, sql.indexOf('FILE'))).toBe('LIB.FILE;');
    expect(pick('Type choices, press Enter.', 22)).toBe('Enter');
    expect(pick('Total: 10.50', 8)).toBe('10.50');
    expect(pick('a ; b', 2)).toBe(';'); // nothing but punctuation: it stays
  });

  it('does not take an apostrophe inside a word, or a quote without a partner, for a string', () => {
    const text = "don't forget the user's name";
    expect(quotedSpans(text)).toEqual([]);
    expect(pick(text, 1)).toBe("don't");
    expect(pick("PARM('OPEN", 7)).toBe("PARM('OPEN");
    expect(quotedSpans("TEXT('Anna''s file') X('')")).toEqual([
      { open: 5, close: 18 },
      { open: 23, close: 24 },
    ]);
    expect(pick("TEXT('it''s') ", 7)).toBe("it''s");
    expect(pick("X('') ", 2)).toBe("X('')"); // an empty string has nothing inside: the word
  });

  it('keeps a quoted string inside the input field the pointer is in', () => {
    const l = "===> CALL PGM('ABCDEF')";
    expect(pick(l, 16, { col: 5, length: 12 })).toBe('AB'); // the field ends after AB
    expect(whole(l, 16, { col: 5, length: 12 })).toBe("PGM('AB");
  });
});

describe('visibleRows', () => {
  const nul = String.fromCharCode(0);

  it('turns nulls into spaces and keeps every row the full width', () => {
    const r = visibleRows({ rows: 2, cols: 4, text: `AB${nul}CDE`, attrs: new Array<number>(8).fill(0) });
    expect(r).toEqual(['AB C', 'DE  ']);
  });

  it('blanks the cells after a nondisplay attribute up to the next attribute, across rows', () => {
    // Nondisplay attribute at cell 3, hidden text in cells 4-7 (wrapping onto row 1), normal again at cell 8.
    const attrs = new Array<number>(12).fill(0);
    attrs[3] = 0x27;
    attrs[8] = 0x20;
    expect(visibleRows({ rows: 2, cols: 6, text: 'Pw: SECR OK ', attrs })).toEqual(['Pw:   ', '   OK ']);
  });
});

describe('expandTabs', () => {
  it('replaces, advances or pads tabs', () => {
    expect(expandTabs('a\tb', { tabMode: 'spaces', tabSpaces: 2, tabColumns: 4 })).toEqual([{ text: 'a  b' }]);
    expect(expandTabs('a\tb', { tabMode: 'nextField', tabSpaces: 1, tabColumns: 4 })).toEqual([{ text: 'a' }, { action: 'tab' }, { text: 'b' }]);
    expect(expandTabs('ab\tc', { tabMode: 'tabStop', tabSpaces: 1, tabColumns: 4 })).toEqual([{ text: 'ab  c' }]);
  });
});

describe('titles and new settings', () => {
  it('builds ACS-style window titles', () => {
    const s = { ...SETTINGS_DEFAULTS, name: 'Prod', host: 'h', deviceName: 'OD1NA0', titleParts: ['sessionId', 'name', 'deviceName', 'dimensions'] as const };
    expect(buildTitle({ ...s, titleParts: [...s.titleParts] }, 'A')).toBe('A - Prod - OD1NA0 - [24x80]'.slice(0, 24) + '…');
    expect(buildTitle({ ...SETTINGS_DEFAULTS, host: 'h', titleMaxLength: 0 }, 'B')).toBe('B - h');
  });

  it('round-trips array settings through diff and resolve', () => {
    const d = SETTINGS_DEFAULTS;
    const v = resolveSettings(d, { host: 'x', titleParts: ['host'], uiMode: 'enhanced' });
    const diff = diffSettings(d, v);
    expect(diff.titleParts).toEqual(['host']);
    expect(diff.uiMode).toBe('enhanced');
    expect(diff.enhancedPadding).toBeUndefined();
  });
});

describe('copySessionAt', () => {
  it('copies every customization right after the source, with a free name', () => {
    const list = [
      { host: 'a.example', name: 'Prod', watermarkText: 'PROD', keymap: { F13: 'pf13' as const } },
      { host: 'b.example', name: 'Prod (copy)' },
    ];
    const r = copySessionAt(list, 0);
    expect(r?.index).toBe(1);
    expect(r?.sessions.map((s) => s.name)).toEqual(['Prod', 'Prod (copy 2)', 'Prod (copy)']);
    expect(r?.sessions[1]).toMatchObject({ host: 'a.example', watermarkText: 'PROD', keymap: { F13: 'pf13' } });
    // A deep copy: editing the copy leaves the original alone.
    r!.sessions[1]!.keymap!.F13 = null;
    expect(list[0]?.keymap?.F13).toBe('pf13');
    expect(copySessionAt(list, 5)).toBeUndefined();
  });
});

describe('isSignonScreen', () => {
  it('recognises "Sign On" in the first four rows only', () => {
    expect(isSignonScreen('                      Sign On\n     System . . :   PUB400\n')).toBe(true);
    expect(isSignonScreen('\n\n          Sign on\n')).toBe(true);
    expect(isSignonScreen('     Main Menu\n     User  . . . :   USER1')).toBe(false);
    expect(isSignonScreen('\n\n\n\n     Sign On')).toBe(false);
  });
});

describe('the hotspot a click means', () => {
  const all = { pf: true, fp: true, f: true, number: true };
  //            0         1         2         3
  //            0123456789012345678901234567890123456
  const keys = ' F3=Exit   F4=Prompt   F9=Retrieve   F12=Cancel';

  it('on the label: as before', () => {
    expect(hotspotForClick(keys, 23, all)).toEqual({ kind: 'key', action: 'pf9', start: 23, length: 2 });
    expect(hotspotForClick(keys, 30, all)).toEqual({ kind: 'key', action: 'pf9', start: 23, length: 2 });
  });

  it('on the blank right before the label: the left rim of its button', () => {
    expect(hotspotAt(keys, 22, all)).toBeUndefined();
    expect(hotspotForClick(keys, 22, all)).toEqual({ kind: 'key', action: 'pf9', start: 23, length: 2 });
    expect(hotspotForClick(keys, 0, all)).toEqual({ kind: 'key', action: 'pf3', start: 1, length: 2 });
  });

  it('on the blank right after a word: that word, as it always was', () => {
    expect(hotspotForClick(keys, 8, all)).toEqual({ kind: 'key', action: 'pf3', start: 1, length: 2 });
    expect(hotspotForClick('     1. User tasks', 7, all)).toEqual({ kind: 'option', text: '1', start: 5, length: 2 });
  });

  it('a blank that touches no label belongs to no key', () => {
    expect(hotspotForClick(keys, 21, all)).toBeUndefined();
    expect(hotspotForClick(keys, 9, all)).toBeUndefined();
  });

  it('a menu number has no button: the blank before it is not the number', () => {
    expect(hotspotForClick('     1. User tasks', 5, all)).toEqual({ kind: 'option', text: '1', start: 5, length: 2 });
    expect(hotspotForClick('     1. User tasks', 4, all)).toBeUndefined();
  });

  it('function keys switched off, or a column before the line: nothing', () => {
    expect(hotspotForClick(keys, 22, { ...all, f: false })).toBeUndefined();
    expect(hotspotForClick(keys, -1, all)).toBeUndefined();
  });
});
