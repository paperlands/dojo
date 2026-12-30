// keepbook-compose — the rules of composition, apart from the plumbing.
//
// keepbook-pdf.mjs drives pandoc and XeTeX; this module decides the things
// that are actually decisions: what order the book is read in, how a line of a
// student's code becomes LaTeX, and where a picture goes on the page. Pure in,
// pure out, so the test suite can hold them without a database or a TeX.
//
// The one rule that is not a detail: the book is ordered by who worked LAST.
// The HTML book (keepbook.mjs) reads oldest-first, which is right for a scroll
// and wrong for a staffroom — 18 presses from 10 hands, and the question is
// "who has been at it".

// ── order: latest first, journeys read forward ─────────────────────────────
export function orderBook(model) {
  return [...model.chapters]
    .sort((a, b) => b.lastAt - a.lastAt)
    .map((hand) => ({
      ...hand,
      works: [...hand.works]
        .sort((a, b) => b.lastAt - a.lastAt)
        .map((work) => ({
          ...work,
          // A press is read where it happened: the first press of a work is
          // read before the tenth, whatever order the hands arrive in.
          stations: [...work.stations].sort((a, b) => a.ts - b.ts),
        })),
    }));
}

// ── words ──────────────────────────────────────────────────────────────────
// Two grammars share the page: markdown for what pandoc typesets, LaTeX for the
// blocks handed over verbatim. A student's title is allowed to contain anything,
// including both grammars' punctuation.
export function texEsc(s) {
  // A backslash becomes a command NAME, which has braces of its own — so the
  // backslashes are parked on a sentinel until everything else has been
  // escaped. Without that, a student writing `a\b` gets `\textbackslash\{\}b`,
  // which is not a command and stops the typesetter.
  const SENTINEL = "\u0000";
  return String(s ?? "")
    .replace(/\\/g, SENTINEL)
    .replace(/([{}])/g, "\\$1")
    .replace(/\$/g, "\\$")
    .replace(/&/g, "\\&")
    .replace(/#/g, "\\#")
    .replace(/%/g, "\\%")
    .replace(/_/g, "\\_")
    .replace(/\^/g, "\\textasciicircum{}")
    .replace(/~/g, "\\textasciitilde{}")
    .replace(/</g, "\\textless{}")
    .replace(/>/g, "\\textgreater{}")
    .replace(/[^\x00-\x7f]/g, (c) => (proseHas(c) ? c : `\\kglyph{${c}}`))
    .replaceAll(SENTINEL, "\\textbackslash{}");
}

// EB Garamond carries Latin-1 and the marks prose is set with; above that it
// carries nothing this book uses, and the one glyph the room does use there
// (⌄, in a worksheet's instructions) belongs to the code face. So: below
// U+2000 passes through, the typographic marks pass through, everything else is
// handed to the mono face rather than printed as a blank.
const PROSE_MARKS = "–—‘’“”…†‡•‰′″×÷";
const proseHas = (c) => c.codePointAt(0) < 0x2000 || PROSE_MARKS.includes(c);

// Print has no use for the three spaces a student left between two names, and a
// title is one line rather than a layout.
export const prose = (s) => texEsc(String(s ?? "").replace(/\s+/g, " ").trim());

export const mdEsc = (s) =>
  String(s ?? "").replace(/[\\`*_{}[\]()#+.!|<>$~^-]/g, (c) => `\\${c}`);

// ── the token faces, re-inked ─────────────────────────────────────────────
// One name per face the tokenizer emits (theme.js's own vocabulary, id:gw-grammar).
// An unmapped face is not an error — it prints in ink, as plain code.
export const TOK = {
  keyword: "kkw",
  tag: "kkw",
  number: "knum",
  variable: "kvar",
  def: "kvar",
  builtin: "kvar",
  ident: "kvar",
  comment: "kcom",
  labelName: "klabel",
  string: "kstr",
  link: "kstr",
  bracket: "kbrk",
  property: "kbrk",
  operator: "kop",
  meta: "kmeta",
  type: "ktype",
  heading: "khead",
  heading1: "khead",
  heading2: "khead",
  heading3: "khead",
  heading4: "khead",
  heading5: "khead",
  heading6: "khead",
  quote: "kquote",
  error: "kerr",
  strong: "kcom",
  emphasis: "kcom",
  monospace: "kmono",
  lineComment: "kmono",
};

export const face = (style) => (style ? TOK[style.split(/\s+/)[0]] : null);

// ── code ───────────────────────────────────────────────────────────────────
// A run of whitespace is emitted as an explicit width in characters of the code
// face. TeX collapses spaces; a column that shifts by one character is a lie
// about the program, and these programs are mostly indentation.
export const TAB = 2; // the room's own tab stop (the HTML book: `tab-size:2`)

export function indent(text) {
  let n = 0;
  for (const ch of text) n = ch === "\t" ? n + (TAB - (n % TAB)) : n + 1;
  return n;
}

// One line of code, with its diff mark and its number. Each token carries its
// own text, spaces and all: a whole-line token (a comment, a string) must not be
// re-spaced, and a token's inner spaces belong inside its macro. Only the gaps
// *between* tokens become explicit widths.
export function codeLatex(rows) {
  return rows
    .map(({ mark, toks }, i) => {
      let body = "";
      for (const t of toks) {
        const gap = t.text.match(/^[ \t]+/);
        if (gap) body += `\\kgap{${indent(gap[0])}}`;
        const text = t.text.slice(gap ? gap[0].length : 0);
        if (text === "") continue;
        const ink = face(t.style);
        body += ink ? `\\${ink}{${texEsc(text)}}` : texEsc(text);
      }
      if (body === "") body = "\\hspace*{0pt}";
      const m = mark === "same" ? "s" : mark === "new" ? "n" : "g";
      return `\\kline{${m}}{${i + 1}}{${body}}`;
    })
    .join("\n");
}

// How many printed lines a press's code needs. The measure holds about 72
// characters of Fira Code at 9pt, so a 94-column line folds once.
export const MEASURE = 72;
export const visualLines = (rows) =>
  rows.reduce((n, l) => n + visualLinesOf(l.toks), 0);
const visualLinesOf = (toks) =>
  Math.max(1, Math.ceil((toks.reduce((k, t) => k + t.text.length, 0) + 3) / MEASURE));

// ── where a picture goes ───────────────────────────────────────────────────
// A plate is a canvas the room kept, and its shape decides its place: a panorama
// (21:1 is common — a scene drawn across the whole canvas) wants the whole
// measure, a portrait wants less of it, and a roughly square drawing can sit
// beside short code. `size` is the PNG's pixel size.
export function platePlan(size, rows) {
  if (!size) return { side: false, width: "0.62\\linewidth" };
  const aspect = size.w / size.h;
  const side = aspect >= 0.6 && aspect <= 2.2 && visualLines(rows) <= 20;
  const width =
    aspect > 2.2
      ? "1.0\\linewidth"
      : aspect < 0.6
        ? "0.5\\linewidth"
        : side
          ? "0.99\\linewidth"
          : "0.62\\linewidth";
  return { side, width };
}

// A PNG is its own description: the IHDR chunk holds the size, so the composer
// needs no image library to know a plate's shape.
export function pngSize(png) {
  if (png.length < 24 || png.readUInt32BE(0) !== 0x89504e47) return { w: 1, h: 1 };
  return { w: png.readUInt32BE(16), h: png.readUInt32BE(20) };
}

// ── words for numbers, in the book's own voice ─────────────────────────────
export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
export const list = (xs) => xs.join(" · ");
export const when = (s) => `${s.day} · ${s.clock}`;
export const handLabel = (hand) => `hand-${hand.root.slice(0, 8)}`;
export const workLabel = (work) => `work-${String(work.key).slice(0, 8)}`;
export const pad = (n) => String(n).padStart(2, "0");

// The model owns the room's clock (Asia/Singapore) and already spells days in
// it; re-deriving a date here would be a second opinion about what day it was.
export function lastDay(hand) {
  const all = hand.works.flatMap((w) => w.stations).sort((a, b) => a.ts - b.ts);
  return all[all.length - 1]?.day ?? "";
}
