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
 * GSSAPI elsewhere) through the `kerberos` module that VS Code itself ships for proxy
 * authentication. On Windows, PowerShell (.NET KerberosRequestorSecurityToken) is the
 * fallback when that module cannot be loaded. No secret is stored or logged.
 */
export interface KerberosTicket {
  token: Uint8Array;
  /** The service principal the ticket is for. */
  spn: string;
  /** Where it came from: 'vscode' (VS Code's kerberos module) or 'powershell'. */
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
  /** vscode.env.appRoot: VS Code's own application folder. */
  appRoot?: string;
  reverse(ip: string): Promise<string[]>;
  lookup(host: string): Promise<string>;
  resolveCname(host: string): Promise<string[]>;
  loadNative(appRoot: string): KerberosNative | undefined;
  powershell(spn: string): Promise<string>;
}

const SERVICE = 'krbsvr400';

/** Where VS Code keeps the `kerberos` module: unpacked from the asar in the desktop app, plain in the server. */
export function nativeModuleCandidates(appRoot: string): string[] {
  const rel = ['kerberos', 'build', 'Release', 'kerberos.node'];
  return [join(appRoot, 'node_modules.asar.unpacked', ...rel), join(appRoot, 'node_modules', ...rel)];
}

function loadNative(appRoot: string): KerberosNative | undefined {
  const load = createRequire(__filename);
  for (const file of nativeModuleCandidates(appRoot)) {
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

export const defaultDeps = (appRoot?: string): KerberosDeps => ({
  platform: process.platform,
  appRoot,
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
 * Host names to try for the service principal, most likely first: the name as written
 * (a fully qualified name is what ACS uses), the target of a CNAME alias, and the name
 * the address resolves back to (for an IP address or a short name). Lower case, as IBM i
 * registers krbsvr400 principals.
 */
export async function principalHosts(host: string, deps: Pick<KerberosDeps, 'reverse' | 'lookup' | 'resolveCname'>): Promise<string[]> {
  const name = host.trim().toLowerCase().replace(/\.$/, '');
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
    native.initializeClient(spn, {}, (err, client) => {
      if (err) return reject(err);
      client.step('', (stepErr, response) => (stepErr ? reject(stepErr) : resolve(Buffer.from(response, 'base64'))));
    });
  });
}

export async function acquireKerberosTicket(host: string, deps: KerberosDeps, log: (message: string) => void = () => undefined): Promise<KerberosTicket> {
  const hosts = await principalHosts(host, deps);
  if (!hosts.length) throw new Error(`no host name to build the Kerberos service principal from (${host})`);
  let native: KerberosNative | undefined;
  if (deps.appRoot) {
    try {
      native = deps.loadNative(deps.appRoot);
      if (!native) log('Kerberos: VS Code kerberos module not found');
    } catch (err) {
      log(`Kerberos: VS Code kerberos module not loadable: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  const sources: Array<{ name: string; get(spn: string): Promise<Uint8Array> }> = [];
  if (native) sources.push({ name: 'vscode', get: (spn) => fromNative(native, spn) });
  if (deps.platform === 'win32') sources.push({ name: 'powershell', get: async (spn) => Buffer.from(await deps.powershell(spn), 'base64') });
  if (!sources.length) throw new Error('no Kerberos library available (the VS Code kerberos module was not found)');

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
