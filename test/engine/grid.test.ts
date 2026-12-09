import { describe, expect, it } from 'vitest';
import { GRID_LEFT, GRID_LOWER, GRID_RIGHT, GRID_UPPER, GridBuffer, type GridRun } from '../../src/engine/grid';
import { Session5250 } from '../../src/engine/session';
import * as cp939 from '../../src/engine/dbcs/cp939.generated';

const bytes = (text: string): Uint8Array => Uint8Array.from(text.trim().split(/\s+/).map((x) => parseInt(x, 16)));

/**
 * What an IBM i 7.5 host sent for a display file with known keywords (structured field bytes
 * after class X'D9' and the type). G1: GRDATR((*COLOR GRN)), two GRDLIN ... (*TYPE LEFT) of
 * 16 rows at columns 2 and 80 from row 5, and seven GRDLIN ... (*TYPE UPPER) of 78 columns
 * from column 2 at rows 5, 6, 9, 12, 15, 18 and 21.
 */
const G1 = bytes(`01 20 00 20 00 02 00
  0b 02 00 05 02 00 10 ff ff 01 01  0b 02 00 05 50 00 10 ff ff 01 01
  0b 00 00 05 02 4e 00 ff ff 01 01  0b 00 00 06 02 4e 00 ff ff 01 01  0b 00 00 09 02 4e 00 ff ff 01 01
  0b 00 00 0c 02 4e 00 ff ff 01 01  0b 00 00 0f 02 4e 00 ff ff 01 01  0b 00 00 12 02 4e 00 ff ff 01 01
  0b 00 00 15 02 4e 00 ff ff 01 01`);
/**
 * G2: GRDBOX (03 10 04 20) PLAIN RED DBL; (08 10 06 30) HRZVRT 2 5 BLU; (08 45 06 30) HRZ 3
 * YLW DSH; (15 45 06 30) VRT 10 GRN DOT; GRDLIN (16 05 30) LOWER RED THK; (18 05 04) RIGHT
 * WHT; (20 05 20) UPPER 2 3.
 */
const G2 = bytes(`01 20 00 20 00 07 00
  0b 04 00 03 0a 14 04 04 02 01 01  0b 07 00 08 0a 1e 06 01 ff 02 05  0b 05 00 08 2d 1e 06 06 08 03 01
  0b 06 00 0f 2d 1e 06 02 03 01 0a  0b 01 00 10 05 1e 00 04 01 01 01  0b 03 00 12 05 00 04 07 ff 01 01
  0b 00 00 14 05 14 00 ff ff 02 03`);
/** GRDCLR with no values, and the clear the host sends ahead of the first grid record. */
const CLEAR_ALL = bytes('01 a0 00 20 00 07 00');
const CLEAR_FIRST = bytes('01 80 00 00 00');
/** GRDCLR((*POS (03 10 04 20))) as structured field type X'61'. */
const CLEAR_RECT = bytes('01 00 00 03 0a 14 04');

const find = (runs: GridRun[], side: number, row: number, col: number): GridRun | undefined => runs.find((r) => r.side === side && r.row === row - 1 && r.col === col - 1);

describe('grid lines: what the host sends for GRDLIN', () => {
  it('the tester screen: two vertical lines of 16 rows and seven horizontal ones of 78 columns, in the default colour of the record', () => {
    const g = new GridBuffer(24, 80);
    g.draw(G1);
    const runs = g.runs();
    expect(runs.length).toBe(9);
    expect(find(runs, GRID_LEFT, 5, 2)).toEqual({ side: GRID_LEFT, row: 4, col: 1, length: 16, color: 0x02, style: 0x00 });
    expect(find(runs, GRID_LEFT, 5, 80)?.length).toBe(16);
    for (const row of [5, 6, 9, 12, 15, 18, 21]) expect(find(runs, GRID_UPPER, row, 2)).toEqual({ side: GRID_UPPER, row: row - 1, col: 1, length: 78, color: 0x02, style: 0x00 });
  });

  it('lower and right lines, colour and line type of their own, and a line repeated twice three rows apart', () => {
    const g = new GridBuffer(24, 80);
    g.draw(G2);
    const runs = g.runs();
    expect(find(runs, GRID_LOWER, 16, 5)).toEqual({ side: GRID_LOWER, row: 15, col: 4, length: 30, color: 0x04, style: 0x01 });
    expect(find(runs, GRID_RIGHT, 18, 5)).toEqual({ side: GRID_RIGHT, row: 17, col: 4, length: 4, color: 0x07, style: 0x00 });
    expect(find(runs, GRID_UPPER, 20, 5)?.length).toBe(20);
    expect(find(runs, GRID_UPPER, 23, 5)?.length).toBe(20);
    expect(find(runs, GRID_UPPER, 21, 5)).toBeUndefined();
  });
});

describe('grid lines: what the host sends for GRDBOX', () => {
  const g = new GridBuffer(24, 80);
  g.draw(G2);
  const runs = g.runs();

  it('a plain box of 4 rows and 20 columns: red, double', () => {
    expect(find(runs, GRID_UPPER, 3, 10)).toEqual({ side: GRID_UPPER, row: 2, col: 9, length: 20, color: 0x04, style: 0x02 });
    expect(find(runs, GRID_LOWER, 6, 10)?.length).toBe(20);
    expect(find(runs, GRID_LEFT, 3, 10)?.length).toBe(4);
    expect(find(runs, GRID_RIGHT, 3, 29)?.length).toBe(4);
  });

  it('a box ruled both ways: a horizontal rule every 2 rows and a vertical one every 5 columns', () => {
    expect(find(runs, GRID_UPPER, 8, 10)?.color).toBe(0x01);
    for (const row of [10, 12]) expect(find(runs, GRID_UPPER, row, 10)?.length).toBe(30);
    expect(find(runs, GRID_UPPER, 14, 10)).toBeUndefined();
    for (const col of [15, 20, 25, 30, 35]) expect(find(runs, GRID_LEFT, 8, col)?.length).toBe(6);
    expect(find(runs, GRID_LEFT, 8, 40)).toBeUndefined();
  });

  it('a box with horizontal rules only (every 3 rows, dashed) and one with vertical rules only (every 10 columns, dotted)', () => {
    expect(find(runs, GRID_UPPER, 11, 45)).toEqual({ side: GRID_UPPER, row: 10, col: 44, length: 30, color: 0x06, style: 0x08 });
    expect(find(runs, GRID_LEFT, 8, 50)).toBeUndefined();
    for (const col of [55, 65]) expect(find(runs, GRID_LEFT, 15, col)).toEqual({ side: GRID_LEFT, row: 14, col: col - 1, length: 6, color: 0x02, style: 0x03 });
    expect(find(runs, GRID_UPPER, 18, 45)).toBeUndefined();
  });
});

describe('grid lines: clearing', () => {
  it('GRDCLR clears everything; the clear the host sends first does too', () => {
    for (const clear of [CLEAR_ALL, CLEAR_FIRST]) {
      const g = new GridBuffer(24, 80);
      g.draw(G1);
      g.draw(clear);
      expect(g.empty).toBe(true);
    }
  });

  it('GRDCLR with a rectangle takes the lines of those positions and leaves the others', () => {
    const g = new GridBuffer(24, 80);
    g.draw(G2);
    const before = g.runs().length;
    g.clearArea(CLEAR_RECT);
    const runs = g.runs();
    expect(find(runs, GRID_UPPER, 3, 10)).toBeUndefined();
    expect(find(runs, GRID_LEFT, 3, 10)).toBeUndefined();
    expect(find(runs, GRID_UPPER, 8, 10)?.length).toBe(30);
    expect(runs.length).toBe(before - 4);
  });

  it('a line with the erase flag takes its positions out again', () => {
    const g = new GridBuffer(24, 80);
    g.draw(G1);
    g.draw(bytes('01 20 00 20 00 02 00  0b 00 80 06 02 4e 00 ff ff 01 01'));
    expect(find(g.runs(), GRID_UPPER, 6, 2)).toBeUndefined();
    expect(g.runs().length).toBe(8);
  });

  it('lines that run past the screen are cut at its edge', () => {
    const g = new GridBuffer(24, 80);
    g.draw(bytes('01 20 00 20 00 07 00  0b 00 00 18 46 4e 00 ff ff 01 01'));
    expect(g.runs()).toEqual([{ side: GRID_UPPER, row: 23, col: 69, length: 11, color: 0x07, style: 0x00 }]);
  });
});

describe('grid lines in a session', () => {
  const session = (): Session5250 => new Session5250({ codePage: 939, dbcs: cp939 }, { send: () => undefined });
  const wdsf = (type: number, body: Uint8Array): number[] => [0x15, ((body.length + 4) >> 8) & 0xff, (body.length + 4) & 0xff, 0xd9, type, ...body];
  const wtd = (...orders: number[][]): Uint8Array => Uint8Array.from([0x04, 0x11, 0x00, 0x20, ...orders.flat()]);

  it('a Write To Display with the grid orders fills the buffer, and the snapshot carries the runs', () => {
    const s = session();
    s.processor.process(wtd(wdsf(0x60, CLEAR_FIRST), wdsf(0x60, G1)));
    expect(s.snapshot().grid?.length).toBe(9);
    s.processor.process(wtd(wdsf(0x61, CLEAR_RECT)));
    expect(s.snapshot().grid?.length).toBeGreaterThan(9);
    s.processor.process(wtd(wdsf(0x60, CLEAR_ALL)));
    expect(s.snapshot().grid).toBeUndefined();
  });

  it('Clear Unit leaves the grid lines: a host writes its grid record, then a record that clears the screen, and the lines are there', () => {
    // The order a host was seen to send for one screen: Clear Unit, the clear of the grid
    // buffer, the lines, Clear Unit again for the next record, then the text.
    const s = session();
    s.processor.process(Uint8Array.from([0x04, 0x40, ...wtd(wdsf(0x60, CLEAR_FIRST)), ...wtd(wdsf(0x60, G1)), 0x04, 0x40, ...wtd()]));
    expect(s.snapshot().grid?.length).toBe(9);
    // Leaving the screen the host clears the buffer with its own order.
    s.processor.process(Uint8Array.from([0x04, 0x40, ...wtd(wdsf(0x60, CLEAR_FIRST))]));
    expect(s.snapshot().grid).toBeUndefined();
  });

  it('a change of the screen size empties the grid buffer', () => {
    const s = session();
    s.processor.process(wtd(wdsf(0x60, G1)));
    s.processor.process(Uint8Array.from([0x04, 0x20, 0x00]));
    expect(s.snapshot().grid).toBeUndefined();
  });

  it('the Query reply of a double-byte display says: one grid line buffer, grid line orders, and the graphic data type', () => {
    const reply = session().processor.queryReply();
    expect(reply.length).toBe(67);
    expect(reply[52]).toBe(0x40);
    expect(reply[61]).toBe(0x01);
    expect(reply[62]).toBe(0x01);
    const plain = new Session5250({ codePage: 37 }, { send: () => undefined }).processor.queryReply();
    expect(plain[52]).toBe(0);
    expect(plain[61]).toBe(0);
    expect(plain[62]).toBe(0);
  });

  it('a double-byte session of 27 x 132 keeps device 5555 model C01 and says it shows both sizes', () => {
    const e = (t: string): number[] => Array.from(t, (c) => session().codePage.encode(c));
    const wide = new Session5250({ codePage: 939, dbcs: cp939, screenSize: '27x132' }, { send: () => undefined });
    const reply = wide.processor.queryReply();
    expect(wide.terminalType).toBe('IBM-5555-C01');
    expect(Array.from(reply.subarray(30, 37))).toEqual(e('5555C01'));
    expect(reply[50]).toBe(0x31);
    expect(session().processor.queryReply()[50]).toBe(0x11);
  });

  it('a saved screen brings its grid lines back when it is restored', () => {
    const s = session();
    s.processor.process(wtd(wdsf(0x60, G2)));
    const before = JSON.stringify(s.snapshot().grid);
    const saved = s.processor.process(Uint8Array.from([0x04, 0x02]))[0]?.data ?? new Uint8Array();
    s.processor.process(Uint8Array.from([0x04, 0x40, ...wtd(wdsf(0x60, CLEAR_ALL), wdsf(0x60, G1))]));
    expect(s.snapshot().grid?.length).toBe(9);
    s.processor.process(saved);
    expect(JSON.stringify(s.snapshot().grid)).toBe(before);
  });
});
