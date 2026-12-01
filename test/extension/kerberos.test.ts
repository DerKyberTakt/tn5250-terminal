import { describe, expect, it } from 'vitest';
import {
  acquireKerberosTicket,
  isGssToken,
  nativeModuleCandidates,
  principalHosts,
  servicePrincipal,
  type KerberosDeps,
} from '../../src/extension/kerberos';

const GSS = Buffer.from([0x60, 0x82, 0x09, 0xbe, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x12, 0x01, 0x02, 0x02, 0x01, 0x00, 0x6e]);

function deps(over: Partial<KerberosDeps> = {}): KerberosDeps {
  return {
    platform: 'win32',
    appRoot: 'C:/VSCode/resources/app',
    reverse: async () => [],
    lookup: async () => '10.0.0.1',
    resolveCname: async () => {
      throw new Error('ENODATA');
    },
    loadNative: () => undefined,
    powershell: async () => {
      throw new Error('no powershell in tests');
    },
    ...over,
  };
}

/** A fake of the kerberos module that answers only for the principals in `ok`. */
function native(ok: string[], token: Buffer = GSS) {
  const asked: string[] = [];
  return {
    asked,
    mod: {
      initializeClient(service: string, _o: object, cb: (err: Error | null, c: { step(ch: string, cb2: (e: Error | null, r: string) => void): void }) => void) {
        asked.push(service);
        if (!ok.includes(service)) return cb(new Error('SEC_E_TARGET_UNKNOWN'), undefined as never);
        cb(null, { step: (_ch, cb2) => cb2(null, token.toString('base64')) });
      },
    },
  };
}

describe('Kerberos service principal', () => {
  it('uses a fully qualified host name as written, in lower case', async () => {
    expect(await principalHosts('ibmi.Example.COM', deps({ reverse: async () => ['ibmi.example.com'] }))).toEqual(['ibmi.example.com']);
  });

  it('completes a short name and an IP address through DNS', async () => {
    expect(await principalHosts('ibmi', deps({ reverse: async () => ['ibmi.example.com.'] }))).toEqual(['ibmi.example.com', 'ibmi']);
    expect(await principalHosts('10.1.2.3', deps({ reverse: async (ip) => (ip === '10.1.2.3' ? ['ibmi.example.com'] : []) }))).toEqual(['ibmi.example.com']);
  });

  it('follows a CNAME alias to the system name', async () => {
    const hosts = await principalHosts('as400.example.com', deps({ resolveCname: async () => ['ibmi01.example.com'], reverse: async () => ['ibmi01.example.com'] }));
    expect(hosts).toEqual(['as400.example.com', 'ibmi01.example.com']);
  });

  it('writes the principal as SSPI (service/host) or GSSAPI (service@host) expects', () => {
    expect(servicePrincipal('ibmi.example.com', 'win32')).toBe('krbsvr400/ibmi.example.com');
    expect(servicePrincipal('ibmi.example.com', 'linux')).toBe('krbsvr400@ibmi.example.com');
  });

  it('looks for VS Code\u2019s kerberos module unpacked from the asar, then plain', () => {
    const [desktop, server] = nativeModuleCandidates('/app');
    expect(desktop?.replace(/\\/g, '/')).toBe('/app/node_modules.asar.unpacked/kerberos/build/Release/kerberos.node');
    expect(server?.replace(/\\/g, '/')).toBe('/app/node_modules/kerberos/build/Release/kerberos.node');
  });

  it('only takes GSS-API tokens', () => {
    expect(isGssToken(GSS)).toBe(true);
    expect(isGssToken(Buffer.from('not a token at all, really'))).toBe(false);
  });
});

describe('acquireKerberosTicket', () => {
  it('gets the ticket from VS Code\u2019s kerberos module', async () => {
    const n = native(['krbsvr400/ibmi.example.com']);
    const t = await acquireKerberosTicket('ibmi.example.com', deps({ loadNative: () => n.mod }));
    expect(t).toMatchObject({ spn: 'krbsvr400/ibmi.example.com', source: 'vscode' });
    expect(Buffer.from(t.token).equals(GSS)).toBe(true);
  });

  it('tries the next host name when the KDC does not know the first principal', async () => {
    const n = native(['krbsvr400/ibmi01.example.com']);
    const t = await acquireKerberosTicket('as400.example.com', deps({ loadNative: () => n.mod, resolveCname: async () => ['ibmi01.example.com'] }));
    expect(n.asked).toEqual(['krbsvr400/as400.example.com', 'krbsvr400/ibmi01.example.com']);
    expect(t.spn).toBe('krbsvr400/ibmi01.example.com');
  });

  it('falls back to PowerShell on Windows when the module is not there', async () => {
    const logs: string[] = [];
    const asked: string[] = [];
    const t = await acquireKerberosTicket(
      'ibmi.example.com',
      deps({ powershell: async (spn) => (asked.push(spn), GSS.toString('base64')) }),
      (m) => logs.push(m),
    );
    expect(t.source).toBe('powershell');
    expect(asked).toEqual(['krbsvr400/ibmi.example.com']);
    expect(logs.some((l) => /module not found/.test(l))).toBe(true);
  });

  it('fails with the reasons when no source gives a GSS token', async () => {
    const n = native(['krbsvr400@ibmi.example.com'], Buffer.from('garbage-not-gss-token'));
    await expect(acquireKerberosTicket('ibmi.example.com', deps({ platform: 'linux', loadNative: () => n.mod }))).rejects.toThrow(/not a GSS-API token/);
    await expect(acquireKerberosTicket('ibmi.example.com', deps({ platform: 'linux' }))).rejects.toThrow(/no Kerberos library/);
  });
});
