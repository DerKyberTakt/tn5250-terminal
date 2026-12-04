import { execFile } from 'node:child_process';
import { promises as dns } from 'node:dns';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isIP } from 'node:net';
import { join } from 'node:path';

/**
 * Kerberos services ticket for IBM i automatic sign-on (RFC 4777 section 6, IBMTICKET),
 * as ACS "Use Kerberos principal name, no prompting". Nothing to configure: the service
 * principal is krbsvr400/<fully qualified host name>, worked out from the connection's
 * host and DNS, and the ticket comes from the logon session of the PC (SSPI on Windows,
 * GSSAPI elsewhere) through the `kerberos` npm module, whose prebuilt binaries for each
 * platform ship in dist/native (scripts/fetch-kerberos.mjs). On Windows, PowerShell (.NET
 * KerberosRequestorSecurityToken) is the fallback when that module cannot be loaded. No
 * secret is stored or logged.
 */
export interface KerberosTicket {
  token: Uint8Array;
  /** The service principal the ticket is for. */
  spn: string;
  /** Where it came from: 'kerberos' (the bundled kerberos module) or 'powershell'. */
  source: string;
}

/** The parts of the `kerberos` native module used here (initializeClient / step). */
interface KerberosNative {
  initializeClient(service: string, options: object, cb: (err: Error | null, client: KerberosClientNative) => void): void;
}
interface KerberosClientNative {
  step(challenge: string, cb: (err: Error | null, response: string) => void): void;
}

export interface KerberosDeps {
  platform: NodeJS.Platform;
  arch: string;
  /** The extension's install folder (context.extensionPath). */
  extensionRoot?: string;
  reverse(ip: string): Promise<string[]>;
  lookup(host: string): Promise<string>;
  resolveCname(host: string): Promise<string[]>;
  loadNative(files: string[]): KerberosNative | undefined;
  powershell(spn: string): Promise<string>;
}

const SERVICE = 'krbsvr400';
/** GSS_MECH_OID_KRB5 of the kerberos module: a plain Kerberos token, not SPNEGO, as IBM i expects. */
const MECH_KRB5 = 9;

/** The binary for this platform in the VSIX, then the one `npm install` put in node_modules (development). */
export function nativeModuleCandidates(extensionRoot: string, platform: string, arch: string): string[] {
  return [
    join(extensionRoot, 'dist', 'native', `kerberos-${platform}-${arch}.node`),
    join(extensionRoot, 'node_modules', 'kerberos', 'build', 'Release', 'kerberos.node'),
  ];
}

function loadNative(files: string[]): KerberosNative | undefined {
  const load = createRequire(__filename);
  for (const file of files) {
    if (!existsSync(file)) continue;
    const mod = load(file) as Partial<KerberosNative>;
    if (typeof mod.initializeClient === 'function') return mod as KerberosNative;
  }
  return undefined;
}

const POWERSHELL_SCRIPT =
  'Add-Type -AssemblyName System.IdentityModel;' +
  '$t = New-Object System.IdentityModel.Tokens.KerberosRequestorSecurityToken -ArgumentList $env:TN5250_KRB_SPN;' +
  '[Convert]::ToBase64String($t.GetRequest())';

function powershell(spn: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', POWERSHELL_SCRIPT],
      { env: { ...process.env, TN5250_KRB_SPN: spn }, timeout: 30000, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) reject(new Error((stderr || err.message).trim().split(/\r?\n/)[0] ?? err.message));
        else resolve(stdout.trim());
      },
    );
  });
}

export const defaultDeps = (extensionRoot?: string): KerberosDeps => ({
  platform: process.platform,
  arch: process.arch,
  extensionRoot,
  reverse: (ip) => dns.reverse(ip),
  lookup: async (host) => (await dns.lookup(host)).address,
  resolveCname: (host) => dns.resolveCname(host),
  loadNative,
  powershell,
});

const settle = async <T>(p: Promise<T>): Promise<T | undefined> => {
  try {
    return await p;
  } catch {
    return undefined;
  }
};

/**
 * Host names to try for the service principal, in lower case as IBM i registers krbsvr400
 * principals. By default only the name as typed (what ACS uses). With `useDns`, also the
 * target of a CNAME alias and the name the address resolves back to (for an IP address or
 * a short name): DNS answers are not authenticated, so they choose the service only on request.
 */
export async function principalHosts(host: string, deps: Pick<KerberosDeps, 'reverse' | 'lookup' | 'resolveCname'>, useDns = false): Promise<string[]> {
  const name = host.trim().toLowerCase().replace(/\.$/, '');
  if (!useDns) return name && !isIP(name) ? [name] : [];
  const out: string[] = [];
  const add = (h: string | undefined): void => {
    const v = (h ?? '').trim().toLowerCase().replace(/\.$/, '');
    if (v && !isIP(v) && !out.includes(v)) out.push(v);
  };
  if (!isIP(name)) {
    if (name.includes('.')) add(name);
    add((await settle(deps.resolveCname(name)))?.[0]);
  }
  const address = isIP(name) ? name : await settle(deps.lookup(name));
  if (address) add((await settle(deps.reverse(address)))?.[0]);
  add(name);
  return out;
}

/** The principal name in the form the platform's library expects (SSPI service/host, GSSAPI service@host). */
export function servicePrincipal(host: string, platform: NodeJS.Platform): string {
  return platform === 'win32' ? `${SERVICE}/${host}` : `${SERVICE}@${host}`;
}

/** A GSS-API initial context token (RFC 2743: tag 0x60). Anything else is not sent to the host. */
export function isGssToken(token: Uint8Array): boolean {
  return token.length > 16 && token[0] === 0x60;
}

function fromNative(native: KerberosNative, spn: string): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    native.initializeClient(spn, { mechOID: MECH_KRB5 }, (err, client) => {
      if (err) return reject(err);
      client.step('', (stepErr, response) => (stepErr ? reject(stepErr) : resolve(Buffer.from(response, 'base64'))));
    });
  });
}

export async function acquireKerberosTicket(
  host: string,
  deps: KerberosDeps,
  log: (message: string) => void = () => undefined,
  useDns = false,
): Promise<KerberosTicket> {
  const hosts = await principalHosts(host, deps, useDns);
  if (!hosts.length) {
    throw new Error(
      useDns
        ? `no host name to build the Kerberos service principal from (${host})`
        : `${host} is an IP address: the Kerberos service principal needs the host name; type it, or turn on Find the service name through DNS`,
    );
  }
  let native: KerberosNative | undefined;
  const target = `${deps.platform}-${deps.arch}`;
  let unavailable = `the kerberos module has no build for ${target}`;
  if (deps.extensionRoot) {
    try {
      native = deps.loadNative(nativeModuleCandidates(deps.extensionRoot, deps.platform, deps.arch));
      if (!native) log(`Kerberos: ${unavailable}`);
    } catch (err) {
      unavailable = `the kerberos module for ${target} does not load: ${err instanceof Error ? err.message : String(err)}`;
      log(`Kerberos: ${unavailable}`);
    }
  }
  const sources: Array<{ name: string; get(spn: string): Promise<Uint8Array> }> = [];
  if (native) sources.push({ name: 'kerberos', get: (spn) => fromNative(native, spn) });
  if (deps.platform === 'win32') sources.push({ name: 'powershell', get: async (spn) => Buffer.from(await deps.powershell(spn), 'base64') });
  if (!sources.length) throw new Error(`no Kerberos library available (${unavailable})`);

  const errors: string[] = [];
  for (const h of hosts) {
    const spn = servicePrincipal(h, deps.platform);
    for (const source of sources) {
      try {
        const token = await source.get(spn);
        if (!isGssToken(token)) throw new Error('the answer is not a GSS-API token');
        return { token, spn, source: source.name };
      } catch (err) {
        errors.push(`${spn} (${source.name}): ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }
  throw new Error(`no Kerberos ticket: ${errors.join('; ')}`);
}
