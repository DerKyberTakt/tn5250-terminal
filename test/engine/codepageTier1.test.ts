import { describe, expect, it } from 'vitest';
import { CodePage, UNPRINTABLE } from '../../src/engine/codepage';
import { hostNls } from '../../src/engine/nls';
import { readUcmFixture } from '../helpers/ucm';

const TIER1 = [290, 424, 833, 836, 838, 1027, 1112, 1122, 1123, 1130, 1132, 1154, 1155, 1156, 1157, 1158, 1160, 1164, 28709];
const EARLIER = [
  37, 273, 277, 278, 280, 284, 285, 297, 500, 870, 871, 875, 1025, 1026, 1140, 1141, 1142, 1143, 1144, 1145, 1146, 1147, 1148, 1149, 1153,
];

/** What CodePage.decode is documented to show for the character a table holds at a byte. */
function shown(byte: number, ch: number | undefined): string {
  if (byte === 0x00 || (byte >= 0x20 && byte < 0x40)) return ' ';
  if (byte < 0x20) return UNPRINTABLE;
  if (ch === undefined || ch < 0x20 || (ch >= 0x7f && ch <= 0x9f)) return UNPRINTABLE;
  return String.fromCodePoint(ch);
}

/** byte -> code point as the .ucm file states it (round trip wins over a one-way place). */
function ucmDecode(ccsid: number): Map<number, number> {
  const map = new Map<number, number>();
  const exact = new Set<number>();
  for (const e of readUcmFixture(ccsid)) {
    if (e.bytes.length !== 1) continue;
    const b = e.bytes[0] ?? -1;
    if (e.flag === 0) {
      map.set(b, e.code);
      exact.add(b);
    } else if (e.flag === 3 && !exact.has(b) && !map.has(b)) {
      map.set(b, e.code);
    }
  }
  return map;
}

describe('tier 1 single-byte host code pages (generated from IBM tables as ICU publishes them)', () => {
  it('are offered', () => {
    for (const c of TIER1) expect(CodePage.supported()).toContain(c);
  });

  for (const ccsid of TIER1) {
    it(`${ccsid}: every byte decodes as the .ucm table says`, () => {
      const cp = CodePage.get(ccsid);
      const ucm = ucmDecode(ccsid);
      let assigned = 0;
      for (let b = 0; b < 256; b++) {
        expect(cp.decode(b), `byte ${b.toString(16)}`).toBe(shown(b, ucm.get(b)));
        if (ucm.has(b)) assigned++;
      }
      expect(assigned).toBeGreaterThan(128);
    });

    it(`${ccsid}: every round-trip character encodes to its byte`, () => {
      const cp = CodePage.get(ccsid);
      for (const e of readUcmFixture(ccsid)) {
        if (e.flag !== 0 || e.bytes.length !== 1) continue;
        const b = e.bytes[0] ?? -1;
        if (b < 0x40 || e.code < 0x20 || (e.code >= 0x7f && e.code <= 0x9f)) continue;
        expect(cp.encode(String.fromCodePoint(e.code)), `U+${e.code.toString(16)}`).toBe(b);
      }
    });
  }

  it('spot checks against the tables (euro position, letters of the language)', () => {
    expect(CodePage.get(1112).decode(0x8c)).toBe('ā');
    expect(CodePage.get(1122).decode(0xcf)).toBe('õ');
    expect(CodePage.get(1123).decode(0x45)).toBe('є');
    expect(CodePage.get(1130).decode(0xcf)).toBe('ơ');
    expect(CodePage.get(1164).decode(0x78)).toBe('₫');
    expect(CodePage.get(1154).decode(0xe1)).toBe('€');
    expect(CodePage.get(1155).decode(0x9f)).toBe('€');
    expect(CodePage.get(1156).decode(0x9f)).toBe('€');
    expect(CodePage.get(1157).decode(0x5a)).toBe('€');
    expect(CodePage.get(1158).decode(0xe1)).toBe('€');
    expect(CodePage.get(1160).decode(0xfe)).toBe('€');
    expect(CodePage.get(424).decode(0x41)).toBe('א');
    expect(CodePage.get(424).decode(0x71)).toBe('ת');
    expect(CodePage.get(838).decode(0x42)).toBe('ก');
    expect(CodePage.get(1132).decode(0x42)).toBe('ກ');
    expect(CodePage.get(290).decode(0x81)).toBe('ｱ');
    expect(CodePage.get(1027).decode(0xb2)).toBe('¥');
    expect(CodePage.get(28709).decode(0x4a)).toBe('¢');
    // the Latin letters are where every EBCDIC page keeps them
    for (const c of [424, 1112, 1122, 1123, 1130, 1154, 1155, 1156, 1157, 1158, 1160, 1164, 28709]) {
      expect(CodePage.get(c).decode(0xc1)).toBe('A');
      expect(CodePage.get(c).decode(0xf0)).toBe('0');
    }
  });

  it('424 Hebrew: the 27 letters alef to tav decode to U+05D0..U+05EA and encode back to their bytes', () => {
    const cp = CodePage.get(424);
    const letters = readUcmFixture(424).filter((e) => e.bytes.length === 1 && e.code >= 0x05d0 && e.code <= 0x05ea);
    expect(letters.map((e) => e.code).sort((x, y) => x - y)).toEqual(Array.from({ length: 27 }, (_, i) => 0x05d0 + i));
    for (const e of letters) {
      const b = e.bytes[0] ?? -1;
      expect(cp.decode(b), `byte ${b.toString(16)}`).toBe(String.fromCodePoint(e.code));
      expect(cp.encode(String.fromCodePoint(e.code))).toBe(b);
    }
    // the Latin letters stay where every EBCDIC page has them
    expect(cp.decode(0xc1)).toBe('A');
    expect(cp.decode(0x81)).toBe('a');
  });

  it('a second place of a character (Thai pages) decodes but the character encodes to its own byte', () => {
    for (const ccsid of [838, 1160]) {
      const cp = CodePage.get(ccsid);
      const ucm = readUcmFixture(ccsid);
      const second = ucm.filter((e) => e.flag === 3 && e.bytes.length === 1);
      expect(second.length).toBeGreaterThan(0);
      for (const e of second) {
        const home = ucm.find((h) => h.flag === 0 && h.code === e.code && h.bytes.length === 1);
        if (!home) continue;
        expect(cp.decode(e.bytes[0] ?? -1)).toBe(String.fromCodePoint(e.code));
        expect(cp.encode(String.fromCodePoint(e.code))).toBe(home.bytes[0] ?? -1);
      }
    }
  });
});

describe('the pages that were there before the tier 1 batch against the same .ucm tables', () => {
  // The earlier tables came from the code pages Windows ships. Against ICU's tables they
  // differ in these places only (kept as they were so that nothing changes for users).
  const KNOWN: Record<number, number[]> = {
    273: [0xbc],
    875: [0xdc, 0xe1, 0xec, 0xed, 0xfc, 0xfd],
    1026: [0x9a],
  };

  for (const ccsid of EARLIER) {
    it(`${ccsid}: ${KNOWN[ccsid] ? 'differs only at the known places' : 'is the .ucm table'}`, () => {
      const cp = CodePage.get(ccsid);
      const ucm = ucmDecode(ccsid);
      const diff: number[] = [];
      for (let b = 0; b < 256; b++) if (cp.decode(b) !== shown(b, ucm.get(b))) diff.push(b);
      expect(diff).toEqual(KNOWN[ccsid] ?? []);
    });
  }
});

describe('hostNls entries of the tier 1 pages', () => {
  it('only pages IBM lists a keyboard type for have an entry', () => {
    // 838 and 1160 Thai (THB), 290 and 1027 Japanese (KAB, JPB), 833 Korean (KOB),
    // 836 Simplified Chinese (RCB); the rest are not in IBM's national language keyboard table.
    expect(hostNls(838)?.kbdType).toBe('THB');
    expect(hostNls(290)?.kbdType).toBe('KAB');
    expect(hostNls(290)?.charset).toBe('332');
    expect(hostNls(1027)?.kbdType).toBe('JPB');
    expect(hostNls(833)?.kbdType).toBe('KOB');
    expect(hostNls(836)?.kbdType).toBe('RCB');
  });
});
