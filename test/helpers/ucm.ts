import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

/**
 * Independent reader of the ICU .ucm files kept (gzipped) in test/fixtures/ucm. It shares no
 * code with scripts/gen-codepages.mjs, so a test that compares the generated tables with it
 * checks the generator and not itself.
 *
 * A mapping line reads `<U00E9> \xC0\x5A |0`: the code point, the bytes, a fallback flag.
 * Flag 0 = round trip, 3 = byte string to character only, 1 and 2 = character to bytes only.
 */
export interface UcmEntry {
  code: number;
  bytes: number[];
  flag: number;
  /** More than one character on the line (a base character and a combining mark, JIS2004 in 1399). */
  sequence: boolean;
}

export function readUcmFixture(ccsid: number): UcmEntry[] {
  const dir = join(__dirname, '..', 'fixtures', 'ucm');
  const name = readdirSync(dir).find((n) => n.startsWith(`ibm-${ccsid}_`));
  if (!name) throw new Error(`no fixture for ${ccsid}`);
  const text = gunzipSync(readFileSync(join(dir, name))).toString('utf8');
  const out: UcmEntry[] = [];
  let inside = false;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line === 'CHARMAP') inside = true;
    else if (line === 'END CHARMAP') inside = false;
    else if (inside && line.startsWith('<U')) {
      const parts = line.split(/\s+/);
      const [head = '', byteText = '', flagText = ''] = parts;
      if (parts.length < 3) continue;
      const code = parseInt(head.slice(2, head.indexOf('>')), 16);
      const bytes = byteText
        .split('\\x')
        .filter((h) => h.length > 0)
        .map((h) => parseInt(h, 16));
      const flag = parseInt(flagText.slice(1), 10);
      out.push({ code, bytes, flag, sequence: head.indexOf('><') >= 0 });
    }
  }
  return out;
}
