#!/usr/bin/env node
// keepbook-pdf — the Keep Book, as a printed book.
//
// Composed, not painted. It reads the model `keepbook.mjs --json` emits (one
// walk of the log: hand → work → press, with the diff between adjacent presses)
// and says only how the book LOOKS: markdown for the prose and the skeleton,
// raw LaTeX for the code and the plates, the design in keepbook.tex, the
// typesetting in pandoc + XeTeX.
//
// Ordering is the one thing it decides on its own, and it is the reader's
// question: who worked LAST comes first. Hands descend by their most recent
// press, works descend inside a hand, and the presses inside a work still read
// forward — a journey only reads upward from where it started. The HTML book
// runs oldest-first; print, handed round a staffroom, wants the news.
//
// Usage:
//   scripts/ops/prodkeep.sh --pdf [--clan TJC]
//   node scripts/ops/keepbook.mjs keep-latest.db --json | node scripts/ops/keepbook-pdf.mjs -
//   node scripts/ops/keepbook-pdf.mjs book.json [--out FILE] [--build DIR]
//
// Needs: pandoc and an engine with fontspec (xelatex or lualatex, PDF_ENGINE
// to choose). Plates are written into the build directory; the PDF is the only
// thing written elsewhere.

import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, rmSync, existsSync, copyFileSync } from "node:fs";
import { dirname, resolve, join, basename } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const DESIGN = join(REPO, "scripts/ops/keepbook.tex");
const SKELETON = join(REPO, "scripts/ops/keepbook-pandoc.tex");
const ENGINE = process.env.PDF_ENGINE || "xelatex";
// The decisions live in keepbook-compose.mjs, where the test suite can hold
// them; this file is the plumbing: read the model, write the markdown, run
// pandoc and the engine.
import {
  codeLatex,
  handLabel,
  lastDay,
  list,
  mdEsc,
  orderBook,
  pad,
  platePlan,
  plural,
  prose,
  pngSize,
  visualLines,
  when,
  workLabel,
} from "./keepbook-compose.mjs";

// ── args ──────────────────────────────────────────────────────────────────
const argv = process.argv.slice(2);
const input = argv.find((a) => !a.startsWith("--"));
const flag = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i === -1 ? null : argv[i + 1];
};
if (!input) {
  console.error("usage: keepbook-pdf.mjs <book.json|-> [--out FILE] [--build DIR]");
  process.exit(2);
}
const outPath = resolve(flag("out") || join(REPO, "backups/keep/keepbook.pdf"));
const build = resolve(flag("build") || join(REPO, "tmp/keepbook-pdf"));
rmSync(build, { recursive: true, force: true });
mkdirSync(build, { recursive: true });
// Reading a *pipe* is not reading a file: readFileSync(0) returns one chunk,
// and a book of 18 presses with their pictures is 700KB — it arrives truncated
// and JSON.parse says so. So drain stdin the way a stream wants to be drained.
const readInput = async () => {
  if (input !== "-") return readFileSync(input, "utf8");
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
};
const model = JSON.parse(await readInput());
// ── order, and the pieces the composer owns ───────────────────────────────
// Newest hand first, newest work first inside it, presses read forward (see
// keepbook-compose.mjs for why).
const chapters = orderBook(model);
const raw = (latex) => "```{=latex}\n" + latex.trim() + "\n```\n";

let plates = 0;
// A plate is written out once, and its shape is read from the PNG header — the
// composer needs no image library to know how big a drawing is.
function writeImage(s) {
  const name = `plate-${s.id.slice(0, 10)}.png`;
  const png = Buffer.from(s.image, "base64");
  writeFileSync(join(build, name), png);
  plates++;
  return { name, ...pngSize(png) };
}

// ── compose ───────────────────────────────────────────────────────────────
const md = [];
const lede = [
  "Every picture here was \\emph{drawn by a rule a student wrote}. Nothing was dragged into place.",
  "A shape exists because someone said, in plain words, how to walk it — \\emph{go forward, turn, go again} — and the turtle obeyed.",
  "So this book is not a gallery of results. It is the \\emph{walk}: each time a student pressed the circle, the code they had at that moment and the picture it made were kept together, side by side.",
  "Read down a page and you are watching someone \\emph{think}.",
];

md.push(
  raw(`
\\thispagestyle{empty}
\\vspace*{16mm}
\\noindent{\\kkick{// KEEP BOOK · ${prose(model.meta.span)}}\\par}
\\vspace{7mm}
\\noindent{\\kbrand\\fontsize{40}{44}\\selectfont\\color{kink} ${prose(model.meta.clan || "PaperLands")} Keep Book\\par}
\\vspace{9mm}
{\\itshape\\fontsize{12.5}{19}\\selectfont\\color{kmute} ${lede.map((p) => p + "\\par").join("\\vspace{3.6mm}")}}
\\vfill
\\noindent
\\kcensuscell{HANDS}{${model.totals.hands}}{students who bound a name to this room}\\hfill
\\kcensuscell{WORKS}{${model.totals.works}}{separate things they set out to build}\\hfill
\\kcensuscell{PRESSES}{${model.totals.presses}}{moments kept, code and picture together}\\hfill
\\kcensuscell{ROOMS}{${model.totals.clans.length}}{${prose(list(model.totals.clans.map((c) => c.toLowerCase())))}}\\par
\\vspace{9mm}
\\noindent{\\kkickdim{RENDERED ${prose(model.meta.generatedDay)} · FROM ${prose(basename(model.meta.db))}}\\par}
\\newpage
`),
);

// The contents carries what a teacher scans for — how much of each, and where
// it is — which a bare table of contents cannot say.
// A contents a teacher can scan: the hand, the room it worked in, how much of
// each, and the page. Columns are fixed-width paragraphs and a right-aligned
// page number, with the leaders in the gap — one row per hand, one line each.
// A contents a teacher can scan: the hand, the room it worked in, how much of
// each, and the page. One line per hand, leaders to the page number — set as a
// paragraph rather than a tabular, because a leader needs stretchable space and
// a table cell has none.
const tocRows = chapters
  .map((hand) => {
    const presses = hand.works.reduce((n, w) => n + w.stations.length, 0);
    const mine = `${plural(hand.works.length, "work", "works")} · ${plural(presses, "press", "presses")}`;
    return (
      `\\noindent{\\itshape\\fontsize{13}{16}\\selectfont\\color{kink} ${prose(hand.name)}}` +
      `\\hspace{2.5mm}{\\kkickdim{${prose(hand.clan).toUpperCase()}}}` +
      `\\hspace{4mm}{\\kkickdim{${prose(mine).toUpperCase()}}}` +
      `{\\color{krule}\\dotfill}{\\kkickdim{\\pageref{${handLabel(hand)}}}}\\par` +
      `\\vspace{2.4mm}`
    );
  })
  .join("\n");

md.push(
  raw(`
\\noindent{\\kkick{// WHO IS IN HERE}\\par}
\\vspace{3mm}
\\noindent{\\kbrand\\fontsize{24}{26}\\selectfont\\color{kink} Contents\\par}
\\vspace{4mm}
{\\color{krule}\\hrule height 0.45pt}
\\vspace{6mm}
${tocRows}
\\vspace{2mm}
\\newpage
`),
);

chapters.forEach((hand, hi) => {
  const presses = hand.works.reduce((n, w) => n + w.stations.length, 0);
  const tally = list([
    plural(hand.works.length, "work", "works"),
    plural(presses, "press", "presses"),
    `last seen ${lastDay(hand)}`,
  ]);
  md.push(raw(`\\kchaphand{HAND ${pad(hi + 1)} · ${prose(hand.clan).toUpperCase()}}`));
  md.push(`# ${mdEsc(hand.name)} {#${handLabel(hand)}}\n`);
  md.push(raw(`\\ktally{${prose(tally)}}`));

  hand.works.forEach((work) => {
    const n = work.stations.length;
    md.push(
      raw(
        `\\kseckick{${prose(
          list([plural(n, "press", "presses"), n > 1 ? "kept from first to last" : "kept once"]),
        )}}`,
      ),
    );
    // The title is the door, exactly as in the HTML book: printing a 110
    // character URL as a caption is how a page gets a line 60pt too wide.
    md.push(
      work.href
        ? `## [${mdEsc(work.title)}](${work.href}) {#${workLabel(work)}}\n`
        : `## ${mdEsc(work.title)} {#${workLabel(work)}}\n`,
    );

    const who = [];
    if (work.group) who.push(["GROUP", work.group]);
    if (work.members.length) who.push(["MEMBERS", list(work.members)]);
    md.push(
      raw(
        (work.question ? `\\kquestion{${prose(work.question)}}` : `\\kquestionnone`) +
          who.map(([k, v]) => `\n\\kwho{${k}}{${prose(v)}}`).join(""),
      ),
    );
    work.stations.forEach((s, i) => {
      const prev = i ? work.stations[i - 1] : null;
      // Composition, driven by the two things that vary: the shape of the
      // picture and the length of the code (keepbook-compose.mjs, platePlan).
      const plate = s.image ? writeImage(s) : null;
      const { side, width } = platePlan(plate, s.lines);
      const frame = plate
        ? `\\kplate{${prose(plate.name)}}{${width}}{what it drew}`
        : `\\kplateempty{0.62\\linewidth}{no picture kept}`;
      const wrote = s.lines.some((l) => l.toks.some((t) => t.text.trim()));
      const src = wrote
        ? `\\begin{ksrc}\n${codeLatex(s.lines)}\n\\end{ksrc}`
        : `\\kbaresrc{the sheet was pressed with nothing written in it}`;
      const right = (prev
        ? list([
            s.beat,
            s.changed
              ? plural(s.changed, "line moved", "lines moved")
              : "same code, new run",
          ])
        : "first press").toUpperCase();
      const head = `\\kpresshead{PRESS ${i + 1}}{${prose(s.title)}}{${prose(when(s))}}{${prose(
        right,
      )}}`;

      md.push(
        raw(`
\\begin{kpress}
${head}
${
  side
    ? `\\noindent\\begin{minipage}[t]{0.37\\linewidth}\\vspace{0pt}\n${frame}\n\\end{minipage}\\hfill\n\\begin{minipage}[t]{0.59\\linewidth}\\vspace{0pt}\n${src}\n\\end{minipage}\\par`
    : `${frame}\n${src}`
}
\\khash{${s.href ? s.href.replace(/[&#%_]/g, (c) => "\\" + c) : "\\relax"}}{${prose(s.id.slice(0, 16))}}
\\end{kpress}
`),
      );
    });
  });
});

// The reading legend, in the book's own voice — the same lesson the HTML
// colophon teaches, minus the things that only make sense with a cursor.
md.push(
  raw(`
\\clearpage
\\chapter*{Colophon}
\\markboth{Colophon}{}
\\ktally{HOW TO READ THIS}
`),
);
md.push(
  [
    "A \\emph{press} is one moment a student chose to keep. Lines marked `{\\kmarkplus}`{=latex} are what they added since their last press;",
    "lines marked `{\\kmarkminus}`{=latex}, on a warmer ground, are what they took away — re-inked rather than struck through, because a struck line at nine points is a line nobody reads.",
    "The gap between presses (`+4 min`) is how long they worked before keeping again: the rhythm of the thinking.",
    "",
    "Every press carries its own content address, printed under it. That address is a door: it opens this press in the live room at `dojo.paperland.sg` (`?fork=`);",
    "the work’s title opens the latest press of that work. Nothing in this book was retyped — it was rendered straight from the room’s journal, which only ever appends.",
    "",
    `Rendered ${model.meta.generatedDay} from \`${basename(model.meta.db)}\`${
      model.meta.clan ? ` · room \`${model.meta.clan}\`` : ""
    }.`,
  ].join("\n"),
);
md.push("\n");

// ── build ─────────────────────────────────────────────────────────────────
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(join(build, "keepbook.md"), md.join("\n"));

const run = (cmd, args, opts = {}) =>
  execFileSync(cmd, args, { encoding: "utf8", stdio: "pipe", ...opts });

try {
  run("pandoc", [
    join(build, "keepbook.md"),
    "-o",
    join(build, "keepbook.tex"),
    "-s",
    "-f",
    "markdown-smart",
    "--top-level-division=chapter",
    "--include-in-header",
    DESIGN,
    "--template",
    SKELETON,
    "-V",
    "documentclass=book",
    "-V",
    "classoption=openany",
    "-V",
    "classoption=twoside",
    "-V",
    "fontsize=11pt",
    "-V",
    "papersize=a4",
    "-V",
    "colorlinks=true",
    "-V",
    "linkcolor=kink",
    "-V",
    "urlcolor=kaccent",
    "-V",
    "citecolor=kaccent",
    "-M",
    `title=${model.meta.clan || "PaperLands"} Keep Book`,
    "-M",
    "author=PaperLands",
    "-M",
    `date=${model.meta.span}`,
  ]);
} catch (e) {
  console.error("pandoc failed:\n" + (e.stderr || e.message));
  process.exit(1);
}

// Twice: the contents asks for page numbers that only exist after a pass.
let log = "";
for (let pass = 1; pass <= 2; pass++) {
  try {
    log = run(ENGINE, ["-interaction=nonstopmode", "keepbook.tex"], {
      cwd: build,
      env: { ...process.env, MKTEXTFM: "0" },
    });
  } catch (e) {
    log = (e.stdout || "") + (e.stderr || "");
    // A missing format file is the engine saying it is not installed. Say that
    // once, in the voice of the fix, rather than dumping the transcript. A
    // missing *metric* (Latin Modern, in a minimal TeX) is not this: LaTeX
    // carries on, and it is counted as noise further down.
    if (/I can't find the format file|xelatex\.fmt|Fatal error/.test(log)) {
      console.error(
        `${ENGINE} cannot run here (no format file or no fonts). Install the TeX\n` +
          `packages (Arch: texlive-xetex texlive-fontsrecommended), or build the\n` +
          `format for this user:\n` +
          `  fmtutil --user --byfmt=xelatex   # needs an entry in ~/.texlive/texmf-config/web2c/fmtutil.cnf`,
      );
      process.exit(1);
    }
    if (!existsSync(join(build, "keepbook.pdf"))) {
      console.error(`${ENGINE} failed:\n` + log.split("\n").slice(-30).join("\n"));
      process.exit(1);
    }
  }
}

const pages = Number((log.match(/\((\d+) pages?/) || [])[1] || 0);
copyFileSync(join(build, "keepbook.pdf"), outPath);

// A minimal TeX lacks two things pandoc and hyperref ask for anyway: Latin
// Modern (the class's size file) and the pzdr dingbat hyperref loads at 1sp to
// pad link boxes. LaTeX carries on without both, so they are counted as noise
// — named, never mistaken for a real error — and anything else is reported.
const fatal = log.match(/^!.*$/gm) || [];
const known = fatal.filter((l) => /lmroman|TU\/lmr|pzdr|XeTeXLink/.test(l));
const unknown = fatal.filter((l) => !/lmroman|TU\/lmr|pzdr|XeTeXLink/.test(l));
const overfull = (log.match(/Overfull \\hbox/g) || []).length;
if (unknown.length) {
  console.error(`engine warnings (${unknown.length}):`);
  for (const l of unknown.slice(0, 6)) console.error("  " + l);
}
console.error(
  `keepbook-pdf: ${chapters.length} hands · ${chapters.reduce(
    (n, h) => n + h.works.length,
    0,
  )} works · ${model.totals.presses} presses · ${plates} plates · ${pages} pages -> ${outPath}`,
);
if (overfull) console.error(`  ${overfull} overfull lines — see ${join(build, "keepbook.log")}`);
if (known.length) console.error(`  (${known.length} Latin Modern misses ignored — minimal TeX install)`);
