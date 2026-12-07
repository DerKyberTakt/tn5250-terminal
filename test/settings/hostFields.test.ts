import { describe, expect, it } from 'vitest';
import { hostLacks, rowShown } from '../../src/settings/hostFields';
import { SETTINGS_DEFAULTS, type TerminalSettings } from '../../src/shared/settings';

const with_ = (over: Partial<TerminalSettings>): TerminalSettings => ({ ...SETTINGS_DEFAULTS, ...over });

describe('settings a host does not have', () => {
  it('Kerberos sign-on is a setting of the extension only', () => {
    expect(hostLacks('desktop', 'kerberosSignon')).toBe(true);
    expect(hostLacks('desktop', 'kerberosDnsLookup')).toBe(true);
    expect(hostLacks('vscode', 'kerberosSignon')).toBe(false);
    expect(hostLacks('desktop', 'autoSignon')).toBe(false);
  });

  it('the extension shows the Kerberos rows and hides the password rows while it is on', () => {
    const on = with_({ kerberosSignon: true });
    expect(rowShown('vscode', on, { key: 'kerberosSignon' })).toBe(true);
    expect(rowShown('vscode', on, { key: 'kerberosDnsLookup', showIf: 'kerberosSignon' })).toBe(true);
    expect(rowShown('vscode', on, { key: 'autoSignon', hideIf: 'kerberosSignon' })).toBe(false);
    expect(rowShown('vscode', on, { key: 'signonUser', hideIf: 'kerberosSignon' })).toBe(false);
    expect(rowShown('vscode', with_({}), { key: 'kerberosDnsLookup', showIf: 'kerberosSignon' })).toBe(false);
    expect(rowShown('vscode', with_({}), { key: 'autoSignon', hideIf: 'kerberosSignon' })).toBe(true);
  });

  it('the desktop app shows no Kerberos row and keeps its sign-on rows, also for an imported connection that has it on', () => {
    const imported = with_({ kerberosSignon: true, autoSignon: true });
    expect(rowShown('desktop', imported, { key: 'kerberosSignon' })).toBe(false);
    expect(rowShown('desktop', imported, { key: 'kerberosDnsLookup', showIf: 'kerberosSignon' })).toBe(false);
    expect(rowShown('desktop', imported, { showIf: 'kerberosSignon' })).toBe(false);
    expect(rowShown('desktop', imported, { key: 'autoSignon', hideIf: 'kerberosSignon' })).toBe(true);
    expect(rowShown('desktop', imported, { key: 'signonUser', hideIf: 'kerberosSignon' })).toBe(true);
    expect(rowShown('desktop', imported, { hideIf: 'kerberosSignon' })).toBe(true);
    expect(rowShown('desktop', imported, { showIf: 'autoSignon', hideIf: 'tls', showWhen: ['kerberosSignon', ['false']] })).toBe(true);
  });

  it('conditions on other settings work as before in both hosts', () => {
    expect(rowShown('desktop', with_({ tls: true }), { hideIf: 'tls' })).toBe(false);
    expect(rowShown('vscode', with_({ dbcs: false }), { showIf: 'dbcs' })).toBe(false);
    expect(rowShown('vscode', with_({ dbcs: true }), { showIf: 'dbcs' })).toBe(true);
    expect(rowShown('desktop', with_({}), {})).toBe(true);
  });
});
