/**
 * Double-byte typing: the contents of a double-byte capable entry field as a list of
 * characters, so that a key edits characters and the shift bytes follow by themselves.
 *
 * What the host does was read from a real system (IBM i 7.5, display 5555-C01, a display file
 * with one field of each type, 2026-12-08):
 * - DBCS-only (DDS type J, FCW X'8200'): the host itself writes SO into the first position of
 *   the field and SI into the last one. The positions between them hold double-byte characters;
 *   untouched ones come back as blanks, two of which are the double-byte space.
 * - Graphic (G, FCW X'8220'): double-byte characters from the first position on, no SO or SI.
 *   A display that does not say in its Query reply that it knows the graphic data type gets
 *   such a field as X'8200' without SO and SI: the same thing, handled the same way here.
 * - DBCS-either (E, X'8240') and DBCS-open (O, X'8280'): the host writes nulls. An either field
 *   becomes a DBCS-only one, SO first and SI last, with the first double-byte character typed
 *   into it while it is empty; it is an ordinary field while it holds single-byte text. An open
 *   field holds both: SO before and SI after each run of double-byte characters, each in a
 *   position of its own, put there and taken away by the terminal.
 */
import { SI, SO } from './dbcs';

export type DbcsKind = 'only' | 'graphic' | 'either' | 'open' | 'other';

/** One character of a field: a single byte, or a double-byte pair. */
export type DbcsItem = { d: false; b: number } | { d: true; lead: number; trail: number };

/**
 * How the positions of a field are used: `pairs` = double-byte characters throughout,
 * `bracketed` = SO, double-byte characters, SI in the last position, `mixed` = an open field
 * that holds shift bytes.
 */
export type DbcsMode = 'pairs' | 'bracketed' | 'mixed';

/** Where a position of the field falls. */
export type DbcsWhere = 'item' | 'shiftOut' | 'shiftIn' | 'free';

const NULL = 0x00;
const BLANK = 0x40;

/** The way a field's positions are used now, or undefined: an ordinary single-byte field for the time being. */
export function dbcsModeOf(kind: DbcsKind | undefined, bytes: ArrayLike<number>): DbcsMode | undefined {
  switch (kind) {
    case 'graphic':
      return 'pairs';
    case 'only':
      return bytes[0] === SO ? 'bracketed' : 'pairs';
    case 'either':
      return bytes[0] === SO ? 'bracketed' : undefined;
    case 'open':
    case 'other':
      for (let i = 0; i < bytes.length; i++) if (bytes[i] === SO || bytes[i] === SI) return 'mixed';
      return undefined;
    default:
      return undefined;
  }
}

const isEmptyItem = (it: DbcsItem): boolean => (it.d ? (it.lead === NULL && it.trail === NULL) || (it.lead === BLANK && it.trail === BLANK) : it.b === NULL || it.b === BLANK);
const isNullItem = (it: DbcsItem): boolean => (it.d ? it.lead === NULL && it.trail === NULL : it.b === NULL);

export const dbcsPair = (lead: number, trail: number): DbcsItem => ({ d: true, lead, trail });
export const dbcsSingle = (b: number): DbcsItem => ({ d: false, b });

/** The outcome of an edit: the field's new bytes and where the cursor goes, or why not. */
export type DbcsEdit =
  | { ok: true; bytes: Uint8Array; cursor: number; full: boolean }
  | { ok: false; error: 'room' | 'type' | 'data' };

export class DbcsField {
  readonly items: DbcsItem[] = [];
  /** Position (offset in the field) of the first byte of each item, as the field is now. */
  private readonly at: number[] = [];
  /** Offsets of the shift bytes of a mixed field, as it is now. */
  private readonly shifts = new Map<number, 'shiftOut' | 'shiftIn'>();
  /** False: the bytes are not well-formed double-byte data (a pair cut in half); nothing is edited. */
  readonly wellFormed: boolean;

  constructor(
    readonly mode: DbcsMode,
    private readonly bytes: ArrayLike<number>,
  ) {
    this.wellFormed = this.parse();
  }

  get size(): number {
    return this.bytes.length;
  }

  /** First position that takes a character. */
  get first(): number {
    return this.mode === 'bracketed' ? 1 : 0;
  }

  /** How many double-byte characters a pairs or bracketed field holds. */
  get capacity(): number {
    return Math.floor((this.size - (this.mode === 'bracketed' ? 2 : 0)) / 2);
  }

  private parse(): boolean {
    const b = this.bytes;
    const n = b.length;
    if (this.mode !== 'mixed') {
      const from = this.first;
      let end = from + this.capacity * 2;
      if (this.mode === 'bracketed') {
        // The data ends at the SI when the host wrote it before the last position.
        for (let i = from; i < end; i++) {
          if (b[i] === SI && (i - from) % 2 === 0) {
            end = i;
            break;
          }
        }
      }
      for (let i = from; i + 1 < end; i += 2) {
        this.at.push(i);
        this.items.push(dbcsPair(b[i] as number, b[i + 1] as number));
      }
      this.trim(isNullItem);
      return true;
    }
    let double = false;
    let i = 0;
    while (i < n) {
      const x = b[i] as number;
      if (x === SO) {
        this.shifts.set(i, 'shiftOut');
        double = true;
        i += 1;
      } else if (x === SI) {
        this.shifts.set(i, 'shiftIn');
        double = false;
        i += 1;
      } else if (double) {
        const y = b[i + 1];
        if (x === NULL && (y === undefined || y === NULL || y === SI)) {
          // Nulls after an unclosed run: the end of the data.
          if (y === SI) {
            i += 1;
            continue;
          }
          break;
        }
        if (y === undefined || y === SO || y === SI) return false;
        this.at.push(i);
        this.items.push(dbcsPair(x, y));
        i += 2;
      } else {
        this.at.push(i);
        this.items.push(dbcsSingle(x));
        i += 1;
      }
    }
    this.trim(isNullItem);
    return true;
  }

  private trim(drop: (it: DbcsItem) => boolean): void {
    while (this.items.length > 0 && drop(this.items[this.items.length - 1] as DbcsItem)) {
      this.items.pop();
      this.at.pop();
    }
  }

  /** The item index a field position stands for, and what the position is. */
  locate(offset: number): { pos: number; where: DbcsWhere; pad: number } {
    const shift = this.shifts.get(offset);
    let pos = 0;
    while (pos < this.items.length && (this.at[pos] as number) + ((this.items[pos] as DbcsItem).d ? 2 : 1) <= offset) pos++;
    if (this.mode !== 'mixed') {
      if (this.mode === 'bracketed' && offset <= 0) return { pos: 0, where: 'shiftOut', pad: 0 };
      const slot = Math.max(0, Math.floor((offset - this.first) / 2));
      if (this.mode === 'bracketed' && offset >= this.size - 1) return { pos: this.items.length, where: 'shiftIn', pad: 0 };
      if (slot < this.items.length) return { pos: slot, where: 'item', pad: 0 };
      return { pos: this.items.length, where: 'free', pad: Math.min(slot, this.capacity - 1) - this.items.length };
    }
    if (shift) return { pos, where: shift, pad: 0 };
    if (pos < this.items.length && (this.at[pos] as number) <= offset) return { pos, where: 'item', pad: 0 };
    return { pos: this.items.length, where: 'free', pad: Math.max(0, offset - this.endOffset()) };
  }

  /** The position just after the last item (after its closing SI in a mixed field). */
  private endOffset(): number {
    if (this.items.length === 0) return this.first;
    const last = this.items.length - 1;
    const it = this.items[last] as DbcsItem;
    const after = (this.at[last] as number) + (it.d ? 2 : 1);
    return this.mode === 'mixed' && it.d ? after + 1 : after;
  }

  /**
   * Lays the items out. Returns the bytes and each item's position, or undefined when they
   * do not fit; `keep` items from the start are never given up, blank and null ones after
   * them are dropped from the end to make room.
   */
  private layout(items: DbcsItem[], keep: number): { bytes: Uint8Array; at: number[]; end: number; items: DbcsItem[] } | undefined {
    const n = this.size;
    const list = items.slice();
    for (;;) {
      const out = new Uint8Array(n);
      const at: number[] = [];
      let o = this.first;
      let fits: boolean;
      if (this.mode === 'mixed') {
        let double = false;
        for (const it of list) {
          if (it.d && !double) {
            out[o++] = SO;
            double = true;
          } else if (!it.d && double) {
            out[o++] = SI;
            double = false;
          }
          at.push(o);
          if (it.d) {
            out[o++] = it.lead;
            out[o++] = it.trail;
          } else out[o++] = it.b;
          if (o > n) break;
        }
        if (double) out[o++] = SI;
        fits = o <= n;
      } else {
        if (this.mode === 'bracketed') {
          out[0] = SO;
          out[n - 1] = SI;
        }
        for (const it of list) {
          if (!it.d) return undefined;
          at.push(o);
          out[o++] = it.lead;
          out[o++] = it.trail;
        }
        fits = list.length <= this.capacity;
      }
      if (fits) return { bytes: out, at, end: o, items: list };
      const last = list[list.length - 1];
      if (list.length <= keep || !last || !isEmptyItem(last)) return undefined;
      list.pop();
    }
  }

  private result(items: DbcsItem[], keep: number, cursorItem: number): DbcsEdit {
    const lay = this.layout(items, keep);
    if (!lay) return { ok: false, error: 'room' };
    // Trailing nulls are not data.
    let count = lay.items.length;
    while (count > keep && isNullItem(lay.items[count - 1] as DbcsItem)) count--;
    const final = count === lay.items.length ? lay : (this.layout(lay.items.slice(0, count), keep) ?? lay);
    let cursor: number;
    if (cursorItem < final.items.length) {
      cursor = final.at[cursorItem] as number;
      // In a mixed field the cursor after a double-byte character that ends its run rests on the SI.
      const before = final.items[cursorItem - 1];
      if (this.mode === 'mixed' && before?.d && !(final.items[cursorItem] as DbcsItem).d) cursor -= 1;
    } else {
      cursor = final.end;
      const last = final.items[final.items.length - 1];
      if (this.mode === 'mixed' && last?.d) cursor -= 1;
    }
    const size = this.size;
    const limit = this.mode === 'mixed' ? size : this.first + this.capacity * 2;
    const full = cursor >= limit || (this.mode === 'mixed' && final.end >= size && cursorItem >= final.items.length);
    return { ok: true, bytes: final.bytes, cursor: Math.min(cursor, size - 1), full };
  }

  /** Types one character at a field position: over the character there, or before it with `insert`. */
  type(offset: number, item: DbcsItem, insert: boolean): DbcsEdit {
    if (!this.wellFormed) return { ok: false, error: 'data' };
    if (this.mode !== 'mixed' && !item.d) return { ok: false, error: 'type' };
    const { pos, where, pad } = this.locate(offset);
    const items = this.items.slice();
    let at = pos;
    if (where === 'free') {
      // Typed beyond the text: the positions between stay empty.
      for (let i = 0; i < pad; i++) items.push(this.mode === 'mixed' ? dbcsSingle(NULL) : dbcsPair(NULL, NULL));
      at = items.length;
      items.push(item);
    } else if (this.mode === 'mixed' && where === 'shiftIn' && item.d) {
      // On the SI of a run: the run grows.
      items.splice(pos, 0, item);
      if (!insert) this.overwrite(items, pos);
    } else if (this.mode === 'mixed' && where === 'shiftOut' && !item.d) {
      // On the SO of a run: single-byte text goes in front of the run.
      items.splice(pos, 0, item);
    } else if (insert || pos >= items.length) {
      items.splice(pos, 0, item);
    } else {
      items[pos] = item;
      this.overwrite(items, pos);
    }
    return this.result(items, at + 1, at + 1);
  }

  /** The positions a list of items takes in a mixed field, shift bytes included. */
  private span(items: DbcsItem[]): number {
    let n = 0;
    let double = false;
    for (const it of items) {
      if (it.d !== double) n += 1;
      double = it.d;
      n += it.d ? 2 : 1;
    }
    return double ? n + 1 : n;
  }

  /**
   * Replace mode in a mixed field: a double-byte character typed over single-byte text takes
   * more positions than the character it replaces (SO and SI as well as its two bytes). It is
   * typed over the single-byte characters that follow, as IBM's clients do, so the text does
   * not grow: they go, one by one, until the text is as long as it was. A double-byte
   * character that follows is never given up; the text then grows by what is missing, where
   * the field has the room.
   */
  private overwrite(items: DbcsItem[], at: number): void {
    if (this.mode !== 'mixed' || !(items[at] as DbcsItem).d) return;
    const was = this.span(this.items);
    while (items.length > at + 1 && !(items[at + 1] as DbcsItem).d && this.span(items) > was) items.splice(at + 1, 1);
  }

  /** Delete: the character at the position goes, what follows moves up. */
  delete(offset: number): DbcsEdit {
    if (!this.wellFormed) return { ok: false, error: 'data' };
    const { pos } = this.locate(offset);
    const items = this.items.slice();
    if (pos < items.length) items.splice(pos, 1);
    return this.result(items, 0, pos);
  }

  /** Backspace: the character before the position goes. Undefined when there is none. */
  backspace(offset: number): DbcsEdit | undefined {
    if (!this.wellFormed) return { ok: false, error: 'data' };
    const { pos, where } = this.locate(offset);
    if (where === 'free' && pos === this.items.length && offset > this.endOffset()) {
      // In the empty part: only the cursor steps back.
      return { ok: true, bytes: Uint8Array.from(this.bytes as ArrayLike<number>), cursor: Math.max(this.first, offset - (this.mode === 'mixed' ? 1 : 2)), full: false };
    }
    if (pos === 0) return undefined;
    const items = this.items.slice();
    items.splice(pos - 1, 1);
    return this.result(items, 0, pos - 1);
  }

  /** Erase to the end of the field from a position (Erase EOF, Field Exit). */
  truncate(offset: number): DbcsEdit {
    if (!this.wellFormed) return { ok: false, error: 'data' };
    const { pos } = this.locate(offset);
    return this.result(this.items.slice(0, pos), 0, pos);
  }

  /** The position after the last character (End of Field). */
  end(): number {
    const r = this.result(this.items.slice(), this.items.length, this.items.length);
    return r.ok ? r.cursor : this.first;
  }
}

/** The bytes of an empty DBCS-only or either field that takes double-byte characters: SO first, SI last. */
export function bracketedEmpty(size: number): Uint8Array {
  const out = new Uint8Array(size);
  out[0] = SO;
  out[size - 1] = SI;
  return out;
}
