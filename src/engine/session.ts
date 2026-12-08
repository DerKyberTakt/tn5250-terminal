import type { PasteSettings } from '../shared/screenText';
import { CodePage } from './codepage';
import { AID_ROLL_DOWN, AID_ROLL_UP, DataStreamProcessor } from './datastream';
import {
  OP_CANCEL_INVITE,
  OP_MESSAGE_LIGHT_OFF,
  OP_MESSAGE_LIGHT_ON,
  OP_PUT_GET,
  buildRecord,
  parseRecord,
} from './gds';
import { DBCS_TERMINAL_TYPE, DbcsDecoder, dbcsEnvironment, type DbcsTables } from './dbcs';
import { Keyboard } from './keyboard';
import { detectPcCommand, type PcCommandRequest } from './pco';
import { Screen } from './screen';
import { parseStartupResponse, type StartupResponse } from './startupResponse';
import { TerminalState } from './state';
import { TelnetSession } from './telnet';
import type { KeyAction } from '../shared/keymap';
import type { OiaState, ScreenSnapshot } from '../shared/protocol';

export interface SessionOptions {
  /** '24x80' negotiates IBM-3179-2, '27x132' negotiates IBM-3477-FC. */
  screenSize?: '24x80' | '27x132';
  codePage?: number;
  deviceName?: string;
  /** KBDTYPE override for NEW-ENVIRON; empty = from the code page. */
  keyboardType?: string;
  /** Keep keys pressed while the keyboard is locked (X SYSTEM) and replay them when the host unlocks it. */
  typeAhead?: boolean;
  /** Answer the host's Query as an enhanced-interface device (GUI windows drawn by the terminal). Default on. */
  enhanced?: boolean;
  /**
   * Double-byte display (beta): the tables of the host code page `codePage` (930, 939, 1399,
   * 933, 1364, 935, 1388, 937 or 1371). The session then announces IBM-5555-C01 (for both
   * screen sizes), sends IBMIGCFEAT and the keyboard values, tells the host in the Query reply
   * what it can do (double-byte text, the graphic data type, grid lines, 27 x 132 when
   * `screenSize` asks for it), and reads and types SO ... SI text.
   */
  dbcs?: DbcsTables;
  /** Kerberos services token for automatic sign-on (IBMTICKET, RFC 4777 section 6). */
  kerberosTicket?: Uint8Array;
}

/** Most keys kept while the keyboard is locked; ACS keeps a similar small buffer. */
export const TYPE_AHEAD_LIMIT = 256;

type QueuedKey = { kind: 'press'; action: KeyAction } | { kind: 'type'; text: string } | { kind: 'paste'; text: string; options: PasteSettings };

/** Keys that act immediately even while the keyboard is locked. */
const IMMEDIATE_ACTIONS = new Set<KeyAction>(['reset', 'attn', 'sysreq', 'testRequest', 'printScreen']);

export interface SessionEvents {
  /**
   * Bytes to write to the socket. `forTrace` is the same frame with the data of non-display
   * fields (passwords) blanked, for traces and logs; when absent the frame holds no secret.
   */
  send(bytes: Uint8Array, forTrace?: Uint8Array): void;
  /** The screen or status changed. */
  update?(): void;
  alarm?(): void;
  trace?(line: string): void;
  /** A protocol error; the session should be closed. */
  error?(err: Error): void;
  /**
   * The host wrote a PC Organizer request (STRPCCMD) and waits for Enter. Return true to
   * take it over: the screen is then not published, and the host must `press('enter')`
   * once the command was run (or refused). False shows the host's fallback screen.
   */
  pcCommand?(request: PcCommandRequest): boolean;
  /** The host answered the device negotiation with a Startup Response Record (asked for with a Kerberos ticket). */
  startupResponse?(response: StartupResponse): void;
}

/**
 * A 5250 display session: telnet framing, data stream processing and the
 * screen model, with no I/O of its own. Feed it socket bytes; it emits bytes
 * to send through `events.send`.
 */
export class Session5250 {
  readonly screen = new Screen();
  readonly state = new TerminalState();
  readonly codePage: CodePage;
  readonly terminalType: string;
  readonly processor: DataStreamProcessor;
  readonly keyboard: Keyboard;
  private readonly telnet: TelnetSession;
  deviceName = '';
  typeAhead: boolean;
  private queue: QueuedKey[] = [];
  /** What the last paste left over and that paste's settings: Paste Next puts it at the cursor. */
  private pasteRest: { text: string; options: PasteSettings } | undefined;
  /** A PC Organizer request is being handled: nothing is published until the host writes again. */
  private quiet = false;
  /** The page key that went to the host and is not answered yet (1 = Page Down, -1 = Page Up). */
  private pageSent: 1 | -1 | 0 = 0;
  /** While a screen is published: the page key it answers. */
  private paged: 1 | -1 | 0 = 0;

  /** Double-byte beta: set when the session was given tables and a known double-byte code page. */
  readonly dbcs: DbcsDecoder | undefined;
  /** A Kerberos ticket goes out with this session, so the host answers with a Startup Response Record. */
  private readonly expectsStartupResponse: boolean;

  constructor(
    options: SessionOptions,
    private readonly events: SessionEvents,
  ) {
    const environment = options.dbcs ? dbcsEnvironment(options.codePage ?? 0, options.keyboardType ?? '') : undefined;
    this.dbcs = options.dbcs && environment ? new DbcsDecoder(options.codePage as number, options.dbcs) : undefined;
    this.codePage = this.dbcs ? this.dbcs.codePage : CodePage.get(options.codePage ?? 37);
    this.screen.dbcs = this.dbcs;
    const wide = options.screenSize === '27x132';
    this.terminalType = this.dbcs ? DBCS_TERMINAL_TYPE : wide ? 'IBM-3477-FC' : 'IBM-3179-2';
    this.deviceName = options.deviceName ?? '';
    this.expectsStartupResponse = options.kerberosTicket !== undefined;
    this.typeAhead = options.typeAhead ?? true;
    this.processor = new DataStreamProcessor(
      this.screen,
      this.state,
      { terminalType: this.terminalType, enhanced: options.enhanced ?? true, dbcs: this.dbcs !== undefined, wide },
      this.codePage,
      { alarm: () => this.events.alarm?.(), trace: this.events.trace ? (l) => this.events.trace?.(l) : undefined },
    );
    this.keyboard = new Keyboard(this.screen, this.state, this.processor, this.codePage, {
      send: (opcode, flags1, data) => this.sendRecord(opcode, flags1, data, this.processor.takeSecretRanges()),
    });
    this.telnet = new TelnetSession(
      {
        terminalType: this.terminalType,
        deviceName: options.deviceName ?? '',
        codePage: this.codePage.ccsid,
        keyboardType: options.keyboardType ?? '',
        dbcs: this.dbcs ? environment : undefined,
        kerberosTicket: options.kerberosTicket,
      },
      {
        send: (bytes, forTrace) => this.events.send(bytes, forTrace),
        record: (record) => this.guardedRecord(record),
        error: (err) => this.events.error?.(err),
        environment: (vars) => {
          const name = vars.get('DEVNAME');
          if (name) this.deviceName = name;
        },
      },
    );
  }

  /** What this session announced to the host (terminal type and NEW-ENVIRON variables), for a trace. */
  negotiation(): string[] {
    return [...this.telnet.announced];
  }

  feed(bytes: Uint8Array): void {
    this.telnet.feed(bytes);
  }

  /** Presses a named key. */
  press(action: KeyAction): void {
    if (action === 'reset') this.queue = [];
    if (!IMMEDIATE_ACTIONS.has(action) && this.enqueue({ kind: 'press', action })) return;
    const from = this.screen.cursor;
    this.pressNow(action);
    this.screen.snapCursor(from);
    this.notify();
  }

  private pressNow(action: KeyAction): void {
    if (action === 'pasteNext') this.pasteNext();
    else this.keyboard.press(action);
  }

  /** Paste Next: what the last paste left over, at the cursor. With nothing left the key is refused. */
  private pasteNext(): void {
    const rest = this.pasteRest;
    if (rest) this.pasteNow(rest.text, rest.options);
    else this.state.refused += 1;
  }

  /** Pastes and keeps what did not fit for Paste Next; a refused paste leaves the earlier rest alone. */
  private pasteNow(text: string, options: PasteSettings): void {
    const rest = this.keyboard.paste(text, options);
    if (rest === undefined) return;
    this.pasteRest = rest ? { text: rest, options } : undefined;
  }

  /** Moves the cursor (mouse click); also leaves an operator error state. A window that restricts the cursor keeps clicks outside it from moving it. */
  setCursor(row: number, col: number): void {
    if (row < this.screen.rows && col < this.screen.cols && this.screen.cursorAllowed(this.screen.addr(row, col))) {
      this.keyboard.clearError();
      const addr = this.screen.addr(row, col);
      const hit = this.screen.selectionAt(addr);
      if (hit) {
        // A click on a choice selects it.
        this.keyboard.clickChoice(hit.sel, hit.choice);
        this.notify();
        return;
      }
      this.screen.cursor = addr;
      this.screen.snapCursor(addr + 1);
      this.state.cursorPastEnd = false;
      this.state.autoAdvanced = false;
      // Pointer use outside an open pull-down: the host asked for its cancel AID.
      const pulldown = this.screen.selections.find((sel) => sel.cancelAid !== 0 && (sel.kind === 'singlePulldown' || sel.kind === 'multiplePulldown' || sel.kind === 'pushButtonsPulldown'));
      if (pulldown && this.state.inputInhibited === 'none') this.keyboard.pressAid(pulldown.cancelAid);
      this.notify();
    }
  }

  /** A pointer event at a cell for the host's Programmable Mouse Buttons table; true when the host took it. */
  mouseEvent(event: number, row: number, col: number): boolean {
    if (row >= this.screen.rows || col >= this.screen.cols) return false;
    const taken = this.keyboard.mouseEvent(event, row, col);
    if (taken) this.notify();
    return taken;
  }

  /** Pointer use of a host scroll bar: Roll AID with the increment; see Keyboard.scrollBar. */
  scrollBar(addr: number, forward: boolean, increment: number): void {
    this.keyboard.scrollBar(addr, forward, increment);
    this.notify();
  }

  /** Types text into the current field. */
  type(text: string): void {
    if (this.enqueue({ kind: 'type', text })) return;
    const from = this.screen.cursor;
    this.keyboard.type(text);
    this.screen.snapCursor(from);
    this.notify();
  }

  /** Pastes a block of text at the cursor (see Keyboard.paste). */
  paste(text: string, options: PasteSettings): void {
    if (this.enqueue({ kind: 'paste', text, options })) return;
    this.pasteNow(text, options);
    this.notify();
  }

  private notify(): void {
    if (!this.quiet) this.events.update?.();
  }

  /** Number of keys waiting for the host to unlock the keyboard. */
  get queuedKeys(): number {
    return this.queue.length;
  }

  /** Keeps a key while the host has the keyboard locked; false if it should run now. */
  private enqueue(key: QueuedKey): boolean {
    if (!this.typeAhead || this.state.inputInhibited !== 'system') return false;
    if (this.queue.length < TYPE_AHEAD_LIMIT) this.queue.push(key);
    else this.state.refused += 1;
    this.notify();
    return true;
  }

  /**
   * Replays type-ahead once the host unlocks the keyboard. Stops when a key
   * locks it again (an AID key) and leaves the rest for the next unlock; an
   * operator error or host error message discards the rest, as ACS does.
   */
  private drainQueue(): void {
    this.keyboard.flushQueuedMouse();
    while (this.queue.length > 0 && this.state.inputInhibited === 'none') {
      const key = this.queue.shift()!;
      if (key.kind === 'press') this.pressNow(key.action);
      else if (key.kind === 'type') this.keyboard.type(key.text);
      else this.pasteNow(key.text, key.options);
    }
    if (this.state.inputInhibited === 'error') this.queue = [];
  }

  snapshot(): ScreenSnapshot {
    const snap = this.screen.toSnapshot(this.codePage);
    if (snap.gui) snap.gui.mouseEvents = this.state.mouseButtons.map((d) => d.first);
    if (this.paged !== 0) snap.paged = this.paged;
    return snap;
  }

  oia(connected: boolean): OiaState {
    return {
      connected,
      inputInhibited: this.state.inputInhibited,
      insert: this.state.insert,
      messageWaiting: this.state.messageWaiting,
      deviceName: this.deviceName,
      message: this.state.errorMessage,
      queuedKeys: this.queue.length,
      refused: this.state.refused,
      pasteNext: this.pasteRest !== undefined,
    };
  }

  /**
   * Sends a record to the host with GDS framing. `secret` lists the byte ranges of `data`
   * that hold non-display field data: the trace copy of the frame has them blanked.
   */
  sendRecord(opcode: number, flags1: number, data: Uint8Array, secret: Array<[number, number]> = []): void {
    // Row, column, AID: the key the host answers next.
    if (opcode === OP_PUT_GET) this.pageSent = data[2] === AID_ROLL_UP ? 1 : data[2] === AID_ROLL_DOWN ? -1 : 0;
    const frame = buildRecord(opcode, flags1, data);
    if (secret.length === 0) {
      this.telnet.sendRecord(frame);
      return;
    }
    const masked = data.slice();
    for (const [start, end] of secret) masked.fill(0x40, start, end);
    this.telnet.sendRecord(frame, buildRecord(opcode, flags1, masked));
  }

  /** One bad record (a hostile or damaged data stream) ends the session with an error; it never throws out of feed(). */
  private guardedRecord(bytes: Uint8Array): void {
    try {
      this.onRecord(bytes);
    } catch (err) {
      this.events.error?.(err instanceof Error ? err : new Error(String(err)));
    }
  }

  private onRecord(bytes: Uint8Array): void {
    // Only a session that asked for the record (IBMSENDCONFREC=YES goes with the ticket) looks for it.
    const startup = this.expectsStartupResponse ? parseStartupResponse(bytes) : undefined;
    if (startup) {
      if (startup.device) this.deviceName = startup.device;
      this.events.startupResponse?.(startup);
      return;
    }
    let record;
    try {
      record = parseRecord(bytes);
    } catch (err) {
      this.events.error?.(err instanceof Error ? err : new Error(String(err)));
      return;
    }
    switch (record.opcode) {
      case OP_MESSAGE_LIGHT_ON:
        this.state.messageWaiting = true;
        break;
      case OP_MESSAGE_LIGHT_OFF:
        this.state.messageWaiting = false;
        break;
      case OP_CANCEL_INVITE:
        this.sendRecord(OP_CANCEL_INVITE, 0, new Uint8Array(0));
        break;
      default:
        break;
    }
    this.quiet = false;
    this.paged = 0;
    if (record.data.length > 0) {
      // What the host writes now is its answer to the last key (type-ahead sends the next one below).
      this.paged = this.pageSent;
      this.pageSent = 0;
      for (const response of this.processor.process(record.data)) {
        this.sendRecord(response.opcode, 0, response.data, this.processor.takeSecretRanges());
      }
    }
    // STRPCCMD: the host wrote a PC command and reads the screen. When the host side takes
    // it, the screen stays as it was (no flash of the fallback text) and type-ahead waits for
    // the next real screen; the host side presses Enter to let the host program resume.
    if (this.state.pendingRead && this.events.pcCommand) {
      const request = detectPcCommand(this.screen, this.codePage);
      if (request && this.events.pcCommand(request)) {
        this.quiet = true;
        return;
      }
    }
    this.drainQueue();
    this.screen.snapCursor(this.screen.cursor + 1);
    this.events.update?.();
    this.paged = 0;
  }
}
