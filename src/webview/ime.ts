/**
 * Input method editor (IME) for a double-byte session: Japanese, Korean and Chinese text is
 * composed by the operating system before it reaches a program, and the system composes only
 * into an element that takes text. The terminal draws on a canvas, so a double-byte session
 * keeps a text area of one character position at the cursor: invisible until a composition
 * starts, it then shows the text being composed where it will be typed, and hands the
 * committed text to the terminal. Keys the input method does not take are the terminal's as
 * always; a single-byte session has no such element and nothing changes for it.
 */

export interface ImeBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface ImeHost {
  /** The element the text area lives in; positions are relative to it. */
  parent: HTMLElement;
  /** The cursor's character position in `parent`, in CSS pixels; undefined while there is no screen. */
  cursorBox(): ImeBox | undefined;
  /** The CSS font of the screen text at its current size. */
  font(): string;
  /** Committed text: typed at the cursor. */
  commit(text: string): void;
  /** The cursor is in a field that does not show what is typed (a password): the text being composed is not shown either. */
  secret(): boolean;
}

/** The keys that switch an input method on, off or between its modes (Japanese, Korean and Chinese keyboards). */
const IME_MODE_KEYS = new Set([
  'Convert',
  'NonConvert',
  'KanaMode',
  'KanjiMode',
  'Hiragana',
  'Katakana',
  'HiraganaKatakana',
  'Zenkaku',
  'Hankaku',
  'ZenkakuHankaku',
  'Alphanumeric',
  'Romaji',
  'Eisu',
  'HangulMode',
  'HanjaMode',
  'JunjaMode',
  'ModeChange',
  'Compose',
  'AllCandidates',
  'PreviousCandidate',
  'CodeInput',
  'FinalMode',
]);

/** A key press the input method is handling or that belongs to it: the terminal must leave it alone. */
export function isImeKey(e: { isComposing?: boolean; key: string; keyCode?: number }): boolean {
  return e.isComposing === true || e.key === 'Process' || e.keyCode === 229 || IME_MODE_KEYS.has(e.key);
}

/**
 * The window came back to the front (Alt+Tab, a click on another window and back, a click on
 * its title bar) in the desktop app on Windows. The web view (WebView2) has the keyboard focus
 * again, but the system no longer composes in the text element: it composes in a window of
 * its own at a corner of the screen, until the element loses the focus and gets it again
 * (minimising and restoring the window did the same). So the element is re-seated a moment
 * after the window is active. Not in VS Code (the same page composes at the cursor there)
 * and not on the other systems, where this was never seen.
 */
export function reseatsOnFocus(host: string, userAgent: string): boolean {
  return host === 'desktop' && userAgent.includes('Windows');
}

/** The element is re-seated only while it has the focus and nothing is being composed. */
export function reseatWanted(composing: boolean, hasFocus: boolean): boolean {
  return !composing && hasFocus;
}

/**
 * After the gap the element takes the focus back, unless something else took it meanwhile
 * (the find bar, a control): `active` is the tag of the element with the focus, null for none.
 */
export function reseatTakesBack(active: string | null): boolean {
  return active === null || active.toUpperCase() === 'BODY';
}

/** What a press of a mouse button may give the focus to: the controls of the page that take it themselves. */
const PRESS_TAKES_FOCUS = 'input, textarea, select, button, a[href], [contenteditable]';

/**
 * A press of a mouse button (any of them) in the terminal page, in a session that has the
 * input method's text element: the press must not move the keyboard focus, unless it is on a
 * control that takes the focus itself (the find bar's box, a button). Left to itself the
 * browser takes the focus to the terminal element, whose focus listener hands it straight
 * back to the text element. After that bounce the web view of the desktop app on Windows
 * (WebView2) no longer composes in the text element: the system composes in a window of its
 * own at a corner of the screen until the window is minimised and restored. The caller
 * cancels the press's default action and gives the text element the focus itself.
 */
export function pressKeepsFocus(target: { closest(selector: string): unknown } | null, hasIme: boolean): boolean {
  return hasIme && !target?.closest(PRESS_TAKES_FOCUS);
}

/**
 * The field the input method was opened for (its first position) is no longer an entry field
 * that asks for it: another screen has come. The input method is then closed again, so the
 * command line after a program with double-byte fields is typed in single-byte letters. A
 * move to another field of the same screen is not this: there the state stays (see
 * imeForCursor).
 */
export function imeFieldGone(s: ImeScreen, openedFor: number): boolean {
  return !s.fields.some((f) => f.start === openedFor && !f.bypass && (f.takes === 'dbcs' || f.takes === 'kana'));
}

/** The part of a screen the input method's state is decided from. */
export interface ImeScreen {
  cols: number;
  cursor: { row: number; col: number };
  fields: ReadonlyArray<{ start: number; length: number; bypass: boolean; takes?: 'dbcs' | 'mixed' | 'kana' }>;
}

/**
 * The input method for the field the cursor is in, as IBM's clients set it: open in a field
 * that takes only double-byte text (J, G) and in a Katakana field (half-width katakana comes
 * from the input method too), closed in every other single-byte field (A, numeric), and left
 * as it is (`open` undefined) in a field that takes both kinds (E, O), in an output field and
 * outside the fields. `field` is the field's first position, -1 outside the entry fields:
 * the state is asked for when it changes, so a switch by hand lasts while the cursor stays.
 */
export function imeForCursor(s: ImeScreen): { field: number; open: boolean | undefined } {
  const at = s.cursor.row * s.cols + s.cursor.col;
  const f = s.fields.find((x) => !x.bypass && at >= x.start && at < x.start + x.length);
  if (!f) return { field: -1, open: undefined };
  if (f.takes === 'mixed') return { field: f.start, open: undefined };
  return { field: f.start, open: f.takes === 'dbcs' || f.takes === 'kana' };
}

export class ImeInput {
  readonly element: HTMLTextAreaElement;
  private composing = false;

  constructor(private readonly host: ImeHost) {
    const el = document.createElement('textarea');
    el.id = 'ime-input';
    el.rows = 1;
    el.wrap = 'off';
    el.setAttribute('aria-label', 'Terminal input');
    el.setAttribute('autocapitalize', 'off');
    el.setAttribute('autocomplete', 'off');
    el.setAttribute('autocorrect', 'off');
    el.spellcheck = false;
    this.element = el;
    host.parent.append(el);
    el.addEventListener('compositionstart', () => {
      this.composing = true;
      el.classList.add('composing');
      el.classList.toggle('secret', host.secret());
      this.place();
    });
    el.addEventListener('compositionupdate', () => this.grow());
    el.addEventListener('compositionend', (e) => {
      this.composing = false;
      el.classList.remove('composing');
      const text = e.data || el.value;
      el.value = '';
      this.place();
      if (text) host.commit(text);
    });
    // Text that arrives with no composition: a full-width character an input method types
    // straight through, or the system's emoji panel.
    el.addEventListener('input', (e) => {
      if (this.composing || (e as InputEvent).isComposing) {
        this.grow();
        return;
      }
      const text = el.value;
      el.value = '';
      if (text) host.commit(text);
    });
  }

  get isComposing(): boolean {
    return this.composing;
  }

  focus(): void {
    this.element.focus({ preventScroll: true });
  }

  /** Lets go of the focus and takes it again after `gap` ms (see reseatsOnFocus). */
  reseat(gap: number): void {
    const el = this.element;
    if (!reseatWanted(this.composing, document.activeElement === el)) return;
    el.blur();
    window.setTimeout(() => {
      if (reseatTakesBack(document.activeElement?.tagName ?? null)) el.focus({ preventScroll: true });
    }, gap);
  }

  /** Puts the text area on the cursor's position; while a composition runs it stays where it began. */
  place(): void {
    if (this.composing && this.element.value !== '') return;
    const box = this.host.cursorBox();
    if (!box) return;
    const el = this.element;
    el.style.left = `${box.left}px`;
    el.style.top = `${box.top}px`;
    el.style.height = `${box.height}px`;
    el.style.lineHeight = `${box.height}px`;
    el.style.font = this.host.font();
    el.style.width = `${Math.max(box.width, 2)}px`;
    el.dataset.cell = String(box.width);
  }

  /** Wide enough for the text being composed, and one position more for the caret. */
  private grow(): void {
    const el = this.element;
    const cell = Number(el.dataset.cell) || 10;
    el.style.width = `${Math.max(2, composedCells(el.value) + 1) * cell}px`;
  }
}

/**
 * The character positions text takes while it is composed: two for a full-width character
 * (kana, ideographs, Hangul, full-width forms), one for the rest, half-width katakana and
 * Latin letters among them. The box was two positions for every character, twice the width
 * of half-width text.
 */
export function composedCells(text: string): number {
  let n = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    const half = cp < 0x1100 || (cp > 0x115f && cp < 0x2e80) || (cp >= 0xff61 && cp <= 0xffdc) || (cp >= 0xffe8 && cp <= 0xffee);
    n += half ? 1 : 2;
  }
  return n;
}
