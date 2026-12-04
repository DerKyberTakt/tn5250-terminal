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
    arch: 'x64',
    extensionRoot: 'C:/ext',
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
  it('uses only the host name as typed, in lower case, without asking DNS', async () => {
    const asked: string[] = [];
    const spy = deps({
      reverse: async (ip) => (asked.push(`reverse ${ip}`), ['other.example.com']),
      lookup: async (h) => (asked.push(`lookup ${h}`), '10.0.0.1'),
      resolveCname: async (h) => (asked.push(`cname ${h}`), ['alias.example.com']),
    });
    expect(await principalHosts('ibmi.Example.COM.', spy)).toEqual(['ibmi.example.com']);
    expect(await principalHosts('ibmi', spy)).toEqual(['ibmi']);
    expect(await principalHosts('10.1.2.3', spy)).toEqual([]);
    expect(asked).toEqual([]);
  });

  it('says to type the host name when it is an IP address and DNS lookup is off', async () => {
    await expect(acquireKerberosTicket('10.1.2.3', deps())).rejects.toThrow(/IP address.*Find the service name through DNS/);
  });

  it('uses a fully qualified host name as written, in lower case', async () => {
    expect(await principalHosts('ibmi.Example.COM', deps({ reverse: async () => ['ibmi.example.com'] }), true)).toEqual(['ibmi.example.com']);
  });

  it('completes a short name and an IP address through DNS', async () => {
    expect(await principalHosts('ibmi', deps({ reverse: async () => ['ibmi.example.com.'] }), true)).toEqual(['ibmi.example.com', 'ibmi']);
    expect(await principalHosts('10.1.2.3', deps({ reverse: async (ip) => (ip === '10.1.2.3' ? ['ibmi.example.com'] : []) }), true)).toEqual(['ibmi.example.com']);
  });

  it('follows a CNAME alias to the system name', async () => {
    const hosts = await principalHosts('as400.example.com', deps({ resolveCname: async () => ['ibmi01.example.com'], reverse: async () => ['ibmi01.example.com'] }), true);
    expect(hosts).toEqual(['as400.example.com', 'ibmi01.example.com']);
  });

  it('writes the principal as SSPI (service/host) or GSSAPI (service@host) expects', () => {
    expect(servicePrincipal('ibmi.example.com', 'win32')).toBe('krbsvr400/ibmi.example.com');
    expect(servicePrincipal('ibmi.example.com', 'linux')).toBe('krbsvr400@ibmi.example.com');
  });

  it('loads the bundled binary for the platform, then the one in node_modules', () => {
    const [bundled, dev] = nativeModuleCandidates('/ext', 'linux', 'arm64');
    expect(bundled?.replace(/\\/g, '/')).toBe('/ext/dist/native/kerberos-linux-arm64.node');
    expect(dev?.replace(/\\/g, '/')).toBe('/ext/node_modules/kerberos/build/Release/kerberos.node');
  });

  it('only takes GSS-API tokens', () => {
    expect(isGssToken(GSS)).toBe(true);
    expect(isGssToken(Buffer.from('not a token at all, really'))).toBe(false);
  });
});

describe('acquireKerberosTicket', () => {
  it('gets the ticket from the bundled kerberos module', async () => {
    const n = native(['krbsvr400/ibmi.example.com']);
    const t = await acquireKerberosTicket('ibmi.example.com', deps({ loadNative: () => n.mod }));
    expect(t).toMatchObject({ spn: 'krbsvr400/ibmi.example.com', source: 'kerberos' });
    expect(Buffer.from(t.token).equals(GSS)).toBe(true);
  });

  it('tries the next host name when the KDC does not know the first principal (DNS lookup on)', async () => {
    const n = native(['krbsvr400/ibmi01.example.com']);
    const t = await acquireKerberosTicket('as400.example.com', deps({ loadNative: () => n.mod, resolveCname: async () => ['ibmi01.example.com'] }), undefined, true);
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
    expect(logs.some((l) => /no build for win32-x64/.test(l))).toBe(true);
  });

  it('names the load error when the module is there but does not load', async () => {
    const failing = deps({
      platform: 'linux',
      loadNative: () => {
        throw new Error('libgssapi_krb5.so.2: cannot open shared object file');
      },
    });
    await expect(acquireKerberosTicket('ibmi.example.com', failing)).rejects.toThrow(/linux-x64 does not load: libgssapi_krb5/);
  });

  it('fails with the reasons when no source gives a GSS token', async () => {
    const n = native(['krbsvr400@ibmi.example.com'], Buffer.from('garbage-not-gss-token'));
    await expect(acquireKerberosTicket('ibmi.example.com', deps({ platform: 'linux', loadNative: () => n.mod }))).rejects.toThrow(/not a GSS-API token/);
    await expect(acquireKerberosTicket('ibmi.example.com', deps({ platform: 'linux' }))).rejects.toThrow(/no Kerberos library available \(the kerberos module has no build for linux-x64\)/);
  });
});
