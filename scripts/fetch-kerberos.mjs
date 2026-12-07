// Puts the prebuilt kerberos.node of every target platform into dist/native, so the one
// VSIX carries Kerberos sign-on everywhere. The binaries are the N-API prebuilds of the
// `kerberos` module (MongoDB, Apache-2.0), taken from the GitHub release of the pinned
// version below. Nothing is installed through npm and no install script runs: each file is
// downloaded, its SHA-256 is compared with the one recorded here, and the package step
// fails on any difference. A new version means new digests in this file, in a reviewed commit.
//
// Usage: node scripts/fetch-kerberos.mjs   (run by `npm run package` after the build)
/* global fetch */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const out = join(root, 'dist', 'native');

const VERSION = '7.1.0';
const RELEASE = `https://github.com/mongodb-js/kerberos/releases/download/v${VERSION}/`;

// [platform, arch, release file, SHA-256 of the release file]. The platform and arch pairs
// must match nativeModuleCandidates() in src/extension/kerberos.ts. macOS ships one
// universal binary under both names.
const TARGETS = [
  ['win32', 'x64', `kerberos-v${VERSION}-napi-v9-win32-x64.tar.gz`, 'a43c420737a59c972b7ce8d4944b92afc277fad8261092de002d8678635d7ce3'],
  ['win32', 'arm64', `kerberos-v${VERSION}-napi-v9-win32-arm64.tar.gz`, '24593117a7ef616123d33443a6a52bb055b61e66438229c6ff580b734ed59546'],
  ['linux', 'x64', `kerberos-v${VERSION}-napi-v9-linux-x64.tar.gz`, '75a9d7a3b54ba88f10573f0b9ce8c14af8ae863ac0993c8e087137c4cfcc97ea'],
  ['linux', 'arm64', `kerberos-v${VERSION}-napi-v9-linux-arm64.tar.gz`, '730e04bc18efb06b587ccc55d2020da25918b4b46fac329af6acb6d4b7b770b3'],
  ['darwin', 'x64', `kerberos-v${VERSION}-napi-v9-darwin-x64.tar.gz`, 'e4d1356d9a2ac2af9105da16255e2e2fc6593272030f4dea745cf958d7845a9f'],
  ['darwin', 'arm64', `kerberos-v${VERSION}-napi-v9-darwin-arm64.tar.gz`, 'e4d1356d9a2ac2af9105da16255e2e2fc6593272030f4dea745cf958d7845a9f'],
];
// The module's own package, for its licence text.
const PACKAGE = [`kerberos-${VERSION}.tgz`, 'ec25e700b7b9d757a642f5e105b1fc07812ef29ae5db109c66ec6e40b089f688'];

/** Downloads one release file and returns it only when its SHA-256 is the recorded one. */
async function download(file, sha256) {
  const res = await fetch(RELEASE + file, { redirect: 'follow' });
  if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
  const data = Buffer.from(await res.arrayBuffer());
  const got = createHash('sha256').update(data).digest('hex');
  if (got !== sha256) throw new Error(`${file}: SHA-256 is ${got}, expected ${sha256}. The file is not the one that was reviewed; nothing was packaged.`);
  return data;
}

/** The one file of a .tar.gz whose path ends with `suffix` (ustar: 512-byte headers, sizes in octal). */
function fromTarGz(archive, suffix) {
  const tar = gunzipSync(archive);
  for (let at = 0; at + 512 <= tar.length; ) {
    const header = tar.subarray(at, at + 512);
    if (header.every((b) => b === 0)) break;
    const text = (from, to) => header.subarray(from, to).toString('latin1').replace(/\0.*$/, '');
    const prefix = text(345, 500);
    const name = (prefix ? prefix + '/' : '') + text(0, 100);
    const size = parseInt(text(124, 136).trim() || '0', 8);
    const type = text(156, 157);
    if ((type === '0' || type === '') && name.replace(/\\/g, '/').endsWith(suffix)) return Buffer.from(tar.subarray(at + 512, at + 512 + size));
    at += 512 + Math.ceil(size / 512) * 512;
  }
  throw new Error(`no ${suffix} in the archive`);
}

mkdirSync(out, { recursive: true });
for (const [platform, arch, file, sha256] of TARGETS) {
  const node = fromTarGz(await download(file, sha256), 'build/Release/kerberos.node');
  writeFileSync(join(out, `kerberos-${platform}-${arch}.node`), node);
}
writeFileSync(join(out, 'kerberos-LICENSE.txt'), fromTarGz(await download(...PACKAGE), 'package/LICENSE'));
console.log(`fetch-kerberos: kerberos ${VERSION} for ${TARGETS.map((t) => `${t[0]}-${t[1]}`).join(', ')} in dist/native, every digest as recorded`);
