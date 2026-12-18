import type { KeyAction, Keymap } from './keymap';
import { ACS_KEYMAP } from './keymap';
import type { PcCommandPolicy } from './pcCommand';

export type ScreenSize = '24x80' | '27x132';
export type CursorStyle = 'block' | 'underline';
export type ColumnSeparators = 'dot' | 'line' | 'none';
export type WatermarkPosition = 'center' | 'topLeft' | 'topRight' | 'bottomLeft' | 'bottomRight' | 'custom' | 'tile';
export type TitlePart = 'sessionId' | 'name' | 'host' | 'dimensions' | 'deviceName';

/** Everything that describes one terminal session. Sessions inherit from the defaults. */
export interface TerminalSettings {
  name: string;
  host: string;
  port: number;
  tls: boolean;
  /** TLS only: validate the host certificate (ACS "server authentication"). */
  verifyCertificate: boolean;
  /**
   * TLS only: SHA-256 fingerprint of the host certificate to accept, pinned from a
   * rejected certificate ("Trust this certificate"). Empty = none pinned.
   */
  tlsPinnedCertificate: string;
  /** TLS only: PEM file with the CA certificate(s) that signed the host certificate (a DCM local CA, say). */
  tlsCaFile: string;
  /** TLS client authentication: none, a PKCS#12 (.pfx/.p12) file, or PEM certificate + key files. */
  tlsClientAuth: 'none' | 'pfx' | 'pem';
  tlsClientCert: string;
  tlsClientKey: string;
  deviceName: string;
  screenSize: ScreenSize;
  codePage: number;
  /** KBDTYPE sent to the host with the workstation name (3 letters, e.g. USB); empty = the one IBM lists for the code page. */
  keyboardType: string;
  /**
   * Double-byte display (beta): announce IBM-5555-C01 (both screen sizes), send the language and the
   * keyboard values, read SO ... SI text, draw double-byte characters over two cells. Typing
   * double-byte text is not in this step. Off by default: nothing changes then.
   */
  dbcs: boolean;
  /** The host code page of the double-byte language: 930, 939, 1399 (Japanese), 933, 1364 (Korean), 935, 1388 (Simplified Chinese), 937, 1371 (Traditional Chinese). */
  dbcsCodePage: number;
  /**
   * Double-byte session, desktop app on Windows: the input method (IME) is opened when the
   * cursor comes into a field that takes only double-byte text or has the Katakana shift,
   * and closed in every other single-byte field, as in IBM's clients.
   */
  dbcsImeAuto: boolean;
  autoConnect: boolean;
  autoReconnect: boolean;
  connectTimeoutSeconds: number;
  /** 0 = never. */
  inactivityTimeoutMinutes: number;
  keepAlive: boolean;
  /** Fill the Sign On screen with signonUser and the stored password. */
  autoSignon: boolean;
  signonUser: string;
  /**
   * Sign on with the Kerberos ticket of the PC logon (ACS "Use Kerberos principal name, no
   * prompting"): no user ID or password; the host maps the principal to a user profile.
   * The service principal (krbsvr400/<host>) is the host name as typed.
   */
  kerberosSignon: boolean;
  /** Also try the CNAME target and the reverse DNS name of the host for the service principal. */
  kerberosDnsLookup: boolean;
  /** Marks the session as a demo/test system: tilted watermark, coloured frame, tab prefix. */
  demoMode: boolean;
  demoLabel: string;
  demoColor: string;

  // Screen > Display
  cursorStyle: CursorStyle;
  cursorBlink: boolean;
  pointer: 'default' | 'crosshair';
  blinkText: 'blink' | 'hostColor' | 'mapped';
  colorBlinkMapped: string;
  ruleLine: boolean;
  ruleLineStyle: 'crosshair' | 'horizontal' | 'vertical';
  ruleLineFollowsCursor: boolean;
  columnSeparators: ColumnSeparators;
  showStatusLine: boolean;

  // Screen > Font
  autoFit: boolean;
  /** With autoFit: stretch the screen to fill the window (text scaled sideways), as ACS does. */
  fillWindow: boolean;
  /** A screen bigger than its box (a fixed font, a tiny window): shrink the drawing to fit, or show scroll bars. */
  screenOverflow: 'shrink' | 'scroll';
  fontFamily: string;
  /** A font file imported through Settings > Font (loaded with @font-face). */
  fontFile: string;
  /** Used when autoFit is off. */
  fontSize: number;
  fontStyle: 'plain' | 'bold';
  textRendering: 'smooth' | 'crisp';

  // Screen > Watermark
  watermarkType: 'text' | 'image';
  watermarkText: string;
  watermarkImage: string;
  watermarkOpacity: number;
  watermarkPosition: WatermarkPosition;
  /** Distance from the edge for the corner positions; gap between marks when tiled. */
  watermarkPadding: number;
  /** Position 'custom': where the mark sits, in percent of the free space (0 = left/top, 100 = right/bottom). */
  watermarkX: number;
  watermarkY: number;
  /** Fine adjustment from the chosen position, in pixels (drag in the preview). */
  watermarkOffsetX: number;
  watermarkOffsetY: number;

  // Appearance > Colors
  colorGreen: string;
  colorWhite: string;
  colorRed: string;
  colorTurquoise: string;
  colorYellow: string;
  colorPink: string;
  colorBlue: string;
/** Background behind text of that colour; '' = the screen background. */
colorGreenBg: string;
colorWhiteBg: string;
colorRedBg: string;
colorTurquoiseBg: string;
colorYellowBg: string;
colorPinkBg: string;
colorBlueBg: string;
  colorBackground: string;
  colorCursor: string;
  colorOiaStatus: string;
  colorOiaInfo: string;
  colorOiaAttention: string;
  colorOiaError: string;
  colorOiaBackground: string;
  colorActiveField: string;
  colorRuleLine: string;
  /** Empty = the field's own colour. */
  colorColumnSeparator: string;

  // Appearance > Enhanced UI
  uiMode: 'classic' | 'enhanced';
  enhancedGradientStart: string;
  enhancedGradientEnd: string;
  enhancedGradientAngle: number;
  enhancedFieldBorder: string;
  enhancedFieldFill: string;
  enhancedActiveField: string;
  enhancedCornerRadius: number;
  enhancedTextGlow: boolean;
  /** Enhanced mode frames windows the host drew with border characters (DDS WINDOW with WDWBORDER characters or attributes) like its GUI windows. */
  enhancedTextWindows: boolean;
  /** Glow radius in pixels (0 = off). */
  enhancedGlowStrength: number;
  enhancedGlowColor: string;
  /** Selection highlight gradient; blank = field border to active field colour. */
  enhancedSelectionStart: string;
  enhancedSelectionEnd: string;
  /** 'auto' = black or white for contrast. */
  enhancedSelectionText: string;
  enhancedSelectionOpacity: number;
  enhancedScanlines: boolean;
  enhancedPadding: number;

  // Edit
  pasteFieldWrap: boolean;
  pasteStopAtProtected: boolean;
  pasteMoveCursorToEnd: boolean;
  pasteTabMode: 'spaces' | 'nextField' | 'tabStop';
  pasteTabSpaces: number;
  pasteTabColumns: number;
  copyTrimTrailing: boolean;
  copyKeepSelection: boolean;

  // Hotspots
  hotspotsPF: boolean;
  hotspotsFP: boolean;
  hotspotsF: boolean;
  hotspotsNumber: boolean;
  hotspotsUrl: boolean;
  hotspots3d: boolean;
  enterAtCursorClick: boolean;

  // Tabs
  titleParts: TitlePart[];
  titleSeparator: string;
  titleMaxLength: number;
  switchToNewTab: boolean;
  warnOnCloseMultiple: boolean;
/** A colour stripe on the session's tab ('' = none) and a short mark (emoji or letters) before its title. */
tabColor: string;
tabIcon: string;

  // Preferences
  mouseWheelPaging: boolean;
  typeAhead: boolean;
  /** Answer the host's Query as an enhanced-interface (ENPTUI) display. Off: the host draws a plain character display (More... / Bottom, no GUI windows or scroll bars). Read at connect. */
  enhancedInterface: boolean;
  alarm: boolean;
  keyClick: boolean;
  /** A short low tone when a key or a paste is refused (the ACS clicker's Error choice). */
  errorSound: boolean;
  /** What to do with PC commands the host sends through STRPCCMD (PC Organizer). */
  pcCommands: PcCommandPolicy;
  /** Draw a scroll bar beside every subfile (More... / Bottom), not only the ones the host defines. */
  subfileScrollBar: boolean;

  /** Key name -> action overrides on top of the ACS layout; null unbinds a key. */
  keymap: Record<string, KeyAction | null>;
  /** Functions whose "no key for ..." warning on the Keyboard page was dismissed; cleared again when the function gets a key or a .kmp is imported. */
  keyWarningsIgnored: KeyAction[];
}

export const SETTINGS_DEFAULTS: TerminalSettings = {
  name: '',
  host: '',
  port: 23,
  tls: false,
  verifyCertificate: true,
  tlsPinnedCertificate: '',
  tlsCaFile: '',
  tlsClientAuth: 'none',
  tlsClientCert: '',
  tlsClientKey: '',
  deviceName: '',
  screenSize: '24x80',
  codePage: 37,
  keyboardType: '',
  dbcs: false,
  dbcsCodePage: 930,
  dbcsImeAuto: true,
  autoConnect: true,
  autoReconnect: false,
  connectTimeoutSeconds: 15,
  inactivityTimeoutMinutes: 0,
  keepAlive: true,
  autoSignon: false,
  signonUser: '',
  kerberosSignon: false,
  kerberosDnsLookup: false,
  demoMode: false,
  demoLabel: 'DEMO',
  demoColor: '#ff9f1c',

  cursorStyle: 'block',
  cursorBlink: true,
  pointer: 'default',
  blinkText: 'blink',
  colorBlinkMapped: '#ff9040',
  ruleLine: false,
  ruleLineStyle: 'crosshair',
  ruleLineFollowsCursor: true,
  columnSeparators: 'dot',
  showStatusLine: true,

  autoFit: true,
  fillWindow: false,
  screenOverflow: 'shrink',
  fontFamily: '',
  fontFile: '',
  fontSize: 14,
  fontStyle: 'plain',
  textRendering: 'smooth',

  watermarkType: 'text',
  watermarkText: '',
  watermarkImage: '',
  watermarkOpacity: 0.15,
  watermarkPosition: 'center',
  watermarkPadding: 10,
  watermarkX: 50,
  watermarkY: 50,
  watermarkOffsetX: 0,
  watermarkOffsetY: 0,

  colorGreen: '#00d060',
  colorWhite: '#f0f0f0',
  colorRed: '#ff5050',
  colorTurquoise: '#20d0d0',
  colorYellow: '#f0e040',
  colorPink: '#ff70ff',
  colorBlue: '#6a9cff',
colorGreenBg: '',
colorWhiteBg: '',
colorRedBg: '',
colorTurquoiseBg: '',
colorYellowBg: '',
colorPinkBg: '',
colorBlueBg: '',
  colorBackground: '#000000',
  colorCursor: '#f0f0f0',
  colorOiaStatus: '#8fb8ff',
  colorOiaInfo: '#f0e040',
  colorOiaAttention: '#ff8080',
  colorOiaError: '#ff5050',
  colorOiaBackground: '#101010',
  colorActiveField: '#1e2a3a',
  colorRuleLine: '#9a9a9a',
  colorColumnSeparator: '',

  uiMode: 'classic',
  enhancedGradientStart: '#0b1020',
  enhancedGradientEnd: '#1a1f3a',
  enhancedGradientAngle: 135,
  enhancedFieldBorder: '#4a6fa5',
  enhancedFieldFill: '#4a6fa520',
  enhancedActiveField: '#7aa2ff',
  enhancedCornerRadius: 4,
  enhancedTextGlow: true,
  enhancedTextWindows: true,
  enhancedGlowStrength: 3,
  enhancedGlowColor: '#00d060',
  enhancedSelectionStart: '#4a6fa5',
  enhancedSelectionEnd: '#7aa2ff',
  enhancedSelectionText: 'auto',
  enhancedSelectionOpacity: 0.75,
  enhancedScanlines: false,
  enhancedPadding: 24,

  pasteFieldWrap: true,
  pasteStopAtProtected: true,
  pasteMoveCursorToEnd: true,
  pasteTabMode: 'spaces',
  pasteTabSpaces: 1,
  pasteTabColumns: 4,
  copyTrimTrailing: true,
  copyKeepSelection: false,

  hotspotsPF: false,
  hotspotsFP: false,
  hotspotsF: false,
  hotspotsNumber: false,
  hotspotsUrl: true,
  hotspots3d: false,
  enterAtCursorClick: false,

  titleParts: ['sessionId', 'name'],
  titleSeparator: ' - ',
  titleMaxLength: 25,
  switchToNewTab: true,
  warnOnCloseMultiple: false,
tabColor: '',
tabIcon: '',

  mouseWheelPaging: true,
  typeAhead: true,
  enhancedInterface: true,
  alarm: true,
  keyClick: false,
  errorSound: false,
  pcCommands: 'links',
  subfileScrollBar: false,

  keymap: {},
  keyWarningsIgnored: [],
};

export const SETTINGS_KEYS = Object.keys(SETTINGS_DEFAULTS) as Array<keyof TerminalSettings>;

/** Keys of the colour mapping, for import/export. */
/** The keys of the Colors page (Export / Import / Reset All); the blink colour belongs to the Display page. */
export const COLOR_KEYS = SETTINGS_KEYS.filter((k) => k.startsWith('color') && k !== 'colorBlinkMapped') as Array<keyof TerminalSettings>;

/** A saved session: only the values that differ from the defaults. */
export type SessionOverrides = Partial<TerminalSettings> & { host: string };

/**
 * Copy Session: inserts a copy of session `index` (all its customizations) right after
 * it, named "<name> (copy)", "(copy 2)" ... Returns the new list and the copy's index,
 * or undefined when there is no such session.
 */
export function copySessionAt(list: SessionOverrides[], index: number): { sessions: SessionOverrides[]; index: number } | undefined {
  const src = list[index];
  if (!src) return undefined;
  const base = `${src.name || src.host || 'Session'} (copy`;
  const names = new Set(list.map((s) => s.name ?? ''));
  let name = `${base})`;
  for (let n = 2; names.has(name); n++) name = `${base} ${n})`;
  const copy: SessionOverrides = JSON.parse(JSON.stringify(src)) as SessionOverrides;
  copy.name = name;
  const sessions = [...list];
  sessions.splice(index + 1, 0, copy);
  return { sessions, index: index + 1 };
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function resolveSettings(defaults: TerminalSettings, overrides: Partial<TerminalSettings>): TerminalSettings {
  const out: TerminalSettings = { ...defaults, keymap: { ...defaults.keymap }, titleParts: [...defaults.titleParts] };
  for (const key of SETTINGS_KEYS) {
    const v = overrides[key];
    if (v === undefined || v === null) continue;
    if (key === 'keymap') out.keymap = { ...defaults.keymap, ...(v as Record<string, KeyAction | null>) };
    else (out as unknown as Record<string, unknown>)[key] = v;
  }
  if (!out.name) out.name = out.port === defaults.port ? out.host : `${out.host}:${out.port}`;
  return out;
}

/** Keeps only the values that differ from the defaults (plus host and name). */
export function diffSettings(defaults: TerminalSettings, values: TerminalSettings): SessionOverrides {
  const out: Partial<TerminalSettings> = {};
  for (const key of SETTINGS_KEYS) {
    if (key === 'keymap') {
      if (Object.keys(values.keymap).length) out.keymap = values.keymap;
      continue;
    }
    if (!same(values[key], defaults[key])) (out as unknown as Record<string, unknown>)[key] = values[key];
  }
  out.host = values.host;
  out.name = values.name;
  return out as SessionOverrides;
}

/** Settings a session reads when it connects: a change takes effect on the next connection only. */
export const CONNECTION_FIELDS = [
  'host',
  'port',
  'tls',
  'verifyCertificate',
  'tlsPinnedCertificate',
  'tlsCaFile',
  'tlsClientAuth',
  'tlsClientCert',
  'tlsClientKey',
  'deviceName',
  'screenSize',
  'codePage',
  'keyboardType',
  'dbcs',
  'dbcsCodePage',
  'connectTimeoutSeconds',
  'keepAlive',
  'typeAhead',
  'enhancedInterface',
  'autoReconnect',
  'inactivityTimeoutMinutes',
  'alarm',
] as const satisfies readonly (keyof TerminalSettings)[];

export type ConnectionField = (typeof CONNECTION_FIELDS)[number];

export const CONNECTION_FIELD_LABELS: Record<ConnectionField, string> = {
  host: 'Destination Address',
  port: 'Destination Port',
  tls: 'Protocol',
  verifyCertificate: 'Server Authentication',
  tlsPinnedCertificate: 'Trusted certificate',
  tlsCaFile: 'CA certificate file',
  tlsClientAuth: 'Send a Certificate',
  tlsClientCert: 'Certificate file',
  tlsClientKey: 'Private key file',
  deviceName: 'Workstation ID',
  screenSize: 'Screen Size',
  codePage: 'Host Code Page',
  keyboardType: 'Keyboard type',
  dbcs: 'Double-byte display (beta)',
  dbcsCodePage: 'Double-byte host code page',
  connectTimeoutSeconds: 'Connection Timeout',
  keepAlive: 'Keep-Alive',
  typeAhead: 'Type-ahead',
  enhancedInterface: 'Enhanced interface (ENPTUI)',
  autoReconnect: 'Auto-Reconnect',
  inactivityTimeoutMinutes: 'Inactivity Timeout',
  alarm: 'Sound alarm',
};

export function isConnectionField(key: keyof TerminalSettings): key is ConnectionField {
  return (CONNECTION_FIELDS as readonly string[]).includes(key);
}

/** The connection fields whose value differs between two profiles. */
export function connectionChanges(before: TerminalSettings, after: TerminalSettings): ConnectionField[] {
  return CONNECTION_FIELDS.filter((k) => !same(before[k], after[k]));
}

function showValue(key: ConnectionField, v: unknown): string {
  if (key === 'tls') return v ? 'Telnet over TLS' : 'Telnet';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  const s = String(v ?? '');
  return s === '' ? '(blank)' : s;
}

/** "Screen Size: 24x80 -> 27x132" for a dialog row. */
export function describeChange(key: ConnectionField, before: TerminalSettings, after: TerminalSettings): string {
  return `${CONNECTION_FIELD_LABELS[key]}: ${showValue(key, before[key])} -> ${showValue(key, after[key])}`;
}

/**
 * What the notice after a save says (no full stop at the end). A change of the host code page is named in
 * it: that value decides every letter on the screen, and one press in its list is enough to change it.
 */
export function saveNotice(said: string, changes: readonly ConnectionField[], before: TerminalSettings, after: TerminalSettings): string {
  return changes.includes('codePage') ? `${said}. ${describeChange('codePage', before, after)}` : said;
}

/** An open terminal tab as the reload planner sees it. */
export interface OpenTab<T> {
  tab: T;
  /** The values the tab connected with (deviceName expanded from the template). */
  profile: TerminalSettings;
  /** The Workstation ID template the tab was opened with ('' = assigned by the host). */
  deviceTemplate: string;
}

/**
 * Which open tabs a save would leave behind, and the profile each should reconnect with.
 * `target` and `values` are what the settings page is saving (-1 = defaults); `sessions`
 * are the saved sessions BEFORE the save (a renamed session is matched by its old name).
 * A tab is affected when its new profile differs from the one it connected with on any of
 * `changes`. A defaults save skips tabs whose session overrides the changed key.
 */
export function reloadPlan<T>(
  target: number,
  values: TerminalSettings,
  sessions: SessionOverrides[],
  tabs: Array<OpenTab<T>>,
  changes: ConnectionField[],
): Array<{ tab: T; profile: TerminalSettings }> {
  const out: Array<{ tab: T; profile: TerminalSettings }> = [];
  for (const t of tabs) {
    const session = sessions.find((s) => s.name === t.profile.name && s.host === t.profile.host);
    let next: TerminalSettings | undefined;
    if (target >= 0) {
      if (session && session === sessions[target]) next = values;
    } else {
      next = session ? resolveSettings(values, session) : resolveSettings(values, { host: t.profile.host, port: t.profile.port, tls: t.profile.tls, name: '' });
    }
    if (!next) continue;
    const current = { ...t.profile, deviceName: t.deviceTemplate };
    if (connectionChanges(current, next).some((k) => changes.includes(k))) out.push({ tab: t.tab, profile: next });
  }
  return out;
}

/**
 * Keys the desktop app binds on top of the ACS layout. In VS Code they belong to the editor
 * (Ctrl+P is Quick Open there) and stay unbound, so they pass through to it.
 */
export const DESKTOP_KEYMAP: Keymap = { 'Ctrl+P': 'printScreen', 'Meta+P': 'printScreen' };

/** The effective keymap: ACS layout (plus the desktop app's own keys there) with the session's overrides applied. */
export function effectiveKeymap(overrides: Record<string, KeyAction | null>, host: 'vscode' | 'desktop' = 'vscode'): Keymap {
  const map: Keymap = host === 'desktop' ? { ...ACS_KEYMAP, ...DESKTOP_KEYMAP } : { ...ACS_KEYMAP };
  for (const [key, action] of Object.entries(overrides)) {
    if (action === null) delete map[key];
    else map[key] = action;
  }
  return map;
}

/** Builds a tab title the way ACS "Window Setup" does. */
export function buildTitle(s: TerminalSettings, sessionId: string): string {
  const parts: string[] = [];
  for (const p of s.titleParts) {
    switch (p) {
      case 'sessionId':
        parts.push(sessionId);
        break;
      case 'name':
        parts.push(s.name || s.host);
        break;
      case 'host':
        parts.push(s.host);
        break;
      case 'dimensions':
        parts.push(`[${s.screenSize}]`);
        break;
      case 'deviceName':
        if (s.deviceName) parts.push(s.deviceName);
        break;
    }
  }
  let title = parts.filter(Boolean).join(s.titleSeparator) || s.host;
  if (s.demoMode) title = `[${s.demoLabel || 'DEMO'}] ${title}`;
  return s.titleMaxLength > 0 && title.length > s.titleMaxLength ? title.slice(0, s.titleMaxLength - 1) + '…' : title;
}

/** Human labels for the keyboard page, grouped like ACS's key assignment list. */
export const KEY_ACTION_GROUPS: Array<{ title: string; actions: Array<[KeyAction, string]> }> = [
  {
    title: 'Control',
    actions: [
      ['enter', 'Enter'],
      ['fieldExit', 'Field Exit'],
      ['fieldPlus', 'Field +'],
      ['fieldMinus', 'Field -'],
      ['reset', 'Reset'],
      ['attn', 'Attention'],
      ['sysreq', 'System Request'],
      ['clear', 'Clear'],
      ['help', 'Help'],
      ['print', 'Print (host AID)'],
      ['printScreen', 'Print Screen (open as text)'],
      ['pageUp', 'Page Up (Roll Down)'],
      ['pageDown', 'Page Down (Roll Up)'],
      ['recordBackspace', 'Record Backspace'],
      ['testRequest', 'Test Request'],
      ['rule', 'Rule line on / off'],
    ],
  },
  {
    title: 'Cursor',
    actions: [
      ['tab', 'Tab (next field)'],
      ['backtab', 'Back Tab'],
      ['home', 'Home'],
      ['endOfField', 'End of Field'],
      ['newline', 'New Line'],
      ['up', 'Cursor Up'],
      ['down', 'Cursor Down'],
      ['left', 'Cursor Left'],
      ['right', 'Cursor Right'],
      ['fastUp', 'Fast Cursor Up (3 rows)'],
      ['fastDown', 'Fast Cursor Down (3 rows)'],
      ['fastLeft', 'Fast Cursor Left (3 columns)'],
      ['fastRight', 'Fast Cursor Right (3 columns)'],
      ['wordRight', 'Tab Word (next word)'],
      ['wordLeft', 'Backtab Word (previous word)'],
      ['beginningOfField', 'Beginning of Field'],
    ],
  },
  {
    title: 'Edit',
    actions: [
      ['insert', 'Insert'],
      ['delete', 'Delete'],
      ['backspace', 'Backspace'],
      ['eraseEof', 'Erase to End of Field'],
      ['eraseInput', 'Erase Input'],
      ['dup', 'Dup'],
      ['fieldMark', 'Field Mark'],
      ['deleteWord', 'Delete Word'],
      ['eraseField', 'Erase Field'],
      ['copy', 'Copy'],
      ['paste', 'Paste'],
      ['pasteNext', 'Paste Next'],
      ['find', 'Find on Screen'],
    ],
  },
  {
    title: 'Function keys',
    actions: Array.from({ length: 24 }, (_, i) => [`pf${i + 1}` as KeyAction, `F${i + 1}`]),
  },
];
