import type { ScreenSnapshot } from './protocol';
import { rowText } from './screenText';

/**
 * Syntax colouring for the SEU (Source Entry Utility) edit and browse screens:
 * CL (and command definitions), DDS, RPG/RPGLE (fixed, free and fully free),
 * DB2 SQL including SQL embedded in RPG, and C/C++ (QSYSINC headers, QCSRC).
 * Colouring only: nothing is sent to the host. A language is named only when it is
 * established: SEU's FMT line (an RPG or DDS spec format) first; then the source file name
 * (QRPGLESRC, QCLSRC, QDDSSRC, QSQLSRC ...) as a hint, kept unless the visible lines clearly
 * show another language; a file with no standard name (QUDFSRC, MYSRC ...) needs strong
 * evidence in the lines themselves. Nothing is ever a default: a member the terminal cannot
 * place, and one whose language has no tokenizer (COBOL, CMD, REXX, UIM panels, text), is left
 * in the host's colours. Wrong colours are worse than none.
 */

export type SourceLang = 'rpg' | 'cl' | 'dds' | 'sql' | 'c';

/** Token kinds; 0 means "leave the host colour". */
export const Tok = {
  None: 0,
  Comment: 1,
  Keyword: 2,
  Builtin: 3,
  String: 4,
  Number: 5,
  Special: 6,
  Variable: 7,
  Indicator: 8,
  Name: 9,
  Marker: 10,
  Spec: 11,
} as const;
export type Tok = (typeof Tok)[keyof typeof Tok];

export interface SeuLine {
  row: number;
  /** Screen column of the first visible source character. */
  col: number;
  text: string;
}

export interface SeuScreen {
  /** Undefined when the language is not established or has no highlighter: the screen is then left in the host's colours. */
  lang: SourceLang | undefined;
  /** What the detector named, highlighter or not (COBOL, CMD, REXX, UIM, text). Undefined when it could not tell. */
  kind: SourceKind | undefined;
  /** Source column of the first visible character ("Columns . . . : 1 71"). */
  firstColumn: number;
  sourceFile: string;
  lines: SeuLine[];
}

// ---------------------------------------------------------------------------
// Word lists

const words = (s: string): Set<string> => new Set(s.trim().split(/\s+/).map((w) => w.toUpperCase()));

const RPG_KEYWORDS = words(`
  dcl-s dcl-c dcl-ds dcl-f dcl-pr dcl-pi dcl-proc dcl-subf dcl-parm dcl-enum end-ds end-pr end-pi end-proc end-enum
  ctl-opt if elseif else endif dow dou enddo for to downto by endfor select when when-is when-in other endsl
  monitor on-error on-exit endmon begsr endsr exsr leavesr return leave iter eval evalr eval-corr callp call callb
  chain read reade readp readpe readc setll setgt write update delete unlock open close commit rolbk exfmt
  sorta clear reset dsply dump except feod post in out acq rel force next test xml-into xml-sax data-into data-gen
  snd-msg sorta cab cabeq cabne caseq cas endcs comp do doweq downe doueq goto tag lookup mvr move movel movea
  add sub mult div z-add z-sub scan xlate check checkr cat subst time occur kfld klist plist parm define
  adddur subdur extrct bitoff biton testb testn testz shtdn deallocate alloc realloc
  char varchar graph vargraph ucs2 varucs2 int uns packed zoned bindec float date time timestamp ind pointer object
  like likeds likerec likefile dim qualified inz template const value options extpgm extproc export import based
  overlay pos static varying noopt ascend descend ctdata perrcd alt extname extfld prefix occurs nullind samepos
  dftactgrp actgrp bnddir option datfmt timfmt decedit copyright main nomain alwnull debug expropts ccsid text
  usropn infds infsr sfile rename extfile extmbr indds keyed usage workstn printer disk seq special oflind extdesc
  handler block commit maxdev devid sfile rcdlen saveds saveind ignore include pgmname procptr opdesc rtnparm
  nopass omit varsize string trim exact
`);

const SQL_KEYWORDS = words(`
  select insert update delete merge from where and or not in is null like between exists join left right inner
  outer full cross on using group by order having union intersect except all distinct as case when then else end
  into values set create replace table view index procedure function trigger alter drop declare cursor for open
  fetch close next prior first last rows row only with exec sql begin commit rollback savepoint label comment grant
  revoke return returns language specific deterministic called reads modifies contains data external name
  parameter style asc desc limit offset call if elseif while loop repeat until leave iterate signal resignal
  handler continue exit condition default primary key foreign references constraint unique check generated always
  identity char character varchar integer int bigint smallint decimal dec numeric date time timestamp clob blob
  double real float boolean graphic vargraphic varbinary binary current schema system nolock ur cs rs rr nc
  include sqlca sqlda describe prepare execute immediate get diagnostics connect disconnect release lock share
  exclusive mode result sets new old referencing each statement after before instead of option naming
  sqlexception sqlwarning sqlstate sqlcode found
`);

const DDS_KEYWORDS_HINT = /^[A-Z][A-Z0-9]{1,9}$/;

const C_KEYWORDS = words(`
  auto break case char const continue default do double else enum extern float for goto if inline int long
  register restrict return short signed sizeof static struct switch typedef union unsigned void volatile while
  _Bool _Complex _Imaginary _Packed _Noreturn
  class namespace template typename public private protected virtual new delete this true false nullptr bool
  try catch throw using operator friend explicit mutable constexpr static_cast dynamic_cast reinterpret_cast
`);

// ---------------------------------------------------------------------------
// Small helpers

type Out = Uint8Array;

function paint(out: Out, from: number, to: number, kind: Tok): void {
  for (let i = Math.max(0, from); i < Math.min(out.length, to); i++) out[i] = kind;
}

const isWordStart = (c: string): boolean => /[A-Za-z@#$_]/.test(c);
const isWord = (c: string): boolean => /[A-Za-z0-9@#$_-]/.test(c);

/** Reads a quoted string starting at i (doubled quote = literal quote). Returns the end index. */
function readString(text: string, i: number, quote: string): number {
  let j = i + 1;
  while (j < text.length) {
    if (text[j] === quote) {
      if (text[j + 1] === quote) {
        j += 2;
        continue;
      }
      return j + 1;
    }
    j++;
  }
  return text.length;
}

interface ExprOptions {
  keywords: Set<string>;
  /** "//" starts a comment. */
  slashComments?: boolean;
  /** Words followed by "(" that are not keywords count as functions. */
  callsAreBuiltins?: boolean;
  /** CL: "&NAME" variables, "%BUILTIN". */
  cl?: boolean;
  /** SQL: ":host" variables, "--" comments. */
  sql?: boolean;
  /** C: "..." strings and 'c' characters with backslash escapes; no RPG "*SPECIAL" / "%builtin" words. */
  c?: boolean;
}

/** Reads a C string or character literal starting at i (backslash escapes). Returns the end index. */
function readCString(text: string, i: number, quote: string): number {
  let j = i + 1;
  while (j < text.length) {
    if (text[j] === '\\') {
      j += 2;
      continue;
    }
    if (text[j] === quote) return j + 1;
    j++;
  }
  return text.length;
}

/** Tokenizes an expression region [from, to) of a line. Returns the index where a ";" ended embedded SQL, if any. */
function scanExpr(text: string, from: number, to: number, out: Out, o: ExprOptions): void {
  let i = from;
  const end = Math.min(to, text.length);
  while (i < end) {
    const c = text[i] as string;
    if (c === ' ') {
      i++;
      continue;
    }
    if (o.slashComments && c === '/' && text[i + 1] === '/') {
      paint(out, i, end, Tok.Comment);
      return;
    }
    if (o.sql && c === '-' && text[i + 1] === '-') {
      paint(out, i, end, Tok.Comment);
      return;
    }
    if (o.c && (c === '"' || c === "'")) {
      const j = Math.min(readCString(text, i, c), end);
      paint(out, i, j, Tok.String);
      i = j;
      continue;
    }
    if (c === "'") {
      const j = Math.min(readString(text, i, "'"), end);
      paint(out, i, j, Tok.String);
      i = j;
      continue;
    }
    if (!o.c && c === '%' && /[A-Za-z]/.test(text[i + 1] ?? '')) {
      let j = i + 1;
      while (j < end && /[A-Za-z0-9]/.test(text[j] as string)) j++;
      paint(out, i, j, Tok.Builtin);
      i = j;
      continue;
    }
    if (!o.c && c === '*' && /[A-Za-z]/.test(text[i + 1] ?? '')) {
      let j = i + 1;
      while (j < end && /[A-Za-z0-9]/.test(text[j] as string)) j++;
      paint(out, i, j, /^\*IN(\d\d|[A-Z]\d|LR|RT|H\d|U\d)$/i.test(text.slice(i, j)) ? Tok.Indicator : Tok.Special);
      i = j;
      continue;
    }
    if (o.cl && c === '&' && isWordStart(text[i + 1] ?? '')) {
      let j = i + 1;
      while (j < end && /[A-Za-z0-9@#$_]/.test(text[j] as string)) j++;
      paint(out, i, j, Tok.Variable);
      i = j;
      continue;
    }
    if (o.sql && c === ':' && isWordStart(text[i + 1] ?? '')) {
      let j = i + 1;
      while (j < end && /[A-Za-z0-9@#$_.]/.test(text[j] as string)) j++;
      paint(out, i, j, Tok.Variable);
      i = j;
      continue;
    }
    if (/[0-9]/.test(c) && !isWord(text[i - 1] ?? ' ')) {
      let j = i;
      while (j < end && /[0-9.]/.test(text[j] as string)) j++;
      if (!isWord(text[j] ?? ' ')) paint(out, i, j, Tok.Number);
      i = j;
      continue;
    }
    if (isWordStart(c)) {
      let j = i;
      // SQL, CL and C words have no "-" inside; RPG has dcl-s, end-proc, on-error ...
      const wordChar = o.sql || o.cl || o.c ? (ch: string): boolean => /[A-Za-z0-9@#$_]/.test(ch) : isWord;
      while (j < end && wordChar(text[j] as string)) j++;
      const word = text.slice(i, j).toUpperCase();
      if (o.keywords.has(word)) paint(out, i, j, Tok.Keyword);
      else if (o.callsAreBuiltins && text[j] === '(') paint(out, i, j, Tok.Builtin);
      i = j;
      continue;
    }
    i++;
  }
}

// ---------------------------------------------------------------------------
// SQL

interface SqlState {
  inComment: boolean;
}

function highlightSqlRange(text: string, from: number, out: Out, st: SqlState): void {
  let i = from;
  while (i < text.length) {
    if (st.inComment) {
      const close = text.indexOf('*/', i);
      const j = close < 0 ? text.length : close + 2;
      paint(out, i, j, Tok.Comment);
      if (close < 0) return;
      st.inComment = false;
      i = j;
      continue;
    }
    const open = text.indexOf('/*', i);
    const stop = open < 0 ? text.length : open;
    scanExpr(text, i, stop, out, { keywords: SQL_KEYWORDS, sql: true, callsAreBuiltins: true });
    // A "--" comment found by scanExpr hides any later "/*".
    if (out[stop - 1] === Tok.Comment || open < 0) return;
    st.inComment = true;
    i = open;
  }
}

function highlightSql(lines: string[]): Out[] {
  const st: SqlState = { inComment: false };
  return lines.map((text) => {
    const out = new Uint8Array(text.length);
    highlightSqlRange(text, 0, out, st);
    return out;
  });
}

// ---------------------------------------------------------------------------
// CL

function highlightCl(lines: string[]): Out[] {
  let inComment = false;
  let continued = false;
  return lines.map((text) => {
    const out = new Uint8Array(text.length);
    // Comments first (they can span lines); the rest is scanned around them.
    const code: Array<[number, number]> = [];
    let i = 0;
    while (i < text.length) {
      if (inComment) {
        const close = text.indexOf('*/', i);
        const j = close < 0 ? text.length : close + 2;
        paint(out, i, j, Tok.Comment);
        if (close < 0) break;
        inComment = false;
        i = j;
        continue;
      }
      // Skip strings so "/*" inside quotes is not a comment.
      let j = i;
      let open = -1;
      while (j < text.length) {
        if (text[j] === "'") {
          j = readString(text, j, "'");
          continue;
        }
        if (text[j] === '/' && text[j + 1] === '*') {
          open = j;
          break;
        }
        j++;
      }
      code.push([i, open < 0 ? text.length : open]);
      if (open < 0) break;
      inComment = true;
      i = open;
    }
    for (const [a, b] of code) scanExpr(text, a, b, out, { keywords: new Set(), cl: true });
    // Command names: the first word of a statement (after an optional label), and the command inside THEN(...) / ELSE / DO.
    const firstCode = code[0];
    if (!continued && firstCode) {
      const seg = text.slice(firstCode[0], firstCode[1]);
      const m = /^(\s*)(?:([A-Za-z@#$][A-Za-z0-9@#$_]*):\s*)?((?:[A-Za-z@#$][A-Za-z0-9@#$_]*\/)?[A-Za-z@#$][A-Za-z0-9@#$_]*)/.exec(seg);
      if (m) {
        const labelStart = firstCode[0] + (m[1] as string).length;
        if (m[2]) paint(out, labelStart, labelStart + m[2].length + 1, Tok.Name);
        const cmd = m[3] as string;
        const cmdStart = firstCode[0] + (m[0] as string).length - cmd.length;
        if (cmd) paint(out, cmdStart, cmdStart + cmd.length, Tok.Keyword);
      }
    }
    // The command inside THEN(...), EXEC(...), CMD(...) and after ELSE.
    for (const m of text.matchAll(/\b(THEN|ELSE|EXEC|CMD)\b(\s*\(\s*|\s+)?([A-Za-z@#$][A-Za-z0-9@#$_]*)?/gi)) {
      if (out[m.index] === Tok.Comment || out[m.index] === Tok.String) continue;
      const kw = m[1] as string;
      const flow = /^(THEN|ELSE)$/i.test(kw);
      if (!flow && m[2]?.includes('(') !== true) continue;
      paint(out, m.index, m.index + kw.length, flow ? Tok.Keyword : Tok.Name);
      if (m[3] && m[2] && (m[2].includes('(') || kw.toUpperCase() === 'ELSE')) {
        const s = m.index + (m[0] as string).length - m[3].length;
        paint(out, s, s + m[3].length, Tok.Keyword);
      }
    }
    // Parameter keywords: NAME( outside strings and comments.
    for (const m of text.matchAll(/([A-Za-z][A-Za-z0-9]*)\(/g)) {
      const at = m.index;
      if (out[at] === Tok.None) paint(out, at, at + (m[1] as string).length, Tok.Name);
    }
    const trimmed = text.replace(/\/\*.*$/, '').trimEnd();
    // Only a trailing + or - continues the command; an open comment does not.
    continued = /[+-]$/.test(trimmed);
    return out;
  });
}

// ---------------------------------------------------------------------------
// C / C++ (QSYSINC headers, QCSRC, QCPPSRC)

function highlightC(lines: string[]): Out[] {
  let inComment = false;
  return lines.map((text) => {
    const out = new Uint8Array(text.length);
    const code: Array<[number, number]> = [];
    let i = 0;
    while (i < text.length) {
      if (inComment) {
        const close = text.indexOf('*/', i);
        const j = close < 0 ? text.length : close + 2;
        paint(out, i, j, Tok.Comment);
        if (close < 0) break;
        inComment = false;
        i = j;
        continue;
      }
      // Skip strings and character literals so "/*" inside them is not a comment.
      let j = i;
      let open = -1;
      while (j < text.length) {
        const ch = text[j] as string;
        if (ch === '"' || ch === "'") {
          j = readCString(text, j, ch);
          continue;
        }
        if (ch === '/' && text[j + 1] === '*') {
          open = j;
          break;
        }
        if (ch === '/' && text[j + 1] === '/') break; // the rest is a line comment, scanExpr paints it
        j++;
      }
      code.push([i, open < 0 ? text.length : open]);
      if (open < 0) break;
      inComment = true;
      i = open;
    }
    for (const [a, b] of code) scanExpr(text, a, b, out, { keywords: C_KEYWORDS, slashComments: true, callsAreBuiltins: true, c: true });
    // Preprocessor line: "#include", "# define" ... the directive word is a marker, a <file> after include is a string.
    const pp = /^(\s*)#\s*([A-Za-z_]+)/.exec(text);
    if (pp && out[(pp[1] as string).length] !== Tok.Comment) {
      const from = (pp[1] as string).length;
      paint(out, from, from + (pp[0] as string).length - from, Tok.Marker);
      const inc = /<[^>]*>/.exec(text.slice(from));
      if (inc && pp[2]?.toLowerCase() === 'include') paint(out, from + inc.index, from + inc.index + inc[0].length, Tok.String);
    }
    return out;
  });
}

// ---------------------------------------------------------------------------
// DDS (A-specs)

function highlightDds(lines: string[], firstColumn: number): Out[] {
  return lines.map((text) => {
    const out = new Uint8Array(text.length);
    const at = (c: number): number => c - firstColumn; // source column (1-based) -> index
    const seg = (c1: number, c2: number): string => text.slice(Math.max(0, at(c1)), Math.max(0, at(c2) + 1));
    const put = (c1: number, c2: number, kind: Tok): void => {
      const s = seg(c1, c2);
      if (s.trim()) paint(out, Math.max(0, at(c1)), at(c2) + 1, kind);
    };
    put(1, 5, Tok.Marker);
    if (seg(7, 7) === '*') {
      put(6, 6, Tok.Spec);
      paint(out, Math.max(0, at(7)), text.length, Tok.Comment);
      return out;
    }
    put(6, 6, Tok.Spec);
    put(7, 7, Tok.Keyword); // A/O conditioning
    for (const c of [8, 11, 14]) put(c, c + 2, Tok.Indicator);
    put(17, 17, Tok.Keyword); // R K S O J H
    put(19, 28, Tok.Name);
    put(29, 29, Tok.Special);
    put(30, 34, Tok.Number);
    put(35, 35, Tok.Special);
    put(36, 37, Tok.Number);
    put(38, 38, Tok.Special);
    put(39, 44, Tok.Number);
    // Functions area 45-80: keywords at paren depth 0, strings, numbers.
    const from = Math.max(0, at(45));
    const to = Math.min(text.length, at(80) + 1);
    let depth = 0;
    let i = from;
    while (i < to) {
      const c = text[i] as string;
      if (c === "'") {
        const j = Math.min(readString(text, i, "'"), to);
        paint(out, i, j, Tok.String);
        i = j;
        continue;
      }
      if (c === '(') depth++;
      else if (c === ')') depth = Math.max(0, depth - 1);
      if (isWordStart(c)) {
        let j = i;
        while (j < to && /[A-Za-z0-9@#$_]/.test(text[j] as string)) j++;
        const w = text.slice(i, j);
        if (depth === 0 && DDS_KEYWORDS_HINT.test(w.toUpperCase())) paint(out, i, j, Tok.Keyword);
        i = j;
        continue;
      }
      if (c === '*' && /[A-Za-z]/.test(text[i + 1] ?? '')) {
        let j = i + 1;
        while (j < to && /[A-Za-z0-9]/.test(text[j] as string)) j++;
        paint(out, i, j, Tok.Special);
        i = j;
        continue;
      }
      if (/[0-9]/.test(c) && !isWord(text[i - 1] ?? ' ')) {
        let j = i;
        while (j < to && /[0-9.]/.test(text[j] as string)) j++;
        paint(out, i, j, Tok.Number);
        i = j;
        continue;
      }
      i++;
    }
    if (text.length > to) paint(out, to, text.length, Tok.Comment);
    return out;
  });
}

// ---------------------------------------------------------------------------
// RPG (fixed, free, fully free; embedded SQL)

/** Fixed-format C-spec operations whose factor 2 is an expression (columns 36-80). */
const EXT_FACTOR2 = words('eval evalr eval-corr if elseif dow dou when for callp return on-error sorta xml-into data-into data-gen dsply snd-msg on-exit when-is when-in');

const FREE_START = /^(\*\*free|dcl-|end-|ctl-opt\b|if\b|elseif\b|else\b|endif\b|dow\b|dou\b|enddo\b|for\b|endfor\b|select\b|when\b|other\b|endsl\b|monitor\b|on-error\b|endmon\b|begsr\b|endsr\b|exsr\b|return\b|leave\b|iter\b|exec\s+sql\b|\/\/)/i;

function isFullyFree(lines: string[], firstColumn: number): boolean {
  if (firstColumn !== 1) return false;
  let free = 0;
  let fixed = 0;
  for (const t of lines) {
    if (/^\*\*free\b/i.test(t)) return true;
    const lead = t.search(/\S/);
    if (lead < 0) continue;
    if (/^[HFDICOP]$/i.test(t[5] ?? '') && (t[6] === ' ' || t[6] === '*' || t[6] === '/' || t[6] === '+')) fixed++;
    else if (lead < 5 && FREE_START.test(t.slice(lead))) free++;
  }
  return free > 0 && free >= fixed;
}

interface RpgState {
  sql: boolean;
  sqlComment: SqlState;
}

function freeLine(text: string, from: number, out: Out, st: RpgState): void {
  let start = from;
  if (st.sql) {
    const semi = text.indexOf(';', start);
    const stop = semi < 0 ? text.length : semi + 1;
    highlightSqlRange(text.slice(0, stop), start, out, st.sqlComment);
    if (semi < 0) return;
    st.sql = false;
    start = stop;
  }
  const m = /exec\s+sql\b/i.exec(text.slice(start));
  if (m) {
    const s = start + m.index;
    scanExpr(text, start, s, out, { keywords: RPG_KEYWORDS, slashComments: true });
    if (out[s] === Tok.Comment) return;
    paint(out, s, s + (m[0] as string).length, Tok.Keyword);
    st.sql = true;
    freeLine(text, s + (m[0] as string).length, out, st);
    return;
  }
  scanExpr(text, start, text.length, out, { keywords: RPG_KEYWORDS, slashComments: true });
}

function highlightRpg(lines: string[], firstColumn: number): Out[] {
  const st: RpgState = { sql: false, sqlComment: { inComment: false } };
  if (isFullyFree(lines, firstColumn)) {
    return lines.map((text) => {
      const out = new Uint8Array(text.length);
      if (/^\*\*free\b/i.test(text)) paint(out, 0, 6, Tok.Keyword);
      else freeLine(text, 0, out, st);
      return out;
    });
  }
  return lines.map((text) => {
    const out = new Uint8Array(text.length);
    const at = (c: number): number => c - firstColumn;
    const seg = (c1: number, c2: number): string => text.slice(Math.max(0, at(c1)), Math.max(0, at(c2) + 1));
    const put = (c1: number, c2: number, kind: Tok): void => {
      if (seg(c1, c2).trim()) paint(out, Math.max(0, at(c1)), at(c2) + 1, kind);
    };
    const expr = (c1: number, c2: number): void => scanExpr(text, Math.max(0, at(c1)), at(c2) + 1, out, { keywords: RPG_KEYWORDS, slashComments: false });
    const tail = (): void => {
      if (text.length > at(80) + 1) paint(out, at(81), text.length, Tok.Comment);
    };

    put(1, 5, Tok.Marker);
    const spec = seg(6, 6).toUpperCase();
    const c7 = seg(7, 7);

    // Embedded SQL in fixed form: C/EXEC SQL, C+ ..., C/END-EXEC.
    if (spec === 'C' && c7 === '/' && /^\/\s*exec\s+sql/i.test(seg(7, 80))) {
      put(6, 6, Tok.Spec);
      const m = /exec\s+sql/i.exec(text.slice(at(7)));
      const s = at(7) + (m?.index ?? 0);
      paint(out, at(7), at(7) + 1, Tok.Keyword);
      paint(out, s, s + (m?.[0].length ?? 0), Tok.Keyword);
      highlightSqlRange(text.slice(0, at(80) + 1), s + (m?.[0].length ?? 0), out, st.sqlComment);
      st.sql = true;
      tail();
      return out;
    }
    if (spec === 'C' && c7 === '/' && /^\/\s*end-exec/i.test(seg(7, 80))) {
      put(6, 6, Tok.Spec);
      put(7, 16, Tok.Keyword);
      st.sql = false;
      tail();
      return out;
    }
    if (spec === 'C' && c7 === '+' && st.sql) {
      put(6, 7, Tok.Spec);
      highlightSqlRange(text.slice(0, at(80) + 1), Math.max(0, at(8)), out, st.sqlComment);
      tail();
      return out;
    }

    if (c7 === '*' && (spec === '' || spec === ' ' || /^[HFDICOP]$/.test(spec))) {
      put(6, 6, Tok.Spec);
      paint(out, Math.max(0, at(7)), text.length, Tok.Comment);
      return out;
    }
    if (c7 === '/') {
      put(6, 6, Tok.Spec);
      const m = /^\/[A-Za-z-]+/.exec(seg(7, 80));
      if (m) paint(out, at(7), at(7) + m[0].length, Tok.Keyword);
      expr(7 + (m?.[0].length ?? 1), 80);
      tail();
      return out;
    }

    switch (spec) {
      case 'H':
        put(6, 6, Tok.Spec);
        expr(7, 80);
        break;
      case 'F':
        put(6, 6, Tok.Spec);
        put(7, 16, Tok.Name);
        for (const c of [17, 18, 19, 20, 22, 28, 34, 35]) put(c, c, Tok.Special);
        put(23, 27, Tok.Number);
        put(29, 33, Tok.Number);
        put(36, 42, Tok.Keyword);
        expr(44, 80);
        break;
      case 'D':
      case 'P':
        put(6, 6, Tok.Spec);
        put(7, 21, Tok.Name);
        put(22, 23, Tok.Special);
        put(24, 25, Tok.Keyword);
        put(26, 39, Tok.Number);
        put(40, 40, Tok.Special);
        put(41, 42, Tok.Number);
        expr(44, 80);
        break;
      case 'C': {
        put(6, 6, Tok.Spec);
        put(7, 8, Tok.Indicator);
        put(9, 11, Tok.Indicator);
        const opcode = seg(26, 35).trim();
        const opWord = (/^[A-Za-z-]+/.exec(opcode)?.[0] ?? '').toUpperCase();
        expr(12, 25);
        if (opcode) put(26, 35, Tok.Keyword);
        if (!opcode || EXT_FACTOR2.has(opWord)) {
          expr(36, 80);
        } else {
          expr(36, 49);
          expr(50, 63);
          put(64, 70, Tok.Number);
          put(71, 76, Tok.Indicator);
        }
        break;
      }
      case 'I':
      case 'O':
        put(6, 6, Tok.Spec);
        expr(7, 80);
        break;
      default:
        // Columns 6-7 blank: free-form code in columns 8-80.
        if (!seg(6, 7).trim()) freeLine(text.slice(0, at(80) + 1), Math.max(0, at(8)), out, st);
        break;
    }
    tail();
    return out;
  });
}

// ---------------------------------------------------------------------------
// Language detection: evidence, not defaults

/** Every kind of source the detector can name. Only SourceLang kinds have a highlighter. */
export type SourceKind = SourceLang | 'cobol' | 'cmd' | 'rexx' | 'uim' | 'text';

const HIGHLIGHTED = new Set<string>(['rpg', 'cl', 'dds', 'sql', 'c']);

/** True when the kind has a tokenizer (the others are known, and left in the host's colours). */
export function hasHighlighter(kind: SourceKind | undefined): kind is SourceLang {
  return kind !== undefined && HIGHLIGHTED.has(kind);
}

/**
 * A hint from the source file name. Only the standard names say anything; a file the
 * installation named itself (QUDFSRC, MYSRC ...) gives no hint and the content decides.
 */
export function languageFromFile(sourceFile: string): SourceKind | undefined {
  const f = sourceFile.toUpperCase();
  if (/RPG/.test(f)) return 'rpg';
  if (/^(Q?CL(LE)?(SRC)?|QCLP)$/.test(f)) return 'cl';
  if (/^Q?CMD(SRC)?$/.test(f)) return 'cmd';
  if (/^(QDDS(SRC)?|QPFSRC|QLFSRC|QDSPFSRC|QPRTFSRC|DDSSRC|QDSPF|QPRTF)$/.test(f)) return 'dds';
  if (/^QSQL(SRC)?$/.test(f)) return 'sql';
  if (/^(QCBL(LE)?(SRC)?|QCOBOL(SRC)?)$/.test(f)) return 'cobol';
  if (/^(QREXSRC|QREXX(SRC)?)$/.test(f)) return 'rexx';
  if (/^(QPNLSRC|QUIMSRC)$/.test(f)) return 'uim';
  if (/^(QTXTSRC|QTEXTSRC)$/.test(f)) return 'text';
  // QSYSINC's C header files (H, SYS, MIH, ARPA, NET, NETINET, NETNS) and C/C++ source files.
  if (/^(H|SYS|MIH|ARPA|NET|NETINET|NETNS)$|^Q(C|CPP|CXX)SRC$|^QCXX/.test(f)) return 'c';
  return undefined;
}

/** The language SEU's format line gives away: an RPG spec letter (FMT H, FMT C ...) or FMT A for DDS. */
export function languageFromFormatLine(fmtLine: string): SourceLang | undefined {
  const m = /^\s*FMT\s+(\S+)/.exec(fmtLine);
  if (!m) return undefined;
  const f = (m[1] as string).toUpperCase();
  if (f === 'A') return 'dds';
  if (/^[HFDCIOPE]$/.test(f)) return 'rpg';
  return undefined;
}

type Scores = Record<SourceKind, number>;

const RPG_FIXED_OPS = words(`
  eval evalr callp call callb chain read reade readp readpe setll setgt write update delete unlock open close exfmt
  plist parm kfld klist begsr endsr exsr if ifeq ifne ifgt iflt ifge ifle else endif dow dou enddo do doweq downe select
  when other endsl move movel movea mvr z-add z-sub add sub mult div cat scan subst xlate check checkr lookup clear reset
  dsply return seton setoff sorta except time occur define in out commit rolbk monitor on-error endmon cab cabeq cabne
  comp goto tag leave iter dump
`);

const CL_COMMANDS = words(`
  chgvar call sndpgmmsg monmsg ovrdbf dltovr cpyf rtvjoba addlible rmvlible dlyjob sndusrmsg rcvmsg rcvf sndf
  chgdtaara rtvdtaara runsql runsqlstm sbmjob clrpfm dltf crtpf crtlf chkobj addpfm crtpgm crtbndrpg crtclpgm endjob
  rtvobjd rtvmbrd rtvsysval chgjob chglibl wrkobj dspobj strsql dsplog crtdupobj movobj rnmobj cpyfrmstmf cpytostmf
  sndmsg sndbrkmsg wrksplf cpysplf dltspla
`);

/** Scores the visible lines for every kind. A line counts only for what is distinctive; 5 = one decisive line. */
function scoreContent(rawLines: string[], firstColumn: number): Scores {
  const s: Scores = { rpg: 0, cl: 0, dds: 0, sql: 0, c: 0, cobol: 0, cmd: 0, rexx: 0, uim: 0, text: 0 };
  const pad = firstColumn > 1 ? ' '.repeat(firstColumn - 1) : '';
  let inExec = false; // inside an EXEC SQL statement of an RPG program: those lines belong to RPG
  let firstCode = true;
  for (const raw of rawLines) {
    if (!raw.trim()) continue;
    const t = pad + raw;
    const u = t.trim();

    // Free-form RPG and embedded SQL.
    if (/^\*\*free\b/i.test(u)) s.rpg += 5;
    else if (/^(dcl-(s|c|ds|f|pr|pi|proc|subf|parm|enum)|ctl-opt|end-(proc|ds|pr|pi|enum)|on-error|begsr|endsr)\b/i.test(u) && /[;(]|\b(proc|ds|pr|pi)\b/i.test(u)) s.rpg += 3;
    else if (/^\/(free|end-free)\b/i.test(u)) s.rpg += 3;
    else if (/^\*in(lr|\d\d)\s*=\s*\*(on|off)\s*;/i.test(u)) s.rpg += 3;
    if (/^exec\s+sql\b/i.test(u) || /^.{5}C\/\s*EXEC\s+SQL/i.test(t)) {
      s.rpg += 2;
      inExec = !/;\s*$/.test(u) && !/^.{5}C\/\s*END-EXEC/i.test(t);
      continue;
    }
    if (inExec) {
      if (/;\s*$/.test(u) || /^.{5}C\/\s*END-EXEC/i.test(t)) inExec = false;
      continue;
    }

    // Free-form statements without a declaration (column-limited or fully free): RPG-only words and operators.
    if (/^(endif|enddo|endfor|endsl|endmon|leave|iter|leavesr)\s*;/i.test(u) || /^(select|other|monitor)\s*;/i.test(u)) s.rpg += 2;
    else if (/=\s*\*(on|off|blank|blanks|zero|zeros|loval|hival|nulls|date|entry)\s*;/i.test(u) || /^[^']*<>[^']*;\s*$/.test(u)) s.rpg += 2;
    else if (/%(trim|trimr|triml|char|dec|int|eof|found|equal|len|size|subst|scan|lookup|date|editc|elem|addr|parms|error|status|abs|rem|div)\s*\(/i.test(u) && /;\s*$/.test(u)) s.rpg += 2;
    else if (/^(exsr|callp|eval|evalr|chain|read|reade|readp|setll|setgt|write|update|delete|clear|reset|dsply|exfmt|unlock)(\([a-z]*\))?\s+\S.*;\s*$/i.test(u) && !/^(delete\s+from|update\s+\S+\s+set)b/i.test(u)) s.rpg += 2;

    // Fixed-form RPG and DDS: a spec letter in column 6 with the layout of that spec.
    const spec = (t[5] ?? '').toUpperCase();
    if (/^[HFDCPA]$/.test(spec)) {
      if (spec === 'H') {
        if (/^.{5}H\s+\S+\(/i.test(t)) s.rpg += 3;
      } else if (spec === 'F') {
        if (/^.{5}F\S+\s+[IOUC][ PSFAR]\s.{0,30}\b(DISK|WORKSTN|PRINTER|SPECIAL|SEQ)\b/i.test(t)) s.rpg += 3;
      } else if (spec === 'D') {
        if (/^(S|DS|C|PR|PI|PARM)$/i.test(t.slice(23, 25).trim()) && /^.{5}D\s*[\w$#@]/.test(t)) s.rpg += 3;
      } else if (spec === 'P') {
        if (/^.{5}P\s*[\w$#@]+\s+[BE]\b/i.test(t) && /^[BE]$/i.test(t.slice(23, 24))) s.rpg += 2;
      } else if (spec === 'C') {
        const opWord = /^[A-Za-z][A-Za-z0-9-]*/.exec(t.slice(25, 35).trim())?.[0] ?? '';
        if (opWord && RPG_FIXED_OPS.has(opWord.toUpperCase()) && t[6] !== '*' && t[6] !== '/') s.rpg += 3;
      } else {
        // DDS: record format, key, field with a length, or a keyword in the functions area.
        const name = t.slice(18, 28).trim();
        const nameOk = /^[A-Z$#@][\w$#@]*$/i.test(name);
        if (t[16] === 'R' && nameOk) s.dds += 3;
        else if (/^[KSOJH]$/i.test(t[16] ?? '') && nameOk) s.dds += 2;
        else if (nameOk && /^\s*\d{1,5}$/.test(t.slice(29, 34)) && /^[ A-Z]?$/i.test(t[34] ?? '')) s.dds += 2;
        else if (/^.{5}A.{37,}\b(TEXT|COLHDG|DSPATR|EDTCDE|REFFLD|UNIQUE|PFILE|DSPSIZ|ERRMSG|CHECK|VALUES|ALIAS|SFL\w*|CA\d\d|CF\d\d)\b/i.test(t)) s.dds += 2;
        else if (t[6] === '*') s.dds += 0.5;
        else if (!t.slice(6, 38).trim() && /^\s*\+?\d{0,3}\s*$/.test(t.slice(38, 44)) && /^\s*(\+?\d+\s*)?('|[A-Z][A-Z0-9]*\()/i.test(t.slice(38))) s.dds += 1;
        else if (!t.slice(6, 44).trim() && /^\s*('[^']*'|[A-Z][A-Z0-9]*\()/i.test(t.slice(44))) s.dds += 1;
      }
    }

    // CL.
    if (/^(\w+:\s*)?PGM\b(\s+PARM\(.*)?\s*(\/\*.*)?$/i.test(u) || /^ENDPGM\b/i.test(u)) s.cl += 3;
    if (/^DCL(F)?\s+(VAR|FILE)\(/i.test(u)) s.cl += 3;
    else {
      const verb = /^(?:\w+:\s*)?([A-Z][A-Z0-9]{1,9})\b/i.exec(u)?.[1]?.toUpperCase() ?? '';
      if (CL_COMMANDS.has(verb) && /\b[A-Z]{2,10}\(/i.test(u)) s.cl += 3;
      else if (/^(\w+:\s*)?[A-Z][A-Z0-9]{2,9}\s+[A-Z]{2,10}\((&\w+|\*[A-Z]+)/i.test(u)) s.cl += 2;
      else if (/^(IF|ELSE|DO|ENDDO|GOTO)\b.*(\bCOND\(|\bCMDLBL\(|&\w)/i.test(u)) s.cl += 2;
    }

    // SQL.
    if (/^CREATE\s+(OR\s+REPLACE\s+)?(FUNCTION|PROCEDURE|TABLE|VIEW|INDEX|TRIGGER|ALIAS|TYPE|VARIABLE|SCHEMA|SEQUENCE|MASK|PERMISSION)\b/i.test(u)) s.sql += 5;
    else if (/^(INSERT\s+INTO|DELETE\s+FROM|UPDATE\s+[\w."]+\s+SET|MERGE\s+INTO)\b/i.test(u)) s.sql += 3;
    else if (/^SELECT\b/i.test(u) && /\bFROM\b/i.test(u)) s.sql += 3;
    else if (/^(FROM|WHERE|GROUP\s+BY|ORDER\s+BY|HAVING|UNION(\s+ALL)?|(LEFT\s+(OUTER\s+)?|INNER\s+)?JOIN)\s+\S/i.test(u)) s.sql += 1;
    else if (/^(RETURNS\s+(TABLE|\w+)|LANGUAGE\s+SQL|READS\s+SQL\s+DATA|MODIFIES\s+SQL\s+DATA|NO\s+SQL|(NOT\s+)?DETERMINISTIC|EXTERNAL\s+NAME|PARAMETER\s+STYLE|SPECIFIC\s+\w+|DECLARE\s+\w+\s+(CURSOR|CHAR|VARCHAR|INT|INTEGER|DEC|DECIMAL|SMALLINT|BIGINT|DATE|TIMESTAMP)\b|RETURN\s+(SELECT|\())/i.test(u)) s.sql += 2;
    // SQL PL and the statements of a script that creates nothing: a condition handler is SQL
    // and nothing else; DROP, ALTER, COMMENT ON, LABEL ON, GRANT and REVOKE name an SQL object.
    else if (/^DECLARE\s+(CONTINUE|EXIT|UNDO)\s+HANDLER\s+FOR\b/i.test(u)) s.sql += 5;
    else if (/^(DROP|ALTER)\s+(FUNCTION|PROCEDURE|TABLE|VIEW|INDEX|TRIGGER|ALIAS|TYPE|VARIABLE|SCHEMA|SEQUENCE|MASK|PERMISSION|SPECIFIC\s+(FUNCTION|PROCEDURE))\s+[\w."]/i.test(u)) s.sql += 3;
    else if (/^(COMMENT|LABEL)\s+ON\s+\w/i.test(u) || /^(GRANT|REVOKE)\s+[\w ,]+\s+ON\s+\w/i.test(u)) s.sql += 3;
    // A comment line, however far its text is indented after the two hyphens.
    else if (/^--(\s|$)/.test(u) || /^--\S/.test(u)) s.sql += 0.5;

    // C / C++.
    if (/^#\s*(include|define|pragma|ifdef|ifndef|endif|elif|undef|if|else)\b/.test(u)) s.c += 3;
    else if (/\b(int|void)\s+main\s*\(/.test(u)) s.c += 3;
    else if (/^(typedef|struct|extern|static|unsigned|const|void|int|char|long|short|double|float)\b/.test(u) && /[;{(]\s*$/.test(u)) s.c += 2;
    else if (/^for\s*\([^;]*;[^;]*;[^)]*\)/.test(u) || (/->\w+/.test(u) && /;\s*$/.test(u))) s.c += 2;
    else if (/^(\}\s*;?|\{)\s*$/.test(u)) s.c += 0.5;

    // COBOL.
    if (/^PROGRAM-ID\s*\./i.test(u) || /\b(IDENTIFICATION|ENVIRONMENT|DATA|PROCEDURE)\s+DIVISION\b/i.test(u)) s.cobol += 5;
    else if (/^[A-Z][A-Z0-9-]*\s+SECTION\s*\./i.test(u) || /^STOP\s+RUN\s*\./i.test(u)) s.cobol += 3;
    else if (/\bPIC(TURE)?\s+[X9SV(]/i.test(u) || (/^(PERFORM|MOVE\s+\S+\s+TO)\b/i.test(u) && /\.\s*$/.test(u))) s.cobol += 2;

    // CMD source, REXX, UIM panel groups.
    if (/^CMD\s+PROMPT\(/i.test(u)) s.cmd += 5;
    else if (/^(PARM\s+KWD\(|ELEM\s|QUAL\s|DEP\s+CTL\(|PMTCTL\s)/i.test(u) && /\b(KWD|TYPE|CTL|PMTCTL)\(/i.test(u)) s.cmd += 3;
    if (firstCode && /^\/\*.*\bREXX\b.*\*\/$/i.test(u)) s.rexx += 5;
    else if (/^(PARSE\s+(UPPER\s+)?(ARG|VAR|VALUE|PULL)\b|ADDRESS\s+\w+|SAY\s+\S|SIGNAL\s+ON\b)/i.test(u)) s.rexx += 2;
    if (/^:E?PNLGRP\b/i.test(u)) s.uim += 5;
    else if (/^:(HELP|EHELP|PANEL|EPANEL|COPYR|CLASS|DATA|LISTDEF|TOPIC|TITLE|MENU|CMDGRP)\b/i.test(u)) s.uim += 3;
    else if (/^:[A-Za-z][A-Za-z0-9]*([. ]|$)/.test(u)) s.uim += 1;

    firstCode = false;
  }
  return s;
}

const DECISIVE = 5;

/**
 * Names the language of a source member from evidence. SEU's own format line decides first. Then the source
 * file name is only a hint, kept unless the visible lines clearly show another language. A file with no hint
 * needs strong evidence in the lines (one decisive line or several distinctive ones, and no rival); mixed or
 * too little to go on gives no answer, and no answer means no colours at all.
 */
export function detectLanguage(sourceFile: string, fmtLang: SourceLang | undefined, lines: string[], firstColumn: number): SourceKind | undefined {
  if (fmtLang) return fmtLang;
  const scores = scoreContent(lines, firstColumn);
  const ranked = (Object.keys(scores) as SourceKind[]).filter((k) => scores[k] > 0).sort((a, b) => scores[b] - scores[a]);
  const top = ranked[0];
  const hint = languageFromFile(sourceFile);
  if (hint) {
    if (top && top !== hint && scores[top] >= DECISIVE && scores[hint] * 2 < scores[top]) return top;
    return hint;
  }
  if (!top || scores[top] < DECISIVE) return undefined;
  const second = ranked[1];
  if (second && scores[second] * 2 > scores[top]) return undefined;
  return top;
}

/** The language of the visible lines alone (no file name, no format line). */
export function languageFromContent(lines: string[], firstColumn: number): SourceKind | undefined {
  return detectLanguage('', undefined, lines, firstColumn);
}

// ---------------------------------------------------------------------------
// SEU screen detection

const SEQ = /^(\d{4}\.\d{2}|\d{6,7}|'{7}|,{7})/;
/**
 * The heading's first entry, "Columns . . . :    1  71": a label, the dots, the colon and the
 * first and last column shown. The label is in the language of the host ("Columns" is English),
 * so it is known by its shape; the SEU==> line under it says that the screen is SEU.
 */
const SEU_COLUMNS = /^\s*\S[^:]*?\s\.\s*\.\s*\.\s*:\s*(\d+)\s+(\d+)/;
/**
 * The line above the first and under the last record ("*** Beginning of data ***", "*** End of
 * data ***", in the language of the host): asterisks, words, asterisks, and no sequence number.
 */
const SEU_DATA_MARKER = /^\s*\*{5,}\s+\S.*\s\*{5,}\s*$/;

/** Recognises an SEU edit/browse screen and returns its source lines. */
export function detectSeu(s: ScreenSnapshot): SeuScreen | undefined {
  if (s.rows < 10) return undefined;
  const head = rowText(s, 0);
  const cm = SEU_COLUMNS.exec(head);
  if (!cm) return undefined;
  let seuLine = false;
  let fmtLang: SourceLang | undefined;
  for (let r = 0; r < 4; r++) {
    const t = rowText(s, r);
    if (/SEU\s*==>/.test(t)) seuLine = true;
    fmtLang ??= languageFromFormatLine(t);
  }
  if (!seuLine) return undefined;
  const firstColumn = Number(cm[1]);
  const fm = /(\S+)\/(\S+)\s*$/.exec(head);
  const sourceFile = fm ? (fm[2] as string) : '';

  // Long input fields per row: in edit mode each data line is [sequence/line command][source].
  const longFieldStart = new Map<number, number>();
  for (const f of s.fields) {
    if (f.bypass || f.length < 20) continue;
    const row = Math.floor(f.start / s.cols);
    const col = f.start % s.cols;
    if (col > 0 && col < 20 && !longFieldStart.has(row)) longFieldStart.set(row, col);
  }
  const lines: SeuLine[] = [];
  for (let r = 2; r < s.rows - 2; r++) {
    const t = rowText(s, r);
    const fieldCol = longFieldStart.get(r);
    const seqOk = SEQ.test(t.trimStart().slice(0, 7)) || SEQ.test(t.slice(0, 7));
    if (fieldCol === undefined && !seqOk) continue;
    if (SEU_DATA_MARKER.test(t)) continue;
    const col = fieldCol ?? 8;
    const raw = t.slice(col).replace(/\0/g, ' ');
    lines.push({ row: r, col, text: raw });
  }
  if (!lines.length) return undefined;
  const kind = detectLanguage(sourceFile, fmtLang, lines.map((l) => l.text), firstColumn);
  return { lang: hasHighlighter(kind) ? kind : undefined, kind, firstColumn, sourceFile, lines };
}

/** Token kinds for each line of source text (one entry per character). */
export function highlightLines(lang: SourceLang, lines: string[], firstColumn = 1): Uint8Array[] {
  switch (lang) {
    case 'cl':
      return highlightCl(lines);
    case 'dds':
      return highlightDds(lines, firstColumn);
    case 'sql':
      return highlightSql(lines);
    case 'c':
      return highlightC(lines);
    default:
      return highlightRpg(lines, firstColumn);
  }
}

/** Per-cell token kinds for an SEU screen, or undefined when the screen is not SEU. */
export function highlightScreen(s: ScreenSnapshot): Uint8Array | undefined {
  const seu = detectSeu(s);
  if (!seu?.lang) return undefined;
  const cells = new Uint8Array(s.rows * s.cols);
  const kinds = highlightLines(seu.lang, seu.lines.map((l) => l.text), seu.firstColumn);
  seu.lines.forEach((l, i) => {
    const k = kinds[i] as Uint8Array;
    const base = l.row * s.cols + l.col;
    cells.set(k.subarray(0, Math.min(k.length, s.cols - l.col)), base);
  });
  return cells;
}
