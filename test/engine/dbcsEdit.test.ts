import { describe, expect, it } from 'vitest';
import { DbcsField, bracketedEmpty, dbcsModeOf, dbcsPair, dbcsSingle, type DbcsEdit } from '../../src/engine/dbcsEdit';

const hex = (b: ArrayLike<number>): string => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join(' ');
const bytes = (text: string): Uint8Array => Uint8Array.from(text.split(' ').map((x) => parseInt(x, 16)));
/** Two double-byte characters to type with: X'4566' and X'4589'. */
const KA = dbcsPair(0x45, 0x66);
const KB = dbcsPair(0x45, 0x89);
const A = dbcsSingle(0xc1);
const B = dbcsSingle(0xc2);

function ok(e: DbcsEdit | undefined): { bytes: Uint8Array; cursor: number; full: boolean } {
  if (!e || !e.ok) throw new Error(`edit refused: ${e ? e.error : 'nothing to do'}`);
  return e;
}

describe('double-byte field modes, as the host defines the fields', () => {
  it('a DBCS-only field arrives with SO first and SI last; a graphic field has neither', () => {
    expect(dbcsModeOf('only', bytes('0e 00 00 00 00 0f'))).toBe('bracketed');
    expect(dbcsModeOf('graphic', bytes('00 00 00 00'))).toBe('pairs');
    // What a display that does not announce the graphic data type gets for a graphic field.
    expect(dbcsModeOf('only', bytes('00 00 00 00'))).toBe('pairs');
  });

  it('an either field is an ordinary field until it holds SO; an open field until it holds a shift byte', () => {
    expect(dbcsModeOf('either', bytes('00 00 00 00 00 00'))).toBeUndefined();
    expect(dbcsModeOf('either', bytes('c1 c2 00 00 00 00'))).toBeUndefined();
    expect(dbcsModeOf('either', bytes('0e 45 66 00 00 0f'))).toBe('bracketed');
    expect(dbcsModeOf('open', bytes('c1 c2 00 00 00 00'))).toBeUndefined();
    expect(dbcsModeOf('open', bytes('c1 0e 45 66 0f 00'))).toBe('mixed');
    expect(dbcsModeOf(undefined, bytes('c1 0e 45 66 0f 00'))).toBeUndefined();
  });
});

describe('DBCS-only field (J): SO and SI stay where the host put them', () => {
  const empty = bytes('0e 00 00 00 00 00 00 00 00 00 00 0f');

  it('the first character goes after the SO, whether the cursor is on the SO or after it', () => {
    for (const cursor of [0, 1]) {
      const r = ok(new DbcsField('bracketed', empty).type(cursor, KA, false));
      expect(hex(r.bytes)).toBe('0e 45 66 00 00 00 00 00 00 00 00 0f');
      expect(r.cursor).toBe(3);
      expect(r.full).toBe(false);
    }
  });

  it('five characters fill a field of twelve positions; the fifth says the field is full', () => {
    let b = empty;
    let cursor = 1;
    for (let i = 0; i < 5; i++) {
      const r = ok(new DbcsField('bracketed', b).type(cursor, i % 2 ? KB : KA, false));
      b = r.bytes;
      cursor = r.cursor;
      expect(r.full).toBe(i === 4);
    }
    expect(hex(b)).toBe('0e 45 66 45 89 45 66 45 89 45 66 0f');
    expect(new DbcsField('bracketed', b).type(11, KA, false)).toEqual({ ok: false, error: 'room' });
  });

  it('a single-byte character is refused', () => {
    expect(new DbcsField('bracketed', empty).type(1, A, false)).toEqual({ ok: false, error: 'type' });
  });

  it('the field as the host shows it back, filled with blanks: typing replaces the blanks, insert pushes them out', () => {
    const shown = bytes('0e 45 66 40 40 40 40 40 40 40 40 0f');
    const over = ok(new DbcsField('bracketed', shown).type(3, KB, false));
    expect(hex(over.bytes)).toBe('0e 45 66 45 89 40 40 40 40 40 40 0f');
    const ins = ok(new DbcsField('bracketed', shown).type(1, KB, true));
    expect(hex(ins.bytes)).toBe('0e 45 89 45 66 40 40 40 40 40 40 0f');
    expect(ins.cursor).toBe(3);
  });

  it('insert into a field full of characters is refused: no room', () => {
    const fullField = bytes('0e 45 66 45 89 45 66 45 89 45 66 0f');
    expect(new DbcsField('bracketed', fullField).type(1, KB, true)).toEqual({ ok: false, error: 'room' });
  });

  it('Delete and Backspace take a whole character, and the SO and SI stay', () => {
    const two = bytes('0e 45 66 45 89 00 00 00 00 00 00 0f');
    const del = ok(new DbcsField('bracketed', two).delete(1));
    expect(hex(del.bytes)).toBe('0e 45 89 00 00 00 00 00 00 00 00 0f');
    expect(del.cursor).toBe(1);
    const back = ok(new DbcsField('bracketed', two).backspace(5));
    expect(hex(back.bytes)).toBe('0e 45 66 00 00 00 00 00 00 00 00 0f');
    expect(back.cursor).toBe(3);
    expect(new DbcsField('bracketed', two).backspace(1)).toBeUndefined();
  });

  it('Erase to the end of the field keeps the SO and SI', () => {
    const two = bytes('0e 45 66 45 89 00 00 00 00 00 00 0f');
    expect(hex(ok(new DbcsField('bracketed', two).truncate(3)).bytes)).toBe('0e 45 66 00 00 00 00 00 00 00 00 0f');
    expect(hex(ok(new DbcsField('bracketed', two).truncate(0)).bytes)).toBe(hex(empty));
    expect(hex(bracketedEmpty(12))).toBe(hex(empty));
  });

  it('typing further right than the text leaves the positions between empty', () => {
    const r = ok(new DbcsField('bracketed', empty).type(5, KA, false));
    expect(hex(r.bytes)).toBe('0e 00 00 00 00 45 66 00 00 00 00 0f');
    expect(r.cursor).toBe(7);
  });

  it('End of Field is the position after the last character', () => {
    expect(new DbcsField('bracketed', bytes('0e 45 66 45 89 00 00 00 00 00 00 0f')).end()).toBe(5);
    expect(new DbcsField('bracketed', empty).end()).toBe(1);
  });
});

describe('graphic field (G): pairs with no SO or SI', () => {
  it('characters go in from the first position; the last one fills the field', () => {
    let b: Uint8Array = new Uint8Array(4);
    let r = ok(new DbcsField('pairs', b).type(0, KA, false));
    expect(hex(r.bytes)).toBe('45 66 00 00');
    expect(r.cursor).toBe(2);
    b = r.bytes;
    r = ok(new DbcsField('pairs', b).type(2, KB, false));
    expect(hex(r.bytes)).toBe('45 66 45 89');
    expect(r.full).toBe(true);
    expect(new DbcsField('pairs', b).type(0, A, false)).toEqual({ ok: false, error: 'type' });
  });

  it('Delete moves the rest up by one character', () => {
    const r = ok(new DbcsField('pairs', bytes('45 66 45 89 00 00')).delete(0));
    expect(hex(r.bytes)).toBe('45 89 00 00 00 00');
  });
});

describe('open field (O): SO and SI are put in and taken out by the terminal', () => {
  it('a double-byte character typed into the empty field is wrapped in SO and SI; the cursor rests on the SI', () => {
    const r = ok(new DbcsField('mixed', new Uint8Array(10)).type(0, KA, false));
    expect(hex(r.bytes)).toBe('0e 45 66 0f 00 00 00 00 00 00');
    expect(r.cursor).toBe(3);
  });

  it('the next double-byte character joins the run, single-byte text follows after the SI', () => {
    let r = ok(new DbcsField('mixed', bytes('0e 45 66 0f 00 00 00 00 00 00')).type(3, KB, false));
    expect(hex(r.bytes)).toBe('0e 45 66 45 89 0f 00 00 00 00');
    expect(r.cursor).toBe(5);
    r = ok(new DbcsField('mixed', r.bytes).type(5, A, false));
    expect(hex(r.bytes)).toBe('0e 45 66 45 89 0f c1 00 00 00');
    expect(r.cursor).toBe(7);
  });

  it('single-byte, double-byte, single-byte: two shift bytes around the middle', () => {
    let b: Uint8Array = bytes('c1 00 00 00 00 00 00 00');
    let r = ok(new DbcsField('mixed', b).type(1, KA, false));
    expect(hex(r.bytes)).toBe('c1 0e 45 66 0f 00 00 00');
    b = r.bytes;
    r = ok(new DbcsField('mixed', b).type(r.cursor, B, false));
    expect(hex(r.bytes)).toBe('c1 0e 45 66 0f c2 00 00');
  });

  it('a double-byte character typed over single-byte text takes the single-byte characters it needs the positions of', () => {
    const r = ok(new DbcsField('mixed', bytes('c1 c2 0e 45 66 0f 00 00 00 00')).type(0, KB, false));
    // A and B go: SO and the character stand where they stood, and it joins the run behind them.
    expect(hex(r.bytes)).toBe('0e 45 89 45 66 0f 00 00 00 00');
    expect(hex(ok(new DbcsField('mixed', bytes('c1 c2 0e 45 66 0f 00 00')).type(0, KB, false)).bytes)).toBe('0e 45 89 45 66 0f 00 00');
  });

  it('typed over the single-byte character next to a run, it joins the run', () => {
    const r = ok(new DbcsField('mixed', bytes('c1 0e 45 66 0f 00 00 00')).type(0, KB, false));
    expect(hex(r.bytes)).toBe('0e 45 89 45 66 0f 00 00');
  });

  it('blanks at the end give way when room is needed, characters do not', () => {
    const r = ok(new DbcsField('mixed', bytes('c1 40 40 40 40 40')).type(1, KA, false));
    expect(hex(r.bytes)).toBe('c1 0e 45 66 0f 40');
    // Characters give way too, in replace mode, as far as the field reaches.
    expect(hex(ok(new DbcsField('mixed', bytes('c1 c2 c1 c2 c1 c2')).type(1, KA, false)).bytes)).toBe('c1 0e 45 66 0f c2');
    expect(new DbcsField('mixed', bytes('c1 c2 c1 c2 c1 c2')).type(4, KA, false)).toEqual({ ok: false, error: 'room' });
  });

  it('insert mode puts the character in front of the one under the cursor', () => {
    const r = ok(new DbcsField('mixed', bytes('0e 45 66 0f c1 00 00 00 00 00')).type(1, KB, true));
    expect(hex(r.bytes)).toBe('0e 45 89 45 66 0f c1 00 00 00');
    expect(r.cursor).toBe(3);
    const s = ok(new DbcsField('mixed', bytes('0e 45 66 45 89 0f 00 00 00 00')).type(3, A, true));
    // A single-byte character in the middle of a run splits it.
    expect(hex(s.bytes)).toBe('0e 45 66 0f c1 0e 45 89 0f 00');
  });

  it('Delete of the only character of a run takes its SO and SI away', () => {
    const r = ok(new DbcsField('mixed', bytes('c1 0e 45 66 0f c2 00 00')).delete(2));
    expect(hex(r.bytes)).toBe('c1 c2 00 00 00 00 00 00');
    expect(r.cursor).toBe(1);
  });

  it('Delete of the single-byte character between two runs joins them', () => {
    const r = ok(new DbcsField('mixed', bytes('0e 45 66 0f c1 0e 45 89 0f 00')).delete(4));
    expect(hex(r.bytes)).toBe('0e 45 66 45 89 0f 00 00 00 00');
  });

  it('Backspace on the SI removes the last character of the run', () => {
    const r = ok(new DbcsField('mixed', bytes('0e 45 66 45 89 0f 00 00')).backspace(5));
    expect(hex(r.bytes)).toBe('0e 45 66 0f 00 00 00 00');
    expect(r.cursor).toBe(3);
  });

  it('Erase to the end of the field inside a run closes the run', () => {
    const r = ok(new DbcsField('mixed', bytes('c1 0e 45 66 45 89 0f c2')).truncate(4));
    expect(hex(r.bytes)).toBe('c1 0e 45 66 0f 00 00 00');
    expect(hex(ok(new DbcsField('mixed', bytes('c1 0e 45 66 45 89 0f c2')).truncate(1)).bytes)).toBe('c1 00 00 00 00 00 00 00');
  });

  it('the last position taken says the field is full', () => {
    const r = ok(new DbcsField('mixed', bytes('c1 c2 00 00 00 00')).type(2, KA, false));
    expect(hex(r.bytes)).toBe('c1 c2 0e 45 66 0f');
    expect(r.full).toBe(true);
    expect(r.cursor).toBe(5);
  });

  it('typing further right than the text keeps the place: the positions between stay empty', () => {
    const r = ok(new DbcsField('mixed', bytes('c1 00 00 00 00 00 00 00 00 00')).type(4, KA, false));
    expect(hex(r.bytes)).toBe('c1 00 00 00 0e 45 66 0f 00 00');
  });

  it('data that is not well-formed (a pair cut by a shift byte) is left alone', () => {
    const f = new DbcsField('mixed', bytes('0e 45 0f c1 00 00'));
    expect(f.wellFormed).toBe(false);
    expect(f.type(3, A, false)).toEqual({ ok: false, error: 'data' });
  });

  it('a run the host left open at the end of the field reads as closed', () => {
    const f = new DbcsField('mixed', bytes('c1 0e 45 66 45 89'));
    expect(f.wellFormed).toBe(true);
    expect(f.items.length).toBe(3);
  });
});

describe('DBCS-open field (O), replace mode over single-byte text: the positions are overwritten, the text does not grow', () => {
  const full = (n: number): Uint8Array => Uint8Array.from({ length: n }, () => 0xe7);
  const xs = (n: number): string => ' e7'.repeat(n);

  it('a double-byte character over single-byte text takes four positions: SO, the character, SI', () => {
    const r = ok(new DbcsField('mixed', full(16)).type(0, KA, false));
    expect(hex(r.bytes)).toBe('0e 45 66 0f' + xs(12));
    expect(r.cursor).toBe(3);
    expect(r.full).toBe(false);
  });

  it('the next one, typed on the SI, takes two more', () => {
    const r = ok(new DbcsField('mixed', bytes('0e 45 66 0f' + xs(12))).type(3, KB, false));
    expect(hex(r.bytes)).toBe('0e 45 66 45 89 0f' + xs(10));
    expect(r.cursor).toBe(5);
  });

  it('a word of five characters over a full field of single-byte text', () => {
    let b: Uint8Array = full(16);
    let cursor = 0;
    for (let i = 0; i < 5; i++) {
      const r = ok(new DbcsField('mixed', b).type(cursor, i % 2 ? KB : KA, false));
      b = r.bytes;
      cursor = r.cursor;
    }
    expect(hex(b)).toBe('0e 45 66 45 89 45 66 45 89 45 66 0f' + xs(4));
    expect(cursor).toBe(11);
  });

  it('in the middle of single-byte text, and where the text has room after it', () => {
    expect(hex(ok(new DbcsField('mixed', bytes('c1 c2 c1 c2 c1 c2 c1 c2')).type(2, KA, false)).bytes)).toBe('c1 c2 0e 45 66 0f c1 c2');
    expect(hex(ok(new DbcsField('mixed', bytes('c1 c2 c1 c2 00 00 00 00')).type(0, KA, false)).bytes)).toBe('0e 45 66 0f 00 00 00 00');
  });

  it('single-byte text between two runs goes, and the runs become one', () => {
    const r = ok(new DbcsField('mixed', bytes('0e 45 66 0f c1 0e 45 89 0f')).type(3, KB, false));
    expect(hex(r.bytes)).toBe('0e 45 66 45 89 45 89 0f 00');
  });

  it('with fewer than four positions to the end of a full field it is refused', () => {
    expect(new DbcsField('mixed', full(8)).type(6, KA, false)).toEqual({ ok: false, error: 'room' });
  });

  it('insert mode still moves the text along, and is refused in a full field', () => {
    expect(new DbcsField('mixed', full(8)).type(0, KA, true)).toEqual({ ok: false, error: 'room' });
    expect(hex(ok(new DbcsField('mixed', bytes('c1 c2 00 00 00 00 00 00')).type(0, KA, true)).bytes)).toBe('0e 45 66 0f c1 c2 00 00');
  });
});
