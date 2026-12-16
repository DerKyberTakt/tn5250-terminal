import type { TerminalSettings } from '../shared/settings';

/**
 * Settings one of the two hosts of the settings page does not have. Their rows are left
 * out there, and a row whose condition names one of them reads it as off, so nothing
 * disappears because of a setting that cannot be seen or changed in that host (a value
 * may still be in the saved settings, from an import).
 */
export type HostKind = 'vscode' | 'desktop';
type Key = keyof TerminalSettings;

const HOST_LACKS: Record<HostKind, readonly Key[]> = {
  // Opening and closing the input method is a call to the operating system: the desktop app only.
  vscode: ['dbcsImeAuto'],
  // Kerberos sign-on gets its ticket through the extension host (SSPI / GSSAPI).
  desktop: ['kerberosSignon', 'kerberosDnsLookup'],
};

export function hostLacks(host: HostKind, key: Key): boolean {
  return HOST_LACKS[host].includes(key);
}

/** The conditions of a row of the settings page. */
export interface RowConditions {
  key?: Key;
  showIf?: Key;
  hideIf?: Key;
  showWhen?: [Key, string[]];
}

/** Whether a row is shown: its own setting exists in this host, and its conditions hold. */
export function rowShown(host: HostKind, values: TerminalSettings, row: RowConditions): boolean {
  const value = (k: Key): unknown => (hostLacks(host, k) ? false : values[k]);
  if (row.key && hostLacks(host, row.key)) return false;
  if (row.showIf && !value(row.showIf)) return false;
  if (row.showWhen && !row.showWhen[1].includes(String(value(row.showWhen[0])))) return false;
  if (row.hideIf && value(row.hideIf)) return false;
  return true;
}
