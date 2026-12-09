import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { DbcsTables } from '../engine/dbcs';

/**
 * Loads the tables of a double-byte host code page (beta) from dist/dbcs/cpNNN.js, one file per
 * page built by esbuild.mjs from src/engine/dbcs/cpNNN.generated.ts. They are read only when a
 * connection asks for the double-byte display, so the normal bundle does not carry them.
 */
const cache = new Map<number, DbcsTables>();

export function loadDbcsTables(ccsid: number, dir: string = join(__dirname, 'dbcs')): DbcsTables {
  const hit = cache.get(ccsid);
  if (hit) return hit;
  const load = createRequire(__filename);
  const mod = load(join(dir, `cp${ccsid}.js`)) as DbcsTables;
  if (typeof mod.sb !== 'string' || mod.sb.length !== 256) throw new Error(`double-byte tables of ${ccsid} are damaged`);
  cache.set(ccsid, mod);
  return mod;
}
