/**
 * Grid lines of a double-byte display (DDS GRDRCD with GRDLIN, GRDBOX, GRDATR, GRDCLR): ruled
 * lines on the borders of character positions, kept apart from the characters.
 *
 * The host sends them only to a display whose Query reply says it has a grid line buffer.
 * The layouts below were read from what a real system sent for a display file whose keywords
 * were known (IBM i 7.5, 2026-12-08), together with the field names of the Wireshark TN5250
 * dissector and IBM's DDS reference:
 *
 * Draw/Erase Grid Lines, structured field class X'D9' type X'60', after class and type:
 *   partition, flags (X'80' = clear the whole buffer first), reserved, flags, reserved, and,
 *   when the field is long enough, the default colour and the default line type; then one
 *   minor structure of 11 bytes per line or box: length (X'0B'), type, flags, row, column,
 *   horizontal length, vertical length, colour, line type, and two numbers: repeat count and
 *   interval for a line, the spacing of the horizontal and of the vertical rules for a box.
 *   Rows and columns count from 1; colour and line type X'FF' = the default.
 *   Types: 0 line on the upper border, 1 lower, 2 left, 3 right, 4 plain box, 5 box with
 *   horizontal rules, 6 with vertical rules, 7 with both.
 * Clear Grid Line Buffer, type X'61': partition, two reserved bytes, row, column, width, height.
 *   The flags of a minor structure: X'00' draws it, X'80' takes it away again (DDS *CONTROL -1).
 */

export const GRID_UPPER = 0;
export const GRID_LOWER = 1;
export const GRID_LEFT = 2;
export const GRID_RIGHT = 3;
export type GridSide = 0 | 1 | 2 | 3;

/** Line types as the host sends them (DDS *LINTYP). */
export const GRID_SOLID = 0x00;
export const GRID_THICK = 0x01;
export const GRID_DOUBLE = 0x02;
export const GRID_DOTTED = 0x03;
export const GRID_DASHED = 0x08;
export const GRID_THICK_DASHED = 0x09;
export const GRID_DOUBLE_DASHED = 0x0a;

/** Colours as the host sends them (DDS *COLOR): 1 blue, 2 green, 3 cyan, 4 red, 5 violet, 6 yellow, 7 white, 8 grey, 9-15 the light ones, 16 black. */
export const GRID_WHITE = 0x07;

/** A straight piece of grid line: `length` positions along one border, from (row, col), both from 0. */
export interface GridRun {
  side: GridSide;
  row: number;
  col: number;
  length: number;
  color: number;
  style: number;
}

export class GridBuffer {
  /** (row * cols + col) * 4 + side -> colour * 256 + line type. */
  private readonly edges = new Map<number, number>();

  constructor(
    private rows = 24,
    private cols = 80,
  ) {}

  /** Another screen size empties the buffer; the same size leaves it as it is. */
  resize(rows: number, cols: number): void {
    if (rows === this.rows && cols === this.cols) return;
    this.rows = rows;
    this.cols = cols;
    this.edges.clear();
  }

  get empty(): boolean {
    return this.edges.size === 0;
  }

  clear(): void {
    this.edges.clear();
  }

  private put(row: number, col: number, side: GridSide, value: number | undefined): void {
    if (row < 0 || col < 0 || row >= this.rows || col >= this.cols) return;
    const key = (row * this.cols + col) * 4 + side;
    if (value === undefined) this.edges.delete(key);
    else this.edges.set(key, value);
  }

  private horizontal(row: number, col: number, length: number, side: GridSide, value: number | undefined): void {
    for (let c = col; c < col + length; c++) this.put(row, c, side, value);
  }

  private vertical(row: number, col: number, length: number, side: GridSide, value: number | undefined): void {
    for (let r = row; r < row + length; r++) this.put(r, col, side, value);
  }

  /** Draw/Erase Grid Lines: the structured field's bytes after class and type. */
  draw(data: Uint8Array): void {
    if (((data[1] ?? 0) & 0x80) !== 0) this.edges.clear();
    const defaultColor = data.length >= 7 && data[5] !== 0xff ? (data[5] as number) : GRID_WHITE;
    const defaultStyle = data.length >= 7 && data[6] !== 0xff ? (data[6] as number) : GRID_SOLID;
    let i = 7;
    while (i + 1 < data.length) {
      const len = data[i] as number;
      if (len < 11 || i + len > data.length) break;
      const type = data[i + 1] as number;
      const erase = ((data[i + 2] as number) & 0x80) !== 0;
      const row = (data[i + 3] as number) - 1;
      const col = (data[i + 4] as number) - 1;
      const width = data[i + 5] as number;
      const height = data[i + 6] as number;
      const color = data[i + 7] === 0xff ? defaultColor : (data[i + 7] as number);
      const style = data[i + 8] === 0xff ? defaultStyle : (data[i + 8] as number);
      const a = Math.max(1, data[i + 9] as number);
      const b = Math.max(1, data[i + 10] as number);
      const value = erase ? undefined : color * 256 + style;
      switch (type) {
        case 0x00:
        case 0x01:
          // A horizontal line, `a` times, `b` rows apart.
          for (let n = 0; n < a; n++) this.horizontal(row + n * b, col, width, type === 0 ? GRID_UPPER : GRID_LOWER, value);
          break;
        case 0x02:
        case 0x03:
          // A vertical line, `a` times, `b` columns apart.
          for (let n = 0; n < a; n++) this.vertical(row, col + n * b, height, type === 2 ? GRID_LEFT : GRID_RIGHT, value);
          break;
        case 0x04:
        case 0x05:
        case 0x06:
        case 0x07:
          if (width > 0 && height > 0) {
            this.horizontal(row, col, width, GRID_UPPER, value);
            this.horizontal(row + height - 1, col, width, GRID_LOWER, value);
            this.vertical(row, col, height, GRID_LEFT, value);
            this.vertical(row, col + width - 1, height, GRID_RIGHT, value);
            // Rules inside the box: a horizontal one every `a` rows, a vertical one every `b` columns.
            if (type === 0x05 || type === 0x07) for (let r = row + a; r < row + height; r += a) this.horizontal(r, col, width, GRID_UPPER, value);
            if (type === 0x06 || type === 0x07) for (let c = col + b; c < col + width; c += b) this.vertical(row, c, height, GRID_LEFT, value);
          }
          break;
        default:
          break;
      }
      i += len;
    }
  }

  /** Clear Grid Line Buffer: the structured field's bytes after class and type. A rectangle of no size clears everything. */
  clearArea(data: Uint8Array): void {
    const row = (data[3] ?? 0) - 1;
    const col = (data[4] ?? 0) - 1;
    const width = data[5] ?? 0;
    const height = data[6] ?? 0;
    if (data.length < 7 || width === 0 || height === 0) {
      this.edges.clear();
      return;
    }
    for (let r = row; r < row + height; r++) for (let c = col; c < col + width; c++) for (const side of [0, 1, 2, 3] as const) this.put(r, c, side, undefined);
  }

  /** The buffer as straight runs, for drawing: neighbouring positions with the same border, colour and line type are one run. */
  runs(): GridRun[] {
    const out: GridRun[] = [];
    const keys = Array.from(this.edges.keys()).sort((x, y) => x - y);
    const done = new Set<number>();
    for (const key of keys) {
      if (done.has(key)) continue;
      const side = (key % 4) as GridSide;
      const cell = (key - side) / 4;
      const row = Math.floor(cell / this.cols);
      const col = cell % this.cols;
      const value = this.edges.get(key) as number;
      const along = side === GRID_UPPER || side === GRID_LOWER;
      let length = 1;
      for (;;) {
        const r = along ? row : row + length;
        const c = along ? col + length : col;
        if (r >= this.rows || c >= this.cols) break;
        const next = (r * this.cols + c) * 4 + side;
        if (this.edges.get(next) !== value) break;
        done.add(next);
        length++;
      }
      out.push({ side, row, col, length, color: value >> 8, style: value & 0xff });
    }
    return out;
  }

  /**
   * The structured fields (class X'D9' onward) that put this buffer on a display again, for
   * Save Screen: a clear, then the runs as lines.
   */
  encode(): Uint8Array[] {
    if (this.empty) return [];
    const minors: number[] = [];
    for (const r of this.runs()) {
      const along = r.side === GRID_UPPER || r.side === GRID_LOWER;
      minors.push(0x0b, r.side, 0x00, r.row + 1, r.col + 1, along ? r.length : 0, along ? 0 : r.length, r.color, r.style, 0x01, 0x01);
    }
    const out: Uint8Array[] = [Uint8Array.from([0xd9, 0x60, 0x01, 0x80, 0x00, 0x00, 0x00])];
    // A structured field holds at most a 16-bit length: 500 runs a field.
    for (let i = 0; i < minors.length; i += 11 * 500) {
      out.push(Uint8Array.from([0xd9, 0x60, 0x01, 0x20, 0x00, 0x20, 0x00, GRID_WHITE, GRID_SOLID, ...minors.slice(i, i + 11 * 500)]));
    }
    return out;
  }
}
