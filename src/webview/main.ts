import type { ConnectionStatus, HostToWebview, KeyEventInfo, OiaState, TerminalConfig, WebviewToHost } from '../shared/protocol';
import { DEFAULT_OIA } from '../shared/protocol';
import { classifyKey, keyName, type Keymap } from '../shared/keymap';
import { doubleClickRange, fieldRanges, hotspotForClick, tripleClickRange, urlAt } from '../shared/screenText';
import { SETTINGS_DEFAULTS, effectiveKeymap } from '../shared/settings';
import { ModifierTap, isBareModifier, isPassThrough, toKeyEventInfo, zoomActionFor } from './keyboard';
import { ImeInput, imeFieldGone, imeForCursor, pressKeepsFocus, reseatsOnFocus, isImeKey, type ImeScreen } from './ime';
import { CopyMemory } from './copyMemory';
import { startsDrag } from './clickDrag';
import { ConnectionOverlay } from './connectionOverlay';
import { FindBar } from './findBar';
import { dragUnits } from './gui';
import { Renderer, type ScrollBarTarget } from './renderer';
import { snapshotCursorHidden } from '../shared/hiddenCursor';

const vscode = acquireVsCodeApi();

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el as T;
}

const terminal = byId<HTMLDivElement>('terminal');
const viewport = byId<HTMLDivElement>('viewport');
const canvas = byId<HTMLCanvasElement>('screen');
const oiaEl = byId<HTMLDivElement>('oia');
const keylog = byId<HTMLPreElement>('keylog');

const renderer = new Renderer(canvas);
const overlay = new ConnectionOverlay(viewport, {
  reconnect: () => post({ type: 'reconnect' }),
  cancel: () => post({ type: 'cancelReconnect' }),
});
const findBar = new FindBar(terminal, {
  rows: () => renderer.visibleRows(),
  show: (matches, current) => {
    renderer.setFindMatches(matches, findFill());
    const m = matches[current];
    if (m) renderer.selectRange(m.row, m.col, m.col + m.length - 1);
  },
  clear: () => renderer.setFindMatches([], ''),
  focusScreen: () => focusTerminal(),
});
let config: TerminalConfig = { settings: SETTINGS_DEFAULTS, keyOverlay: false, host: 'vscode' };

// A double-byte session composes Japanese, Korean and Chinese text through the system's input
// method, which needs a text element under the keyboard focus (see ime.ts). Made when the
// session's settings say double-byte; a single-byte session keeps the focus on the terminal.
let ime: ImeInput | undefined;
const copyMemory = new CopyMemory();
/** Where the cursor is, for the input method's text element. */
let screenCursor: { row: number; col: number } | undefined;
function syncIme(): void {
  if (!config.settings.dbcs || ime) return;
  ime = new ImeInput({
    parent: viewport,
    cursorBox: () => {
      if (!screenCursor) return undefined;
      const box = renderer.cellBox(screenCursor.row, screenCursor.col);
      const c = canvas.getBoundingClientRect();
      const v = viewport.getBoundingClientRect();
      return { left: box.left + c.left - v.left + viewport.scrollLeft, top: box.top + c.top - v.top + viewport.scrollTop, width: box.width, height: box.height };
    },
    font: () => renderer.cssFont(),
    secret: () => cursorInHiddenField,
    commit: (text) => {
      if (overlay.visible) return;
      awaitingScreen = true;
      post({ type: 'text', text });
    },
  });
  // A click on the screen gives the focus to the terminal element: it belongs to the text element.
  terminal.addEventListener('focus', () => ime?.focus());
  // A press anywhere in the page leaves the focus on the text element (see pressKeepsFocus).
  document.addEventListener(
    'mousedown',
    (e) => {
      if (!pressKeepsFocus(e.target instanceof Element ? e.target : null, true)) return;
      e.preventDefault();
      ime?.focus();
    },
    true,
  );
  if (document.activeElement === terminal) ime.focus();
}
// The input method follows the field the cursor is in, as in IBM's clients (see
// imeForCursor). Asked for once when the cursor comes into a field, so a switch by hand lasts
// while the cursor stays there, and never while text is being composed. Only the desktop app
// on Windows can do it: every other host drops the message.
let imeAsked = '';
/** The field the input method was opened for, -1 when it was not opened from here. */
let imeOpenedFor = -1;
function syncImeState(s: ImeScreen): void {
  if (!ime || !config.settings.dbcsImeAuto || ime.isComposing) return;
  const want = imeForCursor(s);
  // Opened for a field of a screen that is gone: closed again, unless the new field decides.
  if (imeOpenedFor >= 0 && want.open === undefined && imeFieldGone(s, imeOpenedFor)) {
    imeOpenedFor = -1;
    imeAsked = `${want.field}:${want.open}`;
    post({ type: 'ime', open: false });
    return;
  }
  const key = `${want.field}:${want.open}`;
  if (key === imeAsked) return;
  imeAsked = key;
  if (want.open === undefined) return;
  imeOpenedFor = want.open ? want.field : -1;
  post({ type: 'ime', open: want.open });
}
/** The keyboard focus goes to the screen: to the input method's text element in a double-byte session. */
function focusTerminal(): void {
  if (ime) ime.focus();
  else terminal.focus();
}
let oia: OiaState = DEFAULT_OIA;
let status: ConnectionStatus = 'idle';
let statusDetail = '';
let keymap: Keymap = effectiveKeymap({});
const keyLines: string[] = [];

function post(message: WebviewToHost): void {
  vscode.postMessage(message);
}

/** The cursor of the last screen is in a non-display field: the key overlay names no keys typed there. */
let cursorInHiddenField = false;
/**
 * A key went to the host and the screen it produces (with the cursor's new place) has not
 * arrived yet: Tab into a password field, then a fast first letter. Until it arrives the
 * overlay treats the cursor as being in a non-display field.
 */
let awaitingScreen = false;

function logKey(line: string): void {
  if (!config.keyOverlay) return;
  keyLines.push(line);
  while (keyLines.length > 12) keyLines.shift();
  keylog.textContent = keyLines.join('\n');
}

function statusText(): string {
  switch (status) {
    case 'connected':
      return `● ${statusDetail}`;
    case 'connecting':
      return `… Connecting to ${statusDetail}`;
    case 'disconnected':
      return `○ Disconnected: ${statusDetail}`;
    default:
      return '○ Not connected';
  }
}

function pill(text: string, cls: string): HTMLSpanElement {
  const el = document.createElement('span');
  el.className = `pill ${cls}`;
  el.textContent = text;
  return el;
}

function renderOia(): void {
  oiaEl.replaceChildren();
  const left = document.createElement('span');
  left.className = 'left';
  if (config.settings.demoMode) left.append(pill(config.settings.demoLabel || 'DEMO', 'demo'));
  left.append(pill(statusText(), status === 'connected' ? 'status' : 'attention'));
  if (oia.deviceName) left.append(pill(oia.deviceName, 'info'));
  if (oia.inputInhibited === 'system') left.append(pill('X SYSTEM', 'attention'));
  if (oia.queuedKeys) left.append(pill(`Type-ahead ${oia.queuedKeys}`, 'info'));
  if (oia.inputInhibited === 'error') left.append(pill('X II  (Reset = Left Ctrl, or click / arrow keys)', 'error'));
  if (oia.insert) left.append(pill('INS', 'info'));
  if (oia.messageWaiting) left.append(pill('MW', 'info'));
  const right = document.createElement('span');
  right.className = 'right';
  const cursor = renderer.cursor;
  if (oia.message) right.append(pill(oia.message, oia.inputInhibited === 'error' ? 'error' : 'info'));
  if (cursor) right.append(pill(`${cursor.row + 1}/${cursor.col + 1}`, 'status'));
  oiaEl.append(left, right);
  oiaEl.classList.toggle('error', oia.inputInhibited === 'error');
}

let fontStyleEl: HTMLStyleElement | undefined;
function applyFontFace(face: { family: string; url: string } | undefined): void {
  fontStyleEl?.remove();
  fontStyleEl = undefined;
  if (!face) return;
  fontStyleEl = document.createElement('style');
  fontStyleEl.textContent = `@font-face { font-family: ${JSON.stringify(face.family)}; src: url(${JSON.stringify(face.url)}); }`;
  document.head.append(fontStyleEl);
  void document.fonts.load(`16px ${JSON.stringify(face.family)}`).then(() => renderer.setOptions({}));
}

/** Rule line toggled from the keyboard for this tab; undefined = follow the setting. */
let ruleLineOverride: boolean | undefined;

function toggleRuleLine(): void {
  ruleLineOverride = !(ruleLineOverride ?? config.settings.ruleLine);
  renderer.setOptions({ ruleLine: ruleLineOverride });
}

function applyConfig(): void {
  const st = config.settings;
  const root = document.documentElement.style;
  keymap = effectiveKeymap(st.keymap ?? {}, config.host);
  renderer.setTheme({
    background: st.colorBackground,
    cursor: st.colorCursor,
    colors: {
      green: st.colorGreen,
      white: st.colorWhite,
      red: st.colorRed,
      turquoise: st.colorTurquoise,
      yellow: st.colorYellow,
      pink: st.colorPink,
      blue: st.colorBlue,
    },
    backgrounds: {
      green: st.colorGreenBg,
      white: st.colorWhiteBg,
      red: st.colorRedBg,
      turquoise: st.colorTurquoiseBg,
      yellow: st.colorYellowBg,
      pink: st.colorPinkBg,
      blue: st.colorBlueBg,
    },
    activeField: st.colorActiveField,
    ruleLine: st.colorRuleLine,
    columnSeparator: st.colorColumnSeparator,
    blinkMapped: st.colorBlinkMapped,
    enhanced: {
      gradientStart: st.enhancedGradientStart,
      gradientEnd: st.enhancedGradientEnd,
      gradientAngle: st.enhancedGradientAngle,
      fieldBorder: st.enhancedFieldBorder,
      fieldFill: st.enhancedFieldFill,
      activeField: st.enhancedActiveField,
      cornerRadius: st.enhancedCornerRadius,
      textGlow: st.enhancedTextGlow,
      glowStrength: st.enhancedGlowStrength,
      glowColor: st.enhancedGlowColor,
      selectionStart: st.enhancedSelectionStart,
      selectionEnd: st.enhancedSelectionEnd,
      selectionText: st.enhancedSelectionText,
      selectionOpacity: st.enhancedSelectionOpacity,
      scanlines: st.enhancedScanlines,
      padding: st.enhancedPadding,
    },
  });
  renderer.setOptions({
    uiMode: st.uiMode,
    textWindows: st.enhancedTextWindows,
    autoFit: st.autoFit,
    fillWindow: st.fillWindow,
    screenOverflow: st.screenOverflow,
    enhancedInterface: st.enhancedInterface,
    fontFamily: st.fontFamily,
    fontSize: st.fontSize,
    fontStyle: st.fontStyle,
    textRendering: st.textRendering,
    columnSeparators: st.columnSeparators,
    cursorStyle: st.cursorStyle,
    cursorBlink: st.cursorBlink,
    blinkText: st.blinkText,
    ruleLine: ruleLineOverride ?? st.ruleLine,
    ruleLineStyle: st.ruleLineStyle,
    ruleLineFollowsCursor: st.ruleLineFollowsCursor,
    highlightActiveField: st.uiMode === 'classic' && st.colorActiveField !== st.colorBackground,
    watermarkType: st.watermarkType,
    watermarkText: st.watermarkText,
    watermarkOpacity: st.watermarkOpacity,
    watermarkPosition: st.watermarkPosition,
    watermarkPadding: st.watermarkPadding,
    watermarkX: st.watermarkX,
    watermarkY: st.watermarkY,
    watermarkOffsetX: st.watermarkOffsetX,
    watermarkOffsetY: st.watermarkOffsetY,
    underlineUrls: st.hotspotsUrl,
    keyButtons: st.hotspots3d || st.uiMode === 'enhanced',
    subfileScrollBar: st.subfileScrollBar,
    demoMode: st.demoMode,
    demoLabel: st.demoLabel,
    demoColor: st.demoColor,
  });
  root.setProperty('--demo-color', st.demoColor);
  renderer.setWatermarkImage(config.watermarkImageData ?? '');
  applyFontFace(config.fontFace);
  const crosshair = st.pointer === 'crosshair';
  canvas.style.cursor = crosshair ? 'crosshair' : 'default';
  viewport.style.cursor = crosshair ? 'crosshair' : 'default';
  document.body.classList.toggle('pointer-crosshair', crosshair);
  root.setProperty('--oia-status', st.colorOiaStatus);
  root.setProperty('--oia-info', st.colorOiaInfo);
  root.setProperty('--oia-attention', st.colorOiaAttention);
  root.setProperty('--oia-error', st.colorOiaError);
  root.setProperty('--oia-bg', st.colorOiaBackground);
  const bg = st.uiMode === 'enhanced' ? st.enhancedGradientStart : st.colorBackground;
  document.body.style.background = bg;
  terminal.style.background = bg;
  document.body.classList.toggle('enhanced', st.uiMode === 'enhanced');
  oiaEl.hidden = !st.showStatusLine;
  keylog.hidden = !config.keyOverlay;
  if (!config.keyOverlay) {
    keyLines.length = 0;
    keylog.textContent = '';
  }
  if (st.host) vscode.setState({ profile: st });
  renderOia();
}

window.addEventListener('message', (ev: MessageEvent<HostToWebview>) => {
  const msg = ev.data;
  switch (msg.type) {
    case 'screen':
      lastScreen = { rows: msg.screen.rows, cols: msg.screen.cols, fields: msg.screen.fields };
      hostMouseEvents = msg.screen.gui?.mouseEvents ?? [];
      cursorInHiddenField = snapshotCursorHidden(msg.screen);
      awaitingScreen = false;
      renderer.setScreen(msg.screen);
      screenCursor = msg.screen.cursor;
      ime?.place();
      syncImeState(msg.screen);
      findBar.refresh();
      renderOia();
      break;
    case 'oia':
      noteRefusals(msg.oia.refused);
      oia = msg.oia;
      renderOia();
      break;
    case 'config':
      config = msg.config;
      applyConfig();
      syncIme();
      break;
    case 'status':
      if (msg.status === 'connected' && status !== 'connected' && config.settings.dbcs) showBetaNote();
      status = msg.status;
      statusDetail = msg.detail;
      overlay.update(msg.status, msg.detail, msg.info);
      renderOia();
      break;
    case 'alarm':
      beep(880, 0.15, 0.3);
      break;
    case 'paste':
      // Asked for from the find bar's box: the text goes there, not to the screen.
      if (findBar.contains(document.activeElement)) findBar.insertText(msg.text);
      else pasteText(msg.text);
      break;
    case 'copySelection':
      copySelection();
      break;
    case 'focus':
      focusTerminal();
      break;
    case 'find':
      openFind();
      break;
  }
});

// Focus arriving at this frame (a tab switch, Alt+Tab back to the window) goes to the
// terminal, so typing works at once instead of after a click; the find bar's box keeps it
// when it had it (or was just opened from the Command Palette).
window.addEventListener('focus', () => {
  if (!findBar.contains(document.activeElement)) focusTerminal();
  // The window is back in front: the input method composes at the cursor again (see reseatsOnFocus).
  if (reseatsOnFocus(config.host, navigator.userAgent)) window.setTimeout(() => ime?.reseat(80), 150);
});

/**
 * The box the screen has to fit in. Measured from the border box minus the CSS padding,
 * so a scrollbar (zoomed-in screen) never changes the answer; clientWidth/Height would
 * shrink when a scrollbar appears and the screen would resize itself back and forth.
 */
function viewportBox(): { w: number; h: number } {
  const rect = viewport.getBoundingClientRect();
  const cs = getComputedStyle(viewport);
  const w = rect.width - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
  const h = rect.height - (parseFloat(cs.paddingTop) || 0) - (parseFloat(cs.paddingBottom) || 0);
  return { w: Math.floor(w), h: Math.floor(h) };
}

let lastBox = { w: 0, h: 0 };
let resizePending = false;
function fitToViewport(): void {
  const box = viewportBox();
  if (box.w === lastBox.w && box.h === lastBox.h) return;
  lastBox = box;
  renderer.resize(box.w, box.h);
  ime?.place();
}
new ResizeObserver(() => {
  // Several observations per frame (a side panel animating open) collapse into one layout.
  if (resizePending) return;
  resizePending = true;
  requestAnimationFrame(() => {
    resizePending = false;
    fitToViewport();
  });
}).observe(viewport);
fitToViewport();

let audio: AudioContext | undefined;
/**
 * A tone of `freq` Hz at `level` (1 = full scale). The levels sit where a system sound does:
 * at 0.03 and 0.08 the click and the tones could not be heard at an ordinary volume.
 */
function beep(freq: number, seconds: number, level: number): void {
  try {
    audio ??= new AudioContext();
    // Made before the page had a key or a click, the context waits: start it now.
    if (audio.state === 'suspended') void audio.resume();
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.frequency.value = freq;
    gain.gain.value = level;
    osc.connect(gain).connect(audio.destination);
    osc.start();
    osc.stop(audio.currentTime + seconds);
  } catch {
    // no audio device
  }
}

/** The session's count of refused keys and pastes at the last OIA; unknown until the first one, which never sounds. */
let lastRefused: number | undefined;
/**
 * The error sound: the count grew, so a key or a paste was refused since the last OIA. A new
 * session counts from 0 again, which only resets the mark.
 */
function noteRefusals(refused = 0): void {
  if (lastRefused !== undefined && refused > lastRefused && config.settings.errorSound) beep(330, 0.12, 0.3);
  lastRefused = refused;
}

/** Shift+Arrow selection, anchored at the cursor when it starts. */
let keyAnchor: { row: number; col: number } | undefined;
let keyEnd: { row: number; col: number } | undefined;
function extendKeyboardSelection(key: string): void {
  const size = renderer.size;
  const cursor = renderer.cursor;
  if (!size || !cursor) return;
  if (!keyAnchor) {
    keyAnchor = { ...cursor };
    keyEnd = { ...cursor };
    renderer.startSelection(cursor.row, cursor.col);
  }
  const end = keyEnd ?? cursor;
  const next = { row: end.row, col: end.col };
  if (key === 'ArrowUp') next.row = Math.max(0, end.row - 1);
  if (key === 'ArrowDown') next.row = Math.min(size.rows - 1, end.row + 1);
  if (key === 'ArrowLeft') next.col = Math.max(0, end.col - 1);
  if (key === 'ArrowRight') next.col = Math.min(size.cols - 1, end.col + 1);
  keyEnd = next;
  renderer.extendSelection(next.row, next.col);
}

// Key-ups of keys the terminal takes are cancelled too: an unhandled F10 key-up
// puts the window (Windows, or VS Code) into menu mode, and the next key press is
// spent leaving it — F10 had to be pressed twice. The same goes for a bare Alt: the
// terminal takes Alt+arrow chords, so the host must not see the Alt press and release
// on their own (VS Code's menu bar would take the focus).
//
// A modifier key bound on its own (Right Ctrl = New Line, Left Ctrl = Reset) acts here, on its
// release, when nothing else was pressed while it was down (see ModifierTap).
const modifierTap = new ModifierTap();
window.addEventListener(
  'keyup',
  (e) => {
    const info = toKeyEventInfo(e);
    const tapped = isBareModifier(info) && modifierTap.up(info.code);
    if (isPassThrough(info, keymap, config.host)) return;
    e.preventDefault();
    e.stopPropagation();
    if (tapped) terminalKey(info);
  },
  true,
);
for (const type of ['mousedown', 'wheel'] as const) window.addEventListener(type, () => modifierTap.cancel(), { capture: true, passive: true });
window.addEventListener('blur', () => modifierTap.cancel());

window.addEventListener(
  'keydown',
  (e) => {
    const info = toKeyEventInfo(e);
    // A key the input method is taking (a composition is running, or it starts one) is not the terminal's.
    if (ime && e.target === ime.element && isImeKey(e)) {
      modifierTap.cancel();
      return;
    }
    // Any other key while a modifier is down makes it a chord (Ctrl+V), not a tap.
    if (!e.repeat) modifierTap.key(info.code);
    // Keys typed in the find bar belong to it: its own keys and the clipboard keys are
    // handled here, everything else does what it does in any text box.
    if (findBar.contains(e.target)) {
      if (findBar.handleKey(e) || findBarKey(info)) {
        e.preventDefault();
        e.stopPropagation();
      }
      return;
    }
    if (info.shift && !info.ctrl && !info.alt && !info.meta && /^Arrow(Up|Down|Left|Right)$/.test(info.key)) {
      e.preventDefault();
      e.stopPropagation();
      extendKeyboardSelection(info.key);
      logKey(`${keyName(info)}  -> select`);
      return;
    }
    if (info.key !== 'Shift') {
      keyAnchor = undefined;
      keyEnd = undefined;
    }
    // A macro key is the host's: it wins over the keyboard map and over pass-through.
    if (config.macroKeys?.length && !isBareModifier(info)) {
      const name = keyName(info);
      if (config.macroKeys.includes(name)) {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) {
          logKey(`${name}  -> macro`);
          post({ type: 'macro', key: name });
        }
        return;
      }
    }
    if (isPassThrough(info, keymap, config.host)) {
      logKey(`${keyName(info)}  [${info.code}]  -> ${config.host === 'desktop' ? 'app' : 'VS Code'}`);
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    // A modifier on its own acts when it is released (the keyup handler above). A held one
    // auto-repeats: that changes nothing.
    if (isBareModifier(info)) {
      if (!e.repeat) modifierTap.down(info.code, otherModifierHeld(info));
      return;
    }
    const zoom = zoomActionFor(info);
    if (zoom) {
      const current = renderer.zoom;
      const next = zoom === 'reset' ? 1 : zoom === 'in' ? Math.min(4, current * 1.1) : Math.max(0.3, current / 1.1);
      renderer.setOptions({ zoom: next });
      showZoom(next);
      logKey(`${keyName(info)}  -> zoom ${next.toFixed(2)}`);
      return;
    }
    terminalKey(info);
  },
  { capture: true },
);

/** Another modifier key is down besides the one of this event (Shift does not count: Shift+Right Ctrl is a key name of its own). */
function otherModifierHeld(k: KeyEventInfo): boolean {
  return k.key === 'Control' ? k.alt || k.meta : k.key === 'Alt' ? k.ctrl || k.meta : k.ctrl || k.alt;
}

/** What a key the terminal took does: its text, its action, or nothing when the keyboard map has no entry. */
function terminalKey(info: KeyEventInfo): void {
  if (config.keyOverlay) post({ type: 'key', event: info });
  const result = classifyKey(info, keymap);
  // Copy, paste, find and the rule line are the terminal's own keys (the keymap decides
  // which): they work while disconnected too.
  if (result.kind === 'action' && (result.action === 'copy' || result.action === 'paste' || result.action === 'find' || result.action === 'rule')) {
    logKey(`${keyName(info)}  -> ${result.action}`);
    if (result.action === 'copy') copySelection();
    // Paste: the keydown is cancelled, so the browser never fires its own paste event;
    // the host reads the clipboard and answers with a 'paste' message.
    else if (result.action === 'paste') post({ type: 'paste' });
    else if (result.action === 'find') openFind();
    else toggleRuleLine();
    return;
  }
  if (config.settings.keyClick) beep(1200, 0.02, 0.15);
  // Not connected: the overlay takes Enter (reconnect) and Escape (stop); other keys go nowhere.
  if (overlay.visible) {
    overlay.handleKey(info.key);
    logKey(`${keyName(info)}  -> (not connected)`);
    return;
  }
  if (result.kind === 'text') {
    // The overlay never shows what goes into a password field.
    logKey(cursorInHiddenField || awaitingScreen ? '(key)  -> text, non-display field' : `${keyName(info)}  -> text`);
    awaitingScreen = true;
    post({ type: 'text', text: result.text });
  } else if (result.kind === 'action' && result.action === 'printScreen') {
    post({ type: 'printScreen' });
  } else if (result.kind === 'action') {
    logKey(`${keyName(info)}  -> ${result.action}`);
    awaitingScreen = true;
    post({ type: 'action', action: result.action });
  } else {
    logKey(`${keyName(info)}  -> (unmapped)`);
  }
}

/** The zoom level, bottom right of the screen for a moment after every change (Ctrl+wheel, Ctrl and +, -, 0). */
let zoomToast: HTMLDivElement | undefined;
let zoomToastTimer: ReturnType<typeof setTimeout> | undefined;
function showZoom(zoom: number): void {
  if (!zoomToast) {
    zoomToast = document.createElement('div');
    zoomToast.id = 'zoom-toast';
    zoomToast.setAttribute('role', 'status');
    viewport.append(zoomToast);
  }
  zoomToast.textContent = `${Math.round(zoom * 100)} %`;
  zoomToast.classList.add('show');
  if (zoomToastTimer) clearTimeout(zoomToastTimer);
  zoomToastTimer = setTimeout(() => zoomToast?.classList.remove('show'), 1200);
}

// The double-byte display is new. Once per tab, when its session is connected, a note says so
// and asks for a report when a screen looks wrong. A click puts it away; it goes by itself.
let betaNoteShown = false;
function showBetaNote(): void {
  if (betaNoteShown) return;
  betaNoteShown = true;
  const note = document.createElement('div');
  note.id = 'beta-note';
  note.setAttribute('role', 'status');
  note.textContent =
    `Double-byte display (beta), host code page ${config.settings.dbcsCodePage}. ` +
    'Does a screen look wrong, or does typing not work as it should? Please open an issue on the GitHub page of the project; a saved trace or diagnostic report helps.';
  viewport.append(note);
  const hide = (): void => note.classList.remove('show');
  note.addEventListener('click', hide);
  setTimeout(() => note.classList.add('show'), 50);
  setTimeout(hide, 12000);
}

let wheelAccum = 0;
viewport.addEventListener(
  'wheel',
  (e) => {
    if (e.ctrlKey) {
      e.preventDefault();
      const current = renderer.zoom;
      const next = e.deltaY < 0 ? Math.min(4, current * 1.1) : Math.max(0.3, current / 1.1);
      renderer.setOptions({ zoom: next });
      showZoom(next);
      return;
    }
    if (!config.settings.mouseWheelPaging) return;
    e.preventDefault();
    wheelAccum += e.deltaY;
    if (Math.abs(wheelAccum) >= 100) {
      pageKey(wheelAccum > 0);
      wheelAccum = 0;
    }
  },
  { passive: false },
);

function cellFromMouse(e: MouseEvent): { row: number; col: number } | undefined {
  const rect = canvas.getBoundingClientRect();
  return renderer.cellAt(e.clientX - rect.left, e.clientY - rect.top);
}

/** Hotspot handling for a click; returns true when the click was consumed. */
function handleHotspot(cell: { row: number; col: number }): boolean {
  const st = config.settings;
  const line = renderer.rowText(cell.row);
  if (st.hotspotsUrl) {
    const url = urlAt(line, cell.col);
    if (url) {
      post({ type: 'openUrl', url });
      return true;
    }
  }
  const hs = hotspotForClick(line, cell.col, { pf: st.hotspotsPF, fp: st.hotspotsFP, f: st.hotspotsF, number: st.hotspotsNumber });
  if (!hs) return false;
  if (hs.kind === 'key') post({ type: 'action', action: hs.action });
  else {
    post({ type: 'action', action: 'home' });
    post({ type: 'text', text: hs.text });
    post({ type: 'action', action: 'enter' });
  }
  return true;
}

let lastScreen: { rows: number; cols: number; fields: Array<{ start: number; length: number; bypass: boolean }> } | undefined;
/** Pointer event codes the host programmed (Programmable Mouse Buttons). */
let hostMouseEvents: number[] = [];

/**
 * 5250 pointer event code for a mouse event: 1-3 left (pressed, released, double click),
 * 4-6 right, 7-9 middle, +9 with Shift. Undefined for other buttons.
 */
function mouseEventCode(e: MouseEvent, kind: 'down' | 'up' | 'dbl'): number | undefined {
  const base = e.button === 0 ? 1 : e.button === 2 ? 4 : e.button === 1 ? 7 : undefined;
  if (base === undefined) return undefined;
  return base + (kind === 'down' ? 0 : kind === 'up' ? 1 : 2) + (e.shiftKey ? 9 : 0);
}

/** Reports a pointer event the host asked for; true when it was one. */
function hostMouseEvent(e: MouseEvent, kind: 'down' | 'up' | 'dbl'): boolean {
  const code = mouseEventCode(e, kind);
  if (code === undefined || !hostMouseEvents.includes(code)) return false;
  const cell = cellFromMouse(e);
  if (!cell) return false;
  e.preventDefault();
  post({ type: 'mouse', event: code, row: cell.row, col: cell.col });
  return true;
}
canvas.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  // A host that asked for the right button gets it; otherwise the screen's own menu.
  if (hostMouseEvents.some((c) => c === 4 || c === 5 || c === 6 || c === 13 || c === 14 || c === 15)) return;
  showContextMenu(e.clientX, e.clientY);
});
canvas.addEventListener('mouseup', (e) => {
  hostMouseEvent(e, 'up');
});

/** Selects what a double-click or a triple-click picks at the pointer, kept inside the input field when there is one. */
function selectAtClick(e: MouseEvent, pick: typeof doubleClickRange): void {
  const cell = cellFromMouse(e);
  if (!cell || !lastScreen) return;
  const field = fieldRanges(lastScreen).find((r) => r.row === cell.row && !r.bypass && cell.col >= r.col && cell.col < r.col + r.length);
  const range = pick(renderer.rowText(cell.row), cell.col, field && { col: field.col, length: field.length });
  if (range) renderer.selectRange(cell.row, range.start, range.end);
}

/**
 * Double-click: inside a quoted string, the text between the quotes; on a word, the word
 * without the punctuation that ends it; on a blank inside an input field, that field's run on
 * the row (a PDM or SEU line, a 30-byte description); on a blank elsewhere, nothing.
 */
canvas.addEventListener('dblclick', (e) => {
  e.preventDefault();
  if (hostMouseEvent(e, 'dbl')) return;
  selectAtClick(e, doubleClickRange);
});

/** Triple-click: everything between the blanks around the pointer, quotes and punctuation included. */
canvas.addEventListener('click', (e) => {
  if (e.detail !== 3 || e.button !== 0) return;
  const code = mouseEventCode(e, 'down');
  if (code !== undefined && hostMouseEvents.includes(code)) return;
  selectAtClick(e, tripleClickRange);
});

function canvasPoint(e: MouseEvent): { x: number; y: number } {
  const rect = canvas.getBoundingClientRect();
  return { x: e.clientX - rect.left, y: e.clientY - rect.top };
}

/** Page Down or Page Up to the host. */
function pageKey(forward: boolean): void {
  post({ type: 'action', action: forward ? 'pageDown' : 'pageUp' });
}

/** Sends one scroll request for a scroll bar part: arrows one row, the track a page. */
function scrollRequest(target: ScrollBarTarget): void {
  const forward = target.hit.part === 'forward' || (target.hit.part === 'track' && target.hit.forward);
  if (target.ref.kind === 'subfile') {
    pageKey(forward);
    return;
  }
  const increment = target.hit.part === 'track' ? 0 : 1;
  post({ type: 'scroll', addr: target.ref.bar.addr, forward, increment });
}

let dragging = false;
/**
 * Where the left button went down (page pixels and cell), and whether the press has become
 * a selection drag. Until it has, the press is a click and moves the cursor on release.
 */
let press: { x: number; y: number; cell: { row: number; col: number }; selecting: boolean } | undefined;
/** A host scroll bar thumb being dragged: where it started and what it stands for. */
let thumbDrag: { target: ScrollBarTarget; startPx: number; units: number } | undefined;
canvas.addEventListener('mousedown', (e) => {
  // Scroll bars first, then pointer events the host programmed, then the ordinary click.
  const p0 = canvasPoint(e);
  if (e.button === 0 && renderer.scrollBarAt(p0.x, p0.y) === undefined && hostMouseEvent(e, 'down')) {
    focusTerminal();
    return;
  }
  if (e.button !== 0) {
    hostMouseEvent(e, 'down');
    return;
  }
  focusTerminal();
  const p = canvasPoint(e);
  const target = renderer.scrollBarAt(p.x, p.y);
  if (target) {
    e.preventDefault();
    // The thumb is dragged, on both kinds of bar; a click on it that does not move does nothing.
    if (target.hit.part === 'thumb') {
      thumbDrag = { target, startPx: target.geometry.horizontal ? p.x : p.y, units: 0 };
    } else {
      scrollRequest(target);
    }
    return;
  }
  const cell = cellFromMouse(e);
  if (!cell) return;
  dragging = true;
  press = { x: e.clientX, y: e.clientY, cell, selecting: false };
  keyAnchor = undefined;
  keyEnd = undefined;
  renderer.startSelection(cell.row, cell.col);
});
window.addEventListener('mousemove', (e) => {
  if (thumbDrag) {
    const { target, startPx } = thumbDrag;
    const p = canvasPoint(e);
    if (target.ref.kind !== 'host') {
      // A bar beside a More... list scrolls in pages.
      const pages = renderer.subfileBar(target.ref.index);
      thumbDrag.units = dragUnits(target.geometry, p.y - startPx, pages.total, pages.pos, 1);
      renderer.setSubfilePreview(target.ref.index, pages.pos + thumbDrag.units);
      return;
    }
    const bar = target.ref.bar;
    const page = bar.horizontal ? bar.size - 2 : bar.size;
    thumbDrag.units = dragUnits(target.geometry, target.geometry.horizontal ? (p.x - startPx) / renderer.scaleX : p.y - startPx, bar.total, bar.pos, page);
    renderer.setThumbPreview(bar.addr, bar.pos + thumbDrag.units);
    return;
  }
  if (!dragging) {
    // Hover feedback on scroll bars (only while the mouse is over the canvas).
    if (e.target === canvas) {
      const p = canvasPoint(e);
      const target = renderer.scrollBarAt(p.x, p.y);
      renderer.setScrollHover(target);
      canvas.style.cursor = target ? 'pointer' : config.settings.pointer === 'crosshair' ? 'crosshair' : 'default';
    }
    return;
  }
  const cell = cellFromMouse(e);
  if (!cell || !press) return;
  // A hand that moves a pixel while it clicks must not turn the click into a one-cell
  // selection: a click that ends with a selection does not move the cursor.
  if (!press.selecting) {
    if (!startsDrag(press, { x: e.clientX, y: e.clientY }, press.cell, cell)) return;
    press.selecting = true;
  }
  renderer.extendSelection(cell.row, cell.col);
});
canvas.addEventListener('mouseleave', () => renderer.setScrollHover(undefined));
window.addEventListener('mouseup', (e) => {
  if (thumbDrag) {
    const { target, units } = thumbDrag;
    thumbDrag = undefined;
    renderer.clearThumbPreview();
    if (target.ref.kind === 'host' && units !== 0) {
      post({ type: 'scroll', addr: target.ref.bar.addr, forward: units > 0, increment: Math.abs(units) });
    } else if (target.ref.kind === 'subfile') {
      // One page key per page the thumb was moved; the host answers them in turn.
      for (let i = 0; i < Math.abs(units); i++) pageKey(units > 0);
    }
    return;
  }
  if (!dragging) return;
  dragging = false;
  renderer.endSelection();
  const wasDrag = press?.selecting ?? false;
  // A click goes to the cell it was pressed on, even when the release slipped a pixel
  // into the neighbouring cell.
  const cell = wasDrag ? cellFromMouse(e) : press?.cell;
  press = undefined;
  if (wasDrag || renderer.hasSelection || !cell) return;
  if (handleHotspot(cell)) return;
  // A plain click moves the cursor.
  renderer.setCursor(cell.row, cell.col);
  screenCursor = cell;
  ime?.place();
  renderer.setRuleCell(cell.row, cell.col);
  renderOia();
  post({ type: 'click', row: cell.row, col: cell.col });
  if (config.settings.enterAtCursorClick) post({ type: 'action', action: 'enter' });
});

/** Copies the selection (or the whole screen) through the host clipboard. */
function copySelection(): void {
  post({ type: 'copy', text: copiedText() });
  if (!config.settings.copyKeepSelection) renderer.clearSelection();
}

/** The selection for the clipboard; what it is when typed back into a field is remembered (see CopyMemory). */
function copiedText(): string {
  const { shown, typed } = renderer.selectedTexts(config.settings.copyTrimTrailing);
  copyMemory.copied(shown, typed);
  return shown;
}

/** Hands clipboard text to the engine, which pastes it as a block at the cursor with the paste settings. */
function pasteText(clipboard: string): void {
  if (!clipboard) return;
  const text = copyMemory.forPaste(clipboard);
  const st = config.settings;
  post({
    type: 'pasteText',
    text,
    options: {
      fieldWrap: st.pasteFieldWrap,
      stopAtProtected: st.pasteStopAtProtected,
      moveCursorToEnd: st.pasteMoveCursorToEnd,
      tabMode: st.pasteTabMode,
      tabSpaces: st.pasteTabSpaces,
      tabColumns: st.pasteTabColumns,
    },
  });
}

/** Fill over find matches: the VS Code theme's find highlight, or the Dark+ one (the desktop app has no theme). */
function findFill(): string {
  return getComputedStyle(document.documentElement).getPropertyValue('--vscode-editor-findMatchHighlightBackground').trim() || 'rgba(234, 92, 0, 0.33)';
}

/** Opens find on screen; text selected on one row becomes the text to find. */
function openFind(): void {
  const r = renderer.selectionBounds;
  const seed = r && r.row1 === r.row2 ? renderer.selectedText().trim() : '';
  findBar.open(seed || undefined, r && seed ? { row: r.row1, col: r.col1 } : undefined);
}

/**
 * Clipboard keys, the Find key and the roll keys pressed in the find bar. VS Code sees keys
 * pressed in this page too, and the shadow bindings in package.json silence Ctrl+C, Ctrl+V and
 * Ctrl+X there, so the box copies and pastes through the host clipboard, as the screen does.
 * Page Up and Page Down roll the screen, so the search follows a listing page after page.
 * True when the key was used.
 */
function findBarKey(info: KeyEventInfo): boolean {
  if ((info.ctrl || info.meta) && !info.alt && !info.shift && info.key.toLowerCase() === 'x') {
    const text = findBar.selectedText();
    if (text) {
      post({ type: 'copy', text });
      findBar.deleteSelection();
    }
    return true;
  }
  const result = classifyKey(info, keymap);
  if (result.kind !== 'action') return false;
  if (result.action === 'copy') {
    const text = findBar.selectedText();
    if (text) post({ type: 'copy', text });
    return true;
  }
  if (result.action === 'paste') {
    post({ type: 'paste' });
    return true;
  }
  if (result.action === 'find') {
    findBar.open();
    return true;
  }
  if ((result.action === 'pageUp' || result.action === 'pageDown') && !overlay.visible) {
    pageKey(result.action === 'pageDown');
    return true;
  }
  return false;
}

// Paste from a context menu or the host's Edit > Paste.
document.addEventListener('paste', (e) => {
  // Into the find bar's box: the browser pastes it there.
  if (findBar.contains(e.target)) return;
  const text = e.clipboardData?.getData('text/plain');
  if (!text) return;
  e.preventDefault();
  pasteText(text);
});

// Copy from the host's Edit > Copy (VS Code routes Cmd+C / Ctrl+C in a webview this way too):
// the selection, or the whole screen, as the Copy key does.
document.addEventListener('copy', (e) => {
  if (findBar.contains(e.target) || !lastScreen || !e.clipboardData) return;
  e.clipboardData.setData('text/plain', copiedText());
  e.preventDefault();
  if (!config.settings.copyKeepSelection) renderer.clearSelection();
});

// Right-click menu on the screen: Copy (the selection, or the screen), Paste, Select All
// (the three things ACS offers there), Paste Next (on the ACS Edit menu) and Find. Escape,
// a click elsewhere or losing focus closes it.
const contextMenu = document.createElement('div');
contextMenu.id = 'ctx-menu';
contextMenu.hidden = true;
document.body.append(contextMenu);

function hideContextMenu(): void {
  contextMenu.hidden = true;
}

function showContextMenu(x: number, y: number): void {
  contextMenu.replaceChildren();
  const item = (label: string, enabled: boolean, run: () => void): void => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.disabled = !enabled;
    b.addEventListener('click', () => {
      hideContextMenu();
      // Focus first: Find moves the keyboard on to its box.
      focusTerminal();
      run();
    });
    contextMenu.append(b);
  };
  const live = lastScreen !== undefined;
  item(renderer.hasSelection ? 'Copy' : 'Copy Screen', live, () => copySelection());
  item('Paste', live, () => post({ type: 'paste' }));
  // Grey until a paste leaves text over, as in ACS.
  item('Paste Next', live && oia.pasteNext === true, () => post({ type: 'action', action: 'pasteNext' }));
  item('Select All', live, () => renderer.selectAll());
  item('Find', live, () => openFind());
  contextMenu.hidden = false;
  contextMenu.style.left = `${Math.max(0, Math.min(x, window.innerWidth - contextMenu.offsetWidth - 4))}px`;
  contextMenu.style.top = `${Math.max(0, Math.min(y, window.innerHeight - contextMenu.offsetHeight - 4))}px`;
}

document.addEventListener('mousedown', (e) => {
  if (!contextMenu.hidden && !contextMenu.contains(e.target as Node)) hideContextMenu();
});
document.addEventListener(
  'keydown',
  (e) => {
    if (e.key === 'Escape' && !contextMenu.hidden) {
      e.stopPropagation();
      hideContextMenu();
    }
  },
  true,
);
window.addEventListener('blur', hideContextMenu);

focusTerminal();
renderOia();
post({ type: 'ready' });
