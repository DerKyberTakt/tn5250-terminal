// Puts the prebuilt kerberos.node of every target platform into dist/native, so the one
// VSIX carries Kerberos sign-on everywhere. The binaries are the ones prebuild-install
// fetches on `npm install`, from the GitHub release of the pinned `kerberos` version.
//
// Usage: node scripts/fetch-kerberos.mjs   (run by `npm run package` after the build)
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const kerberos = join(root, 'node_modules', 'kerberos');
const prebuildInstall = join(root, 'node_modules', 'prebuild-install', 'bin.js');
const out = join(root, 'dist', 'native');

// Must match nativeModuleCandidates() in src/extension/kerberos.ts.
const TARGETS = [
  ['win32', 'x64'],
  ['win32', 'arm64'],
  ['linux', 'x64'],
  ['linux', 'arm64'],
  ['darwin', 'x64'],
  ['darwin', 'arm64'],
];

const pkg = JSON.parse(readFileSync(join(kerberos, 'package.json'), 'utf8'));
mkdirSync(out, { recursive: true });
for (const [platform, arch] of TARGETS) {
  // prebuild-install writes into build/Release of the folder it runs in: a scratch copy, so node_modules is left alone.
  const work = mkdtempSync(join(tmpdir(), 'tn5250-kerberos-'));
  try {
    writeFileSync(join(work, 'package.json'), JSON.stringify({ name: pkg.name, version: pkg.version, repository: pkg.repository, binary: pkg.binary }));
    execFileSync(process.execPath, [prebuildInstall, '--runtime', 'napi', '--platform', platform, '--arch', arch, '--verbose'], { cwd: work, stdio: 'inherit' });
    const file = join(work, 'build', 'Release', 'kerberos.node');
    if (!existsSync(file)) throw new Error(`no kerberos.node for ${platform}-${arch}`);
    copyFileSync(file, join(out, `kerberos-${platform}-${arch}.node`));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
copyFileSync(join(kerberos, 'LICENSE'), join(out, 'kerberos-LICENSE.txt'));
console.log(`fetch-kerberos: kerberos ${pkg.version} for ${TARGETS.map((t) => t.join('-')).join(', ')} in dist/native`);
