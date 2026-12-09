import { CodePage } from './codepage';

/**
 * Startup Response Record (RFC 4777 section 10): the host's answer to the device
 * negotiation when the client asked for it with IBMSENDCONFREC=YES. It is a GDS record
 * with the fixed fields 90 00 05 60 06 00 after the record type, the response code in
 * EBCDIC at offset 16 (I902 = session started), then the system and device names.
 */
export interface StartupResponse {
  /** Four characters: I901, I902, I906 for success, 8902, 8937 ... for errors. */
  code: string;
  system: string;
  device: string;
  /** I901 / I902 / I906: the session goes on (I906 with the Sign On screen). */
  ok: boolean;
}

const EBCDIC = CodePage.get(37);

const text = (bytes: Uint8Array, from: number, length: number): string =>
  Array.from(bytes.subarray(from, from + length), (b) => (b < 0x40 ? ' ' : EBCDIC.decode(b))).join('').trim();

/** The record is a Startup Response Record (not a 5250 data stream record). */
export function isStartupResponse(bytes: Uint8Array): boolean {
  return bytes.length >= 20 && bytes[2] === 0x12 && bytes[3] === 0xa0 && bytes[4] === 0x90 && bytes[5] === 0x00;
}

export function parseStartupResponse(bytes: Uint8Array): StartupResponse | undefined {
  if (!isStartupResponse(bytes)) return undefined;
  const code = text(bytes, 16, 4);
  return { code, system: text(bytes, 20, 8), device: text(bytes, 28, 10), ok: /^I90[126]$/.test(code) };
}

const DESCRIPTIONS: Record<string, string> = {
  I901: 'session started (virtual device has less function than the source device)',
  I902: 'session started',
  I906: 'automatic sign-on requested but not allowed (QRMTSIGN); the Sign On screen follows',
  '2702': 'device description not found',
  '2703': 'controller description not found',
  '2777': 'damaged device description',
  '8901': 'device not varied on',
  '8902': 'device not available (workstation name in use)',
  '8903': 'device not valid for session',
  '8906': 'session initiation failed',
  '8907': 'session failure',
  '8910': 'controller not valid for session',
  '8916': 'no matching device found',
  '8917': 'not authorized to object',
  '8918': 'job canceled',
  '8920': 'object partially damaged',
  '8921': 'communications error',
  '8922': 'negative response received',
  '8923': 'start-up record built incorrectly',
  '8925': 'creation of device failed',
  '8928': 'change of device failed',
  '8929': 'vary on or vary off failed',
  '8930': 'message queue does not exist',
  '8934': 'start-up for S/36 WSF received',
  '8935': 'session rejected',
  '8936': 'security failure on session attempt',
  '8937': 'automatic sign-on rejected',
  '8940': 'automatic configuration failed or not allowed (QAUTOVRT): set a Workstation ID of an existing display device',
  I904: 'source system at incompatible release',
};

export function describeStartupResponse(code: string): string {
  return DESCRIPTIONS[code] ?? 'see RFC 4777 section 10.4';
}
