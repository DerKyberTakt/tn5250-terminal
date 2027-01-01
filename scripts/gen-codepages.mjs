// Writes the generated code page tables of the engine from IBM's mapping tables in the form
// ICU publishes them (.ucm). Nothing in a table is typed by hand.
//
// The files come from https://github.com/unicode-org/icu (icu4c/source/data/mappings) and, for
// the pages ICU itself does not build in (833, 836, 1027, 28709), from
// https://github.com/unicode-org/icu-data (charset/data/ucm). Put the files you download in
// one or two folders of their own and run, from the repository root:
//
//   node scripts/gen-codepages.mjs <folder> [<folder> ...]            single-byte tier 1 pages
//   node scripts/gen-codepages.mjs --dbcs <folder> [<folder> ...]     double-byte pages (beta)
//
// A line of a .ucm file is "<UXXXX> \xHH |f" (one byte) or "<UXXXX> \xHH\xHH |f" (two bytes).
// f = 0 is a mapping both ways, f = 3 a mapping from the bytes to the character only; both go
// into the table (the round-trip one wins when a byte string has both). A byte that has only an
// f = 3 mapping is a second place of a character (the Thai pages have a few): it is listed in
// DECODE_ONLY so that the character encodes to its own byte. f = 1 and f = 2 only say what a
// character that is not in the page falls back to and are left out. A byte the page does not
// assign holds U+001A (SUB), which the engine draws as the unprintable box.
//
// The first 25 single-byte pages (37 ... 1153) were generated earlier from the code pages
// Windows ships and stay in codepages.generated.ts, unchanged; the tier 1 pages live in
// codepages.tier1.generated.ts. test/engine/codepageTier1.test.ts compares the old pages with
// the .ucm files and lists the few positions where the two sources differ.
import fs from 'node:fs';
import path from 'node:path';

export const TIER1 = [290, 424, 833, 836, 838, 1027, 1112, 1122, 1123, 1130, 1132, 1154, 1155, 1156, 1157, 1158, 1160, 1164, 28709];

// Double-byte host code pages: the table file ICU publishes for each (the mixed page: single
// byte, SO ... SI double-byte). Names as listed in the research digest (item 6c).
export const DBCS = [
  { ccsid: 930, file: 'ibm-930_P120-1999.ucm' },
  { ccsid: 939, file: 'ibm-939_P120-1999.ucm' },
  { ccsid: 1399, file: 'ibm-1399_P110-2003.ucm' },
  { ccsid: 933, file: 'ibm-933_P110-1995.ucm' },
  { ccsid: 1364, file: 'ibm-1364_P110-2007.ucm' },
  { ccsid: 935, file: 'ibm-935_P110-1999.ucm' },
  { ccsid: 1388, file: 'ibm-1388_P100-2024.ucm' },
  { ccsid: 937, file: 'ibm-937_P110-1999.ucm' },
  { ccsid: 1371, file: 'ibm-1371_P100-1999.ucm' },
];

const MAPPING = /^<U([0-9A-Fa-f]{4,6})>((?:<U[0-9A-Fa-f]{4,6}>)*)\s+((?:\\x[0-9A-Fa-f]{2})+)\s+\|([0-3])/;

/** Reads a .ucm file: [{ code, bytes: number[], f }]. */
export function readUcm(file) {
  const out = [];
  let inMap = false;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (line === 'CHARMAP') {
      inMap = true;
      continue;
    }
    if (line === 'END CHARMAP') {
      inMap = false;
      continue;
    }
    if (!inMap) continue;
    const m = MAPPING.exec(line);
    if (!m) continue;
    const bytes = m[3].split('\\x').slice(1).map((h) => parseInt(h, 16));
    // A few entries (JIS2004 in 1399) map the bytes to a base character plus a combining one: `extra` is 1 for those.
    out.push({ code: parseInt(m[1], 16), bytes, f: Number(m[4]), extra: m[2].length > 0 ? 1 : 0 });
  }
  return out;
}

function findFile(dirs, name) {
  for (const d of dirs) {
    const p = path.join(d, name);
    if (fs.existsSync(p)) return p;
  }
  throw new Error(`${name} not found in ${dirs.join(', ')}`);
}

function findByCcsid(dirs, ccsid) {
  for (const d of dirs) {
    const hit = fs.readdirSync(d).find((n) => n.startsWith(`ibm-${ccsid}_`) && n.endsWith('.ucm'));
    if (hit) return path.join(d, hit);
  }
  throw new Error(`no .ucm file for ${ccsid} in ${dirs.join(', ')}`);
}

function sbcsTable(file) {
  const table = new Array(256).fill(null);
  const exact = new Array(256).fill(false);
  for (const { code, bytes, f, extra } of readUcm(file)) {
    if (extra) throw new Error(`${file}: a sequence in a single-byte page`);
    if (bytes.length !== 1) throw new Error(`${file}: not a single-byte page`);
    const b = bytes[0];
    if (f === 0) {
      if (exact[b]) throw new Error(`${file}: byte ${b.toString(16)} has two characters`);
      table[b] = code;
      exact[b] = true;
    } else if (f === 3 && table[b] === null) {
      table[b] = code;
    }
  }
  const second = [];
  let count = 0;
  for (let b = 0; b < 256; b++) {
    if (table[b] === null) table[b] = 0x1a;
    else {
      count++;
      if (!exact[b]) second.push(b);
    }
  }
  if (count < 128) throw new Error(`${file}: only ${count} bytes have a character`);
  return { table, count, second };
}

function lit(code) {
  if (code >= 0x20 && code < 0x7f && code !== 0x22 && code !== 0x5c) return String.fromCharCode(code);
  return `\\u${code.toString(16).padStart(4, '0')}`;
}

/** Like lit(), but writes the characters of the double-byte tables as themselves (a third of the size of the escapes). */
function litWide(code) {
  const plain = code >= 0xa0 && !(code >= 0xd800 && code <= 0xf8ff) && code !== 0x2028 && code !== 0x2029 && code < 0xfff0;
  return plain ? String.fromCharCode(code) : lit(code);
}

function writeSbcs(dirs) {
  const lines = [];
  lines.push('// Generated by scripts/gen-codepages.mjs from IBM code page tables as ICU publishes them (.ucm,');
  lines.push('// unicode-org/icu icu4c/source/data/mappings; 833, 836, 1027 and 28709 from unicode-org/icu-data');
  lines.push('// charset/data/ucm). Do not edit by hand. Each table is a 256-character string: index = EBCDIC');
  lines.push('// byte, value = Unicode character; a byte the page does not assign holds U+001A.');
  lines.push('export const TIER1_TABLES: Record<number, string> = {');
  const decodeOnly = [];
  for (const ccsid of TIER1) {
    const file = findByCcsid(dirs, ccsid);
    const { table, count, second } = sbcsTable(file);
    lines.push(`  // ${path.basename(file)}, ${count} of 256 bytes assigned`);
    lines.push(`  ${ccsid}: "${table.map(lit).join('')}",`);
    if (second.length) decodeOnly.push(`  ${ccsid}: [${second.map((b) => '0x' + b.toString(16).padStart(2, '0')).join(', ')}],`);
  }
  lines.push('};');
  lines.push('');
  lines.push('/** Bytes that are a second place of a character the page has elsewhere: they decode, but the character encodes to its own byte. */');
  lines.push('export const TIER1_DECODE_ONLY: Record<number, number[]> = {');
  lines.push(...decodeOnly);
  lines.push('};');
  lines.push('');
  fs.writeFileSync('src/engine/codepages.tier1.generated.ts', lines.join('\n'));
  console.log(`wrote src/engine/codepages.tier1.generated.ts (${TIER1.length} pages)`);
}

// ---- double-byte pages ---------------------------------------------------------------

/**
 * One mixed code page: single-byte part (byte -> character), double-byte part (two bytes ->
 * character). In an EBCDIC mixed page a double-byte lead byte is X'40'-X'FE', the trail byte
 * X'40'-X'FE' too; the pair X'4040' is the double-byte space (U+3000).
 */
function dbcsTable(file) {
  const sb = new Array(256).fill(null);
  const db = new Map(); // key = lead * 256 + trail
  const sbSecond = new Set();
  const dbSecond = new Set();
  const baseOnly = new Set();
  for (const { code, bytes, f, extra } of readUcm(file)) {
    if (f !== 0 && f !== 3) continue;
    if (bytes.length === 1) {
      const b = bytes[0];
      if (f === 0 || sb[b] === null) sb[b] = code;
      if (f === 3) sbSecond.add(b);
      else sbSecond.delete(b);
    } else if (bytes.length === 2) {
      const k = bytes[0] * 256 + bytes[1];
      if (extra) {
        // Base character plus a combining mark: shown as the base character (one glyph per cell pair).
        if (!db.has(k)) {
          db.set(k, code);
          baseOnly.add(k);
        }
        continue;
      }
      if (f === 0 || !db.has(k) || baseOnly.has(k)) db.set(k, code);
      baseOnly.delete(k);
      if (f === 3) dbSecond.add(k);
      else dbSecond.delete(k);
    } else {
      throw new Error(`${file}: ${bytes.length}-byte mapping`);
    }
  }
  return { sb, db, sbSecond, dbSecond, baseOnly };
}

function writeDbcs(dirs) {
  fs.mkdirSync('src/engine/dbcs', { recursive: true });
  for (const { ccsid, file } of DBCS) {
    const { sb, db, sbSecond, dbSecond, baseOnly } = dbcsTable(findFile(dirs, file));
    // Double-byte part: runs of consecutive trail bytes per lead byte, as code points,
    // written as one string per lead byte with U+FFFF for a hole (trail X'40'..X'FE').
    const leads = new Map();
    for (const [k, code] of db) {
      const lead = k >> 8;
      const trail = k & 0xff;
      if (!leads.has(lead)) leads.set(lead, new Array(256).fill(null));
      leads.get(lead)[trail] = code;
    }
    const out = [];
    out.push(`// Generated by scripts/gen-codepages.mjs --dbcs from ${file} (IBM code page ${ccsid} as ICU publishes it,`);
    out.push('// unicode-org/icu icu4c/source/data/mappings). Do not edit by hand. Double-byte beta.');
    out.push('// sb: 256 characters, index = single byte; U+001A where the page assigns none.');
    out.push('// db: lead byte -> string of 191 UTF-16 units for the trail bytes X\'40\'-X\'FE\' (a character');
    out.push('// outside the BMP is a surrogate pair written as its own entry in dbx); U+FFFF = no character.');
    out.push('// dbx: key (lead*256+trail) -> code point, for the characters beyond U+FFFF.');
    out.push('// sbOnly / dbOnly: places that decode but are not where the character encodes to (ICU |3).');
    out.push(`export const sb = "${sb.map((c) => lit(c === null ? 0x1a : c)).join('')}";`);
    out.push('export const db: Record<number, string> = {');
    const dbx = [];
    for (const lead of [...leads.keys()].sort((a, b) => a - b)) {
      const row = leads.get(lead);
      let s = '';
      for (let t = 0x40; t <= 0xfe; t++) {
        const c = row[t];
        if (c === null || c === undefined) s += '\\uffff';
        else if (c > 0xffff) {
          s += '\\uffff';
          dbx.push(`${lead * 256 + t}: 0x${c.toString(16)}`);
        } else s += litWide(c);
      }
      out.push(`  ${lead}: "${s}",`);
    }
    out.push('};');
    out.push(`export const dbx: Record<number, number> = { ${dbx.join(', ')} };`);
    out.push(`export const sbOnly: number[] = [${[...sbSecond].sort((a, b) => a - b).join(', ')}];`);
    out.push('// baseOnly: pairs ICU maps to a base character plus a combining mark; only the base character is kept.');
    out.push(`export const baseOnly: number[] = [${[...baseOnly].sort((a, b) => a - b).join(', ')}];`);
    out.push(`export const dbOnly: number[] = [${[...dbSecond].sort((a, b) => a - b).join(', ')}];`);
    out.push('');
    fs.writeFileSync(`src/engine/dbcs/cp${ccsid}.generated.ts`, out.join('\n'));
    console.log(`wrote src/engine/dbcs/cp${ccsid}.generated.ts (${db.size} double-byte characters)`);
  }
}

const args = process.argv.slice(2);
if (args.length && import.meta.url === new URL(`file:///${process.argv[1].replace(/\\/g, '/')}`).href) {
  const dbcs = args[0] === '--dbcs';
  const dirs = (dbcs ? args.slice(1) : args).map((d) => path.resolve(d));
  if (!dirs.length) {
    console.error('usage: node scripts/gen-codepages.mjs [--dbcs] <folder with .ucm files> ...');
    process.exit(2);
  }
  if (dbcs) writeDbcs(dirs);
  else writeSbcs(dirs);
}
