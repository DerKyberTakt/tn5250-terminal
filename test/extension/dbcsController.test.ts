import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { ConnectionEvents, ConnectOptions, Transport } from '../../src/extension/connection';
import type { DbcsTables } from '../../src/engine/dbcs';
import type { ConnectionStatus } from '../../src/shared/protocol';
import * as cp930 from '../../src/engine/dbcs/cp930.generated';
import * as cp937 from '../../src/engine/dbcs/cp937.generated';
import { loadDbcsTables } from '../../src/extension/dbcsLoader';
import { SessionController } from '../../src/extension/sessionController';
import { SETTINGS_DEFAULTS, type TerminalSettings } from '../../src/shared/settings';
import { bytesToHex, hexToBytes } from '../helpers/fixture';
import { readUcmFixture } from '../helpers/ucm';

class Fake implements Transport {
  writes: Uint8Array[] = [];
  open = true;
  constructor(readonly events: ConnectionEvents) {}
  connect(_o: ConnectOptions): Promise<void> {
    return Promise.resolve();
  }
  write(bytes: Uint8Array): void {
    this.writes.push(bytes);
  }
  close(): void {}
}

const frame = (hex: string): Uint8Array => {
  const payload = hexToBytes(hex);
  const total = 10 + payload.length;
  return Uint8Array.from([(total >> 8) & 0xff, total & 0xff, 0x12, 0xa0, 0, 0, 4, 0, 0, 0x03, ...payload, 0xff, 0xef]);
};

function harness(overrides: Partial<TerminalSettings>, tables?: () => DbcsTables) {
  vi.useRealTimers();
  const profile: TerminalSettings = { ...SETTINGS_DEFAULTS, host: 'pub400.com', port: 23, ...overrides };
  const statuses: Array<{ status: ConnectionStatus; detail: string }> = [];
  let transport: Fake | undefined;
  const controller = new SessionController(
    profile,
    {
      screen: () => undefined,
      status: (status, detail) => statuses.push({ status, detail }),
      alarm: () => undefined,
      log: () => undefined,
      dbcsTables: tables ? () => tables() : undefined,
    },
    (events) => {
      transport = new Fake(events);
      return transport;
    },
  );
  return { controller, statuses, transport: () => transport as Fake };
}

describe('SessionController double-byte beta', () => {
  it('negotiates IBM-5555-C01 with the language, shows a double-byte screen and saves a whole trace', async () => {
    const h = harness({ dbcs: true, dbcsCodePage: 930, screenSize: '27x132', deviceName: 'DBCS1' }, () => cp930);
    await h.controller.connect();
    const t = h.transport();
    const IAC = 255;
    const SB = 250;
    const SE = 240;
    t.events.data(Uint8Array.from([IAC, 253, 24, IAC, 253, 39, IAC, SB, 24, 1, IAC, SE, IAC, SB, 39, 1, IAC, SE]));
    // A screen: SO, a Japanese character, SI.
    const ri = readUcmFixture(930).find((e) => e.flag === 0 && e.code === 0x65e5);
    const bytes = bytesToHex([0x0e, ...(ri?.bytes ?? []), 0x0f]);
    t.events.data(frame('04110000' + '110101' + bytes + '04520000'));
    await new Promise((r) => setTimeout(r, 0));
    const trace = h.controller.exportTrace() as {
      term: string;
      negotiated: string[];
      records: number;
      dbcs?: { codePage: number };
      events: Array<{ dir: string; hex: string }>;
    };
    expect(trace.term).toBe('IBM-5555-C01');
    expect(trace.negotiated).toEqual(expect.arrayContaining(['TERMINAL-TYPE IBM-5555-C01', 'NEW-ENVIRON IBMIGCFEAT=2424J0', 'NEW-ENVIRON KBDTYPE=JKB', 'NEW-ENVIRON CODEPAGE=290', 'NEW-ENVIRON CHARSET=1172']));
    expect(trace.dbcs?.codePage).toBe(930);
    expect(trace.records).toBe(1);
    // every byte of the exchange is in the trace: the host's negotiation, our answers, the record
    const inbound = trace.events.filter((e) => e.dir === 'in').map((e) => e.hex).join('');
    expect(inbound).toContain(bytes);
    expect(trace.events.filter((e) => e.dir === 'out').length).toBeGreaterThanOrEqual(3);
    // and the 5555 type, in ASCII, is in what we sent
    const out = trace.events.filter((e) => e.dir === 'out').map((e) => e.hex).join('');
    expect(out).toContain(bytesToHex(Array.from('IBM-5555-C01', (c) => c.charCodeAt(0))));
  });

  it('a double-byte trace is not cut at the normal limit', async () => {
    const h = harness({ dbcs: true, dbcsCodePage: 937 }, () => cp937);
    await h.controller.connect();
    for (let i = 0; i < 6000; i++) h.transport().events.data(Uint8Array.from([255, 241]));
    const trace = h.controller.exportTrace() as { events: unknown[] };
    expect(trace.events.length).toBeGreaterThan(5000);
  });

  it('says so and stays disconnected when the tables cannot be loaded', async () => {
    const h = harness({ dbcs: true, dbcsCodePage: 933 }, () => {
      throw new Error('no such file');
    });
    await h.controller.connect();
    expect(h.statuses[h.statuses.length - 1]?.status).toBe('disconnected');
    expect(h.statuses[h.statuses.length - 1]?.detail).toContain('Double-byte display (beta)');
  });

  it('with the beta off the session is the single-byte one and the tables are never asked for', async () => {
    let asked = 0;
    const h = harness({ dbcs: false, screenSize: '27x132' }, () => {
      asked += 1;
      return cp930;
    });
    await h.controller.connect();
    h.transport().events.data(Uint8Array.from([255, 253, 24, 255, 250, 24, 1, 255, 240]));
    expect(asked).toBe(0);
    expect((h.controller.exportTrace() as { term: string }).term).toBe('IBM-3477-FC');
  });

  const built = existsSync(join(__dirname, '..', '..', 'dist', 'dbcs', 'cp930.js'));
  it.skipIf(!built)('the loader reads the page built into dist/dbcs', () => {
    const t = loadDbcsTables(930, join(__dirname, '..', '..', 'dist', 'dbcs'));
    expect(t.sb.length).toBe(256);
    expect(t.db[0x40]?.charAt(0)).toBe('　');
  });
});
