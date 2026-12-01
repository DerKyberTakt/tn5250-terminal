import { describe, expect, it } from 'vitest';
import { MAX_RECORD_BYTES, MAX_SUBNEGOTIATION_BYTES, TelnetSession, environmentValue } from '../../src/engine/telnet';
import { dbcsEnvironment } from '../../src/engine/dbcs';

const IAC = 255;
const SB = 250;
const SE = 240;
const EOR = 239;

function make() {
  const sent: number[][] = [];
  const records: Uint8Array[] = [];
  const errors: Error[] = [];
  const t = new TelnetSession(
    { terminalType: 'IBM-3179-2' },
    { send: (b) => sent.push([...b]), record: (r) => records.push(r), error: (e) => errors.push(e) },
  );
  return { t, sent, records, errors };
}

describe('TelnetSession limits', () => {
  it('answers a terminal-type SEND split across feeds at every byte boundary', () => {
    const frame = [IAC, SB, 24, 1, IAC, SE];
    for (let cut = 1; cut < frame.length; cut++) {
      const { t, sent, errors } = make();
      t.feed(Uint8Array.from(frame.slice(0, cut)));
      t.feed(Uint8Array.from(frame.slice(cut)));
      expect(errors).toEqual([]);
      expect(sent).toHaveLength(1);
    }
  });

  it('fails the session on an unterminated subnegotiation instead of buffering it', () => {
    const { t, sent, errors } = make();
    t.feed(Uint8Array.from([IAC, SB, 24]));
    const chunk = new Uint8Array(1000).fill(65);
    for (let i = 0; i < 3; i++) t.feed(chunk);
    expect(errors).toHaveLength(1);
    expect(errors[0]?.message).toMatch(/subnegotiation/);
    expect(MAX_SUBNEGOTIATION_BYTES).toBeLessThan(3003);
    // Dead: later bytes are ignored, nothing more is sent.
    t.feed(Uint8Array.from([IAC, SB, 24, 1, IAC, SE]));
    expect(sent).toEqual([]);
    expect(errors).toHaveLength(1);
  });

  it('does not rescan an open subnegotiation on every feed (linear time)', () => {
    const { t, errors } = make();
    t.feed(Uint8Array.from([IAC, SB, 24]));
    const start = Date.now();
    for (let i = 0; i < 200; i++) t.feed(new Uint8Array(4).fill(65));
    expect(Date.now() - start).toBeLessThan(500);
    expect(errors).toEqual([]);
  });

  it('fails the session when a record grows past the limit without IAC EOR, even in one huge chunk', () => {
    const { t, records, errors } = make();
    t.feed(new Uint8Array(MAX_RECORD_BYTES + 5000).fill(1));
    expect(errors).toHaveLength(1);
    expect(errors[0]?.message).toMatch(/record/);
    expect(records).toEqual([]);
  });

  it('still delivers records of normal size', () => {
    const { t, records, errors } = make();
    t.feed(Uint8Array.from([1, 2, IAC, IAC, 3, IAC, EOR]));
    expect(errors).toEqual([]);
    expect([...(records[0] ?? [])]).toEqual([1, 2, IAC, 3]);
  });
});

describe('TelnetSession Kerberos sign-on (IBMTICKET)', () => {
  const ascii = (s: string): number[] => Array.from(s, (c) => c.charCodeAt(0));
  const SEND = [IAC, SB, 39, 1, 3, ...ascii('IBMRSEED'), 0x7d, 0x3e, 0x48, 0x8f, 0x18, 0x08, 0x04, 0x04, 0, 3, IAC, SE];
  const contains = (hay: number[], needle: number[]): boolean => hay.some((_, i) => needle.every((b, k) => hay[i + k] === b));

  function withTicket(ticket?: Uint8Array) {
    const sent: Array<{ bytes: number[]; trace?: number[] }> = [];
    const t = new TelnetSession(
      { terminalType: 'IBM-3179-2', deviceName: 'userc1', kerberosTicket: ticket },
      { send: (b, tr) => sent.push({ bytes: [...b], trace: tr ? [...tr] : undefined }), record: () => undefined },
    );
    return { t, sent };
  }

  it('escapes VAR, VALUE, ESC and USERVAR with ESC and doubles IAC', () => {
    expect(environmentValue([0x60, 0, 1, 2, 3, 4, 0xff, 0x41])).toEqual([0x60, 2, 0, 2, 1, 2, 2, 2, 3, 4, 0xff, 0xff, 0x41]);
  });

  it('sends the ticket once, escaped, with IBMSENDCONFREC=YES after DEVNAME', () => {
    const ticket = Uint8Array.from([0x60, 0x82, 0x01, 0xff, 0x00, 0x6e]);
    const { t, sent } = withTicket(ticket);
    t.feed(Uint8Array.from(SEND));
    const reply = sent[0]?.bytes ?? [];
    expect(reply.slice(0, 4)).toEqual([IAC, SB, 39, 0]);
    expect(contains(reply, [3, ...ascii('DEVNAME'), 1, ...ascii('USERC1')])).toBe(true);
    expect(contains(reply, [3, ...ascii('IBMTICKET'), 1, 0x60, 0x82, 2, 0x01, 0xff, 0xff, 2, 0x00, 0x6e])).toBe(true);
    expect(contains(reply, [3, ...ascii('IBMSENDCONFREC'), 1, ...ascii('YES')])).toBe(true);
    expect(reply.slice(-2)).toEqual([IAC, SE]);
    // Another SEND on the same connection does not repeat the (one-time) ticket.
    t.feed(Uint8Array.from(SEND));
    expect(contains(sent[1]?.bytes ?? [], ascii('IBMTICKET'))).toBe(false);
  });

  it('keeps the ticket out of the trace copy', () => {
    const ticket = Uint8Array.from([0x60, 0x11, 0x22, 0x33, 0x44, 0x55]);
    const { t, sent } = withTicket(ticket);
    t.feed(Uint8Array.from(SEND));
    const trace = sent[0]?.trace ?? [];
    expect(contains(trace, [3, ...ascii('IBMTICKET'), 1, 3, ...ascii('IBMSENDCONFREC')])).toBe(true);
    expect(contains(trace, [0x11, 0x22, 0x33, 0x44, 0x55])).toBe(false);
  });

  it('sends neither variable without a ticket', () => {
    const { t, sent } = withTicket(undefined);
    t.feed(Uint8Array.from(SEND));
    expect(contains(sent[0]?.bytes ?? [], ascii('IBMTICKET'))).toBe(false);
    expect(contains(sent[0]?.bytes ?? [], ascii('IBMSENDCONFREC'))).toBe(false);
    expect(sent[0]?.trace).toBeUndefined();
  });

  it('sends the ticket in a double-byte session too, and lists each variable once without the token', () => {
    const sent: number[][] = [];
    const t = new TelnetSession(
      { terminalType: 'IBM-5555-C01', deviceName: 'userc1', dbcs: dbcsEnvironment(930), kerberosTicket: Uint8Array.from([0x60, 0x11, 0x22]) },
      { send: (b) => sent.push([...b]), record: () => undefined },
    );
    t.feed(Uint8Array.from(SEND));
    expect(contains(sent[0] ?? [], ascii('IBMIGCFEAT'))).toBe(true);
    expect(contains(sent[0] ?? [], [3, ...ascii('IBMTICKET'), 1, 0x60, 0x11, 0x22])).toBe(true);
    expect(t.announced.filter((l) => l.startsWith('NEW-ENVIRON DEVNAME'))).toHaveLength(1);
    expect(t.announced).toContain('NEW-ENVIRON IBMTICKET=(3 bytes, not shown)');
    expect(t.announced).toContain('NEW-ENVIRON IBMSENDCONFREC=YES');
  });
});
