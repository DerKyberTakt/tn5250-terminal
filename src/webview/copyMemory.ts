/**
 * Copy on a double-byte screen puts a blank on the clipboard where a shift-out or shift-in
 * character stands, so the text lines up in another program as it does on the screen. Typed
 * back into a 5250 field those blanks would stay, and the field adds shift characters of its
 * own: the text comes out longer than it was and may not fit. So the terminal remembers what
 * it copied last in both forms, and a paste of that same clipboard text types the form
 * without the blanks. Text from anywhere else is pasted as it is.
 *
 * The other terminals of the same program (tabs, windows) hear of a copy through a
 * BroadcastChannel; nothing is written to storage.
 */
export class CopyMemory {
  private last: { shown: string; typed: string } | undefined;
  private readonly channel: BroadcastChannel | undefined;

  constructor(name = 'tn5250-copy') {
    try {
      this.channel = new BroadcastChannel(name);
      this.channel.onmessage = (e: MessageEvent): void => {
        const d = e.data as { shown?: unknown; typed?: unknown } | null;
        this.last = d && typeof d.shown === 'string' && typeof d.typed === 'string' ? { shown: d.shown, typed: d.typed } : undefined;
      };
    } catch {
      this.channel = undefined;
    }
  }

  /** A copy went to the clipboard as `shown`; typed into a field it is `typed`. */
  copied(shown: string, typed: string): void {
    this.last = shown === typed ? undefined : { shown, typed };
    try {
      this.channel?.postMessage(this.last ?? null);
    } catch {
      // Another terminal then pastes the text as it is on the clipboard.
    }
  }

  /** The text to type for a paste of `text`. */
  forPaste(text: string): string {
    const l = this.last;
    return l && lines(text) === lines(l.shown) ? l.typed : text;
  }

  close(): void {
    this.channel?.close();
  }
}

/** Line ends as one character, and none at the end: the clipboard may hand them back changed. */
const lines = (text: string): string => text.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
