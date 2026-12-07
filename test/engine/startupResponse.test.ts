import { describe, expect, it } from 'vitest';
import { describeStartupResponse, isStartupResponse, parseStartupResponse } from '../../src/engine/startupResponse';
import { Session5250 } from '../../src/engine/session';
import type { StartupResponse } from '../../src/engine/startupResponse';

const hex = (s: string): Uint8Array => Uint8Array.from(s.match(/../g)!.map((h) => parseInt(h, 16)));

/** RFC 4777 figures 1 and 2: 0x49 bytes, the response code at offset 16. */
const record = (code: string): Uint8Array => {
  const head = hex(`004912A090000560060020C0003D0000${code}E3C1D9C7C5E34040D7C3D7D9C9D5E3C5D940`);
  const out = new Uint8Array(0x49);
  out.set(head);
  return out;
};

describe('Startup Response Record', () => {
  it('reads the success example of RFC 4777', () => {
    expect(parseStartupResponse(record('C9F9F0F2'))).toEqual({ code: 'I902', system: 'TARGET', device: 'PCPRINTER', ok: true });
  });

  it('reads an error code and does not count it as success', () => {
    expect(parseStartupResponse(record('F8F9F0F2'))).toMatchObject({ code: '8902', ok: false });
    expect(parseStartupResponse(record('F8F9F3F7'))?.code).toBe('8937');
    expect(parseStartupResponse(record('C9F9F0F6'))).toMatchObject({ code: 'I906', ok: true });
  });

  it('leaves 5250 data stream records alone', () => {
    const data = hex('000A12A00000040000030000');
    expect(isStartupResponse(data)).toBe(false);
    expect(parseStartupResponse(data)).toBeUndefined();
  });

  it('describes the codes', () => {
    expect(describeStartupResponse('I902')).toBe('session started');
    expect(describeStartupResponse('8940')).toMatch(/QAUTOVRT/);
    expect(describeStartupResponse('XXXX')).toMatch(/RFC 4777/);
  });

  it('reaches the session as an event, not as a screen, and names the workstation', () => {
    const seen: StartupResponse[] = [];
    let updates = 0;
    const s = new Session5250({ kerberosTicket: Uint8Array.from([0x60, 1, 2, 3]) }, { send: () => undefined, update: () => (updates += 1), startupResponse: (r) => seen.push(r) });
    s.feed(Uint8Array.from([...record('C9F9F0F2'), 0xff, 0xef]));
    expect(seen.map((r) => r.code)).toEqual(['I902']);
    expect(updates).toBe(0);
    expect(s.deviceName).toBe('PCPRINTER');
  });

  it('is not looked for in a session without a Kerberos ticket: its records are read as before', () => {
    const seen: StartupResponse[] = [];
    const s = new Session5250({ deviceName: 'MYDEV' }, { send: () => undefined, error: () => undefined, startupResponse: (r) => seen.push(r) });
    s.feed(Uint8Array.from([...record('C9F9F0F2'), 0xff, 0xef]));
    expect(seen).toEqual([]);
    expect(s.deviceName).toBe('MYDEV');
  });
});
