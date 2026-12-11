#!/usr/bin/env node
// keepbook — render a Keep backup as a report book a teacher can read.
//
// The keeps table is a log: one row per moment a student pressed the circle.
// A teacher does not want a log. They want the JOURNEY — which hand, asking
// what, and how the code grew between one press and the next. So this walks
// the log's own hierarchy and prints it as a book:
//
//   clan (the room) → root (a hand, TOFU-bound) → target (a work) → keeps
//
// Keeps sharing a `target` are revisions of one work (id:ka-works-bind), and
// their order in the author's clock IS the journey. The diff between adjacent
// revisions is the evidence of iteration — the thing worth reporting.
//
// Usage:
//   node scripts/ops/keepbook.mjs <backup.db> [--clan TJC] [--out FILE]
//   scripts/ops/prodkeep.sh --book --clan TJC
//
// Needs: sqlite3 on PATH. Emits ONE self-contained .html — images inlined as
// data URIs, no external requests — so it survives being emailed as a file.

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { plangModeSpec } from "../../assets/js/editor/plang-mode.js";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

// ── args ──────────────────────────────────────────────────────────────────
const argv = process.argv.slice(2);
const db = argv.find((a) => !a.startsWith("--"));
const flag = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i === -1 ? null : argv[i + 1];
};
// A switch, not a value — `flag` reads the argument after, which is nothing.
const has = (name) => argv.includes(`--${name}`);
if (!db) {
  console.error("usage: keepbook.mjs <backup.db> [--clan NAME] [--out FILE]");
  process.exit(2);
}
const onlyClan = flag("clan");
const outPath =
  flag("out") ||
  join(dirname(resolve(db)), `keepbook${onlyClan ? "-" + slug(onlyClan) : ""}.html`);

// The rabbithole the book points at. ?fork= is the share word (id:la-fork-pull):
// HEAD is the work id, an older press is that keep. Clan rides because it
// names the room. The host is prod so a mailed file still opens the live one.
const HOLE = "https://dojo.paperland.sg/shell";
const HEX64 = /^[0-9a-f]{64}$/;

function shareRef(keepId, workId, headId) {
  if (headId && keepId === headId && HEX64.test(workId || "")) return workId;
  return HEX64.test(keepId || "") ? keepId : null;
}

function hole(clan, ref) {
  if (!ref) return null;
  const q = new URLSearchParams();
  if (clan) q.set("clan", clan);
  q.set("fork", ref);
  return `${HOLE}?${q}`;
}

// ── read ──────────────────────────────────────────────────────────────────
// -readonly so rendering a report can never rewrite the archive it reads.
const sql = (q) =>
  execFileSync("sqlite3", ["-readonly", "-json", db, q], {
    encoding: "utf8",
    maxBuffer: 1 << 28,
  }).trim();
const rows = (q) => (sql(q) ? JSON.parse(sql(q)) : []);

const keeps = rows(`
  SELECT k.id, k.clan, k.root, k.target, k.ts_t, k.shared_at,
         json_extract(k.message,'$.title')     AS title,
         json_extract(k.message,'$.buffer_id') AS buffer_id,
         s.text AS source,
         hex(k.image) AS image_hex
    FROM keeps k
    LEFT JOIN sources s ON s.id = json_extract(k.message,'$.source_id')
   ORDER BY k.ts_t ASC, k.ts_n ASC`);

const roots = new Map(rows(`SELECT root, clan, author_id FROM roots`).map((r) => [r.root, r]));

// Letters live on authors.name (id:ki-orient). Absent on pre-author backups.
let authorNames = new Map();
try {
  authorNames = new Map(
    rows(`SELECT author_id, name FROM authors`).map((r) => [r.author_id, r.name]),
  );
} catch {
  /* table may not exist on older snapshots */
}

const live = keeps.filter((k) => !onlyClan || k.clan === onlyClan);
if (!live.length) {
  console.error(
    onlyClan ? `no keeps for clan "${onlyClan}" in ${db}` : `no keeps in ${db}`,
  );
  process.exit(1);
}

// ── the author's name ─────────────────────────────────────────────────────
// Prefer authors.name (id:ki-orient). Fallback peels a legacy D007 mint so
// pre-migration backups still render; the live schema no longer holds D007.
function readAuthor(authorId) {
  if (!authorId) return { name: "unknown", joined: null };
  const fromTable = authorNames.get(authorId);
  if (typeof fromTable === "string" && fromTable !== "") {
    return { name: fromTable, joined: null };
  }
  for (let i = 1; i < authorId.length; i++) {
    try {
      const tail = Buffer.from(authorId.slice(i), "base64").toString("utf8");
      if (/^\d{4}-\d{2}-\d{2}T[\d:.]+Z?$/.test(tail)) {
        return { name: authorId.slice(0, i), joined: tail };
      }
    } catch {
      /* not a boundary — keep peeling */
    }
  }
  return { name: authorId.slice(0, 12) + "…", joined: null };
}

// ── the header the worksheet asks them to fill ────────────────────────────
// The buffer opens on a template: a `###`-fenced block holding the question,
// the group, the members; then the code; then an optional worked SAMPLE the
// sheet tells them to delete. Students fill none, some, or all of it, and two
// of the eight wrote no header at all — so every field here is optional and
// an unfilled `[ ]` is absent, not empty string.
const TEMPLATE_NOISE = [
  /^#\s*Place your code below/i,
  /^#\s*After adding your code above/i,
  /^\*\s*Delete sample below before submitting/i,
];

function parseSource(text) {
  if (!text) return { question: null, group: null, members: [], code: "" };
  // "", header, code, [the worked sample the sheet says to delete — dropped]
  const parts = text.split(/^###[ \t]*$/m);
  const header = parts.length >= 3 ? parts[1] : "";
  const body = parts.length >= 3 ? parts[2] : text;

  const field = (re) => {
    const m = header.match(re);
    if (!m) return null;
    // Answers arrive bare or wrapped in the template's [ ] brackets.
    const v = m[1].replace(/^\s*\[?\s*/, "").replace(/\s*\]?\s*$/, "").trim();
    return v || null;
  };
  const question = field(/^\s*\*+\s*Question:\s*(.*)$/m);
  const group = field(/^\s*\|?\s*Your Group Name:\s*(.*)$/m);
  const membersRaw = header.match(/^\s*\|?\s*Team Members:\s*(.*)$/m);
  const members = membersRaw
    ? membersRaw[1]
        .split(",")
        .map((s) => s.replace(/[[\]]/g, "").trim())
        .filter(Boolean)
    : [];

  const code = body
    .split("\n")
    .filter((l) => !TEMPLATE_NOISE.some((re) => re.test(l.trim())))
    .join("\n")
    .replace(/^\n+/, "")
    .replace(/\s+$/, "");

  return { question, group, members, code };
}

// ── what changed between two presses ──────────────────────────────────────
// Plain LCS over lines. A teacher reads this as "what did they try next", so
// unchanged lines stay visible for context — this is a report, not a patch.
function diffLines(before, after) {
  const a = before === null ? [] : before.split("\n");
  const b = after.split("\n");
  if (before === null) return b.map((text) => ({ mark: "same", text }));

  const n = a.length, m = b.length;
  const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);

  const out = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) out.push({ mark: "same", text: b[j++] }), i++;
    else if (L[i + 1][j] >= L[i][j + 1]) out.push({ mark: "gone", text: a[i++] });
    else out.push({ mark: "new", text: b[j++] });
  }
  while (i < n) out.push({ mark: "gone", text: a[i++] });
  while (j < m) out.push({ mark: "new", text: b[j++] });
  return out;
}

// ── the room's own linting ────────────────────────────────────────────
// THE tokenizer (id:gw-grammar) — the same face a student sees while they
// write. A second highlighter would be a second language. Stream is the
// CM6 StringStream the lit tests already stand in for; state walks the
// whole program so a meadow or a `#` margin does not leak onto the next line.
class Stream {
  constructor(text) { this.string = text; this.pos = 0; this.start = 0 }
  sol()  { return this.pos === 0 }
  eol()  { return this.pos >= this.string.length }
  peek() { return this.string[this.pos] }
  next() { return this.pos < this.string.length ? this.string[this.pos++] : undefined }
  eat(m) {
    const c = this.string[this.pos];
    const ok = typeof m === "string" ? c === m : c && m.test(c);
    if (ok) { this.pos++; return c }
  }
  eatWhile(re) { const s = this.pos; while (!this.eol() && re.test(this.string[this.pos])) this.pos++; return this.pos > s }
  eatSpace()   { const s = this.pos; while (!this.eol() && /[ \t]/.test(this.string[this.pos])) this.pos++; return this.pos > s }
  skipToEnd()  { this.pos = this.string.length }
  current()    { return this.string.slice(this.start, this.pos) }
  indentation(){ return this.string.length - this.string.replace(/^[ \t]*/, "").length }
  match(pattern, consume = true) {
    if (typeof pattern === "string") {
      if (this.string.slice(this.pos, this.pos + pattern.length) === pattern) {
        if (consume !== false) this.pos += pattern.length;
        return true;
      }
      return null;
    }
    const m = this.string.slice(this.pos).match(pattern);
    if (m && m.index > 0) return null;
    if (m && consume !== false) this.pos += m[0].length;
    return m;
  }
}

function lintProgram(src) {
  const state = plangModeSpec.startState();
  return String(src ?? "").split("\n").map((line) => {
    const stream = new Stream(line);
    const toks = [];
    while (!stream.eol()) {
      stream.start = stream.pos;
      const style = plangModeSpec.token(stream, state);
      if (stream.pos === stream.start) stream.next();
      toks.push({ text: stream.current(), style });
    }
    return toks;
  });
}

// Paint each diff line with the tokens of the program it came from, so a
// deleted line still wears the face it had when it was alive.
function paintDiff(diff, before, after) {
  const prevTok = before == null ? [] : lintProgram(before);
  const nextTok = lintProgram(after);
  let i = 0, j = 0;
  return diff.map((line) => {
    if (line.mark === "gone") return { ...line, toks: prevTok[i++] || [] };
    if (line.mark === "new")  return { ...line, toks: nextTok[j++] || [] };
    i++;
    return { ...line, toks: nextTok[j++] || [] };
  });
}

function paintToks(toks) {
  if (!toks?.length) return "&nbsp;";
  return toks
    .map(({ text, style }) => {
      const body = esc(text);
      if (!style) return body;
      const cls = style
        .split(/\s+/)
        .filter(Boolean)
        .map((s) => `t-${s}`)
        .join(" ");
      return `<span class="${cls}">${body}</span>`;
    })
    .join("");
}

// ── shaping the log into a book ───────────────────────────────────────────
// One chapter per hand; within a hand, one section per work; within a work,
// the presses in the author's own order.
const hands = new Map();
for (const k of live) {
  if (!hands.has(k.root)) {
    const meta = roots.get(k.root) || {};
    hands.set(k.root, {
      root: k.root,
      clan: k.clan,
      ...readAuthor(meta.author_id),
      works: new Map(),
    });
  }
  const hand = hands.get(k.root);
  const workKey = k.target || k.buffer_id || k.root;
  if (!hand.works.has(workKey)) hand.works.set(workKey, { key: workKey, stations: [] });
  hand.works.get(workKey).stations.push(k);
}

for (const hand of hands.values()) {
  hand.firstAt = Math.min(...[...hand.works.values()].flatMap((w) => w.stations.map((s) => s.ts_t)));
  for (const work of hand.works.values()) {
    work.stations.forEach((s) => (s.parsed = parseSource(s.source)));
    // A work is titled by where it ARRIVED, not where it started — the last
    // press is the one the student chose to leave standing.
    const last = work.stations[work.stations.length - 1];
    work.title = last.title || "untitled";
    work.question = work.stations.map((s) => s.parsed.question).filter(Boolean).pop() || null;
    work.group = work.stations.map((s) => s.parsed.group).filter(Boolean).pop() || null;
    work.members = work.stations.map((s) => s.parsed.members).filter((m) => m.length).pop() || [];
  }
}
const chapters = [...hands.values()].sort((a, b) => a.firstAt - b.firstAt);

// ── words for numbers ─────────────────────────────────────────────────────
function slug(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const SG = "Asia/Singapore"; // the room's own clock — the students' wall time
const when = (ms, opts) =>
  new Date(ms).toLocaleString("en-SG", { timeZone: SG, hour12: false, ...opts });
const day = (ms) => when(ms, { day: "2-digit", month: "short", year: "numeric" });
const clock = (ms) => when(ms, { hour: "2-digit", minute: "2-digit" });

// The beat between presses: the rhythm of the work, in a teacher's units.
function beat(ms) {
  const s = Math.round(ms / 1000);
  if (s < 90) return `+${s}s`;
  const m = Math.round(s / 60);
  if (m < 90) return `+${m} min`;
  const h = ms / 3.6e6;
  if (h < 36) return `+${h.toFixed(h < 10 ? 1 : 0)} h`;
  return `+${Math.round(h / 24)} days`;
}

const span = (() => {
  const t = live.map((k) => k.ts_t);
  const lo = Math.min(...t), hi = Math.max(...t);
  return day(lo) === day(hi) ? day(lo) : `${day(lo)} — ${day(hi)}`;
})();

// ── --json: the same book, as data, for a renderer that is not HTML ───────
// One walk, many faces. This file owns the hierarchy — hand → work → press —
// and the diff between adjacent presses. A PDF renderer that re-derived either
// would be a second opinion about what a hand is, and the two would drift.
if (has("json")) {
  const handsOf = (hand) =>
    [...hand.works.values()].map((work) => {
      const last = work.stations[work.stations.length - 1];
      const workId = HEX64.test(work.key) ? work.key : last?.target;
      const headId = last?.id;
      const stations = work.stations.map((s, i) => {
        const prev = i ? work.stations[i - 1] : null;
        const before = prev ? prev.parsed.code : null;
        const lines = paintDiff(diffLines(before, s.parsed.code), before, s.parsed.code);
        return {
          id: s.id,
          title: s.title || "untitled",
          ts: s.ts_t,
          day: day(s.ts_t),
          clock: clock(s.ts_t),
          beat: prev ? beat(s.ts_t - prev.ts_t) : null,
          changed: prev ? lines.filter((l) => l.mark !== "same").length : null,
          href: hole(hand.clan, shareRef(s.id, workId, headId)),
          image: s.image_hex ? Buffer.from(s.image_hex, "hex").toString("base64") : null,
          lines: lines.map((l) => ({
            mark: l.mark,
            toks: (l.toks || []).map((t) => ({ text: t.text, style: t.style || null })),
          })),
        };
      });
      return {
        key: work.key,
        title: work.title,
        question: work.question,
        group: work.group,
        members: work.members,
        firstAt: work.stations[0].ts_t,
        lastAt: last.ts_t,
        href: hole(hand.clan, shareRef(headId, workId, headId)),
        stations,
      };
    });

  const model = {
    meta: {
      db: resolve(db),
      clan: onlyClan,
      generatedAt: new Date().toISOString(),
      generatedDay: day(Date.now()),
      hole: HOLE,
      span,
    },
    totals: {
      hands: chapters.length,
      works: chapters.reduce((n, h) => n + h.works.size, 0),
      presses: live.length,
      clans: [...new Set(live.map((k) => k.clan))],
    },
    chapters: chapters.map((hand) => {
      const works = handsOf(hand);
      return {
        root: hand.root,
        clan: hand.clan,
        name: hand.name,
        joined: hand.joined || null,
        firstAt: hand.firstAt,
        lastAt: Math.max(...works.map((w) => w.lastAt)),
        works,
      };
    }),
  };
  // A book of 18 presses with their pictures is ~700KB, and a pipe holds 64KB:
  // `process.exit` right after the write throws the rest away and hands the
  // reader a truncated model. Wait for the flush, then leave.
  await new Promise((done) => process.stdout.write(JSON.stringify(model), done));
  process.exit(0);
}

// ── the brand face, carried inside the file ───────────────────────────────
const FONT = join(REPO, "priv/static/fonts/paperLang.woff2");
const paperLang = existsSync(FONT)
  ? `@font-face{font-family:"paperLang";font-display:swap;src:url(data:font/woff2;base64,${readFileSync(FONT).toString("base64")}) format("woff2");}`
  : "";

// ── render ────────────────────────────────────────────────────────────────
// A press with nothing in the buffer is a real event — the sheet was kept
// before it was filled. Say so, rather than printing an empty box.
const codeBlock = (lines) => {
  if (!lines.some((l) => l.text.trim())) {
    return `<div class="code bare"><p>the sheet was pressed with nothing written in it</p></div>`;
  }
  // Joined with nothing, not "\n": `.ln` is display:block, and inside a <pre>
  // a literal newline BETWEEN the blocks renders as a second line break.
  return `
<div class="code" role="group" aria-label="PaperLang source">
  <pre>${lines
    .map(
      (l) =>
        `<span class="ln ${l.mark}"><span class="gutter" aria-hidden="true">${
          l.mark === "new" ? "+" : l.mark === "gone" ? "−" : " "
        }</span>${paintToks(l.toks)}</span>`,
    )
    .join("")}</pre>
</div>`;
};

function renderStation(s, i, prev, { clan, workId, headId }) {
  const after = s.parsed.code;
  const before = prev ? prev.parsed.code : null;
  const grew = prev ? diffLines(before, after) : after.split("\n").map((text) => ({ mark: "same", text }));
  const changed = prev ? grew.filter((l) => l.mark !== "same").length : 0;
  const lines = paintDiff(grew, before, after);
  const href = hole(clan, shareRef(s.id, workId, headId));
  const plate = s.image_hex
    ? `<img alt="What ${esc(s.title || "this run")} drew" loading="lazy"
             src="data:image/png;base64,${Buffer.from(s.image_hex, "hex").toString("base64")}">`
    : `<span>no picture kept</span>`;

  return `
<article class="station" id="k-${esc(s.id.slice(0, 10))}">
  <div class="beat" aria-hidden="true"></div>
  <header class="station-head">
    <span class="chip">press ${i + 1}</span>
    <h4>${esc(s.title || "untitled")}</h4>
    <time datetime="${new Date(s.ts_t).toISOString()}">${esc(day(s.ts_t))} · ${esc(clock(s.ts_t))}</time>
    ${prev ? `<span class="delta">${esc(beat(s.ts_t - prev.ts_t))}${changed ? ` · ${changed} lines moved` : " · same code, new run"}</span>` : `<span class="delta seed">first press</span>`}
  </header>
  <div class="plate-and-code">
    <figure class="plate${s.image_hex ? "" : " empty"}">
      ${href ? `<a class="hole" href="${esc(href)}" target="_blank" rel="noopener">${plate}</a>` : plate}
    </figure>
    ${codeBlock(lines)}
  </div>
  <footer class="prov">${
    href
      ? `<a class="hash hole" href="${esc(href)}" target="_blank" rel="noopener" title="open this press in the room">${esc(s.id.slice(0, 16))}</a>`
      : `<span class="hash" title="content address of this keep">${esc(s.id.slice(0, 16))}</span>`
  }</footer>
</article>`;
}

function copyable(text, inner) {
  if (!text) return inner;
  return `<button type="button" class="copy" data-copy="${esc(text)}">${inner}</button>`;
}

function sheetText(work, hand) {
  return [
    hand.name && `Name: ${hand.name}`,
    work.group && `Group: ${work.group}`,
    work.members.length && `Members: ${work.members.join(", ")}`,
    work.question && `Question: ${work.question}`,
  ]
    .filter(Boolean)
    .join("\n");
}

function renderWork(work, hand) {
  const clan = hand.clan;
  const last = work.stations[work.stations.length - 1];
  const workId = HEX64.test(work.key) ? work.key : last?.target;
  const headId = last?.id;
  const latest = hole(clan, shareRef(headId, workId, headId));
  const stations = work.stations
    .map((s, i) =>
      renderStation(s, i, i ? work.stations[i - 1] : null, { clan, workId, headId }),
    )
    .join("");
  const n = work.stations.length;
  const title = latest
    ? `<a class="hole" href="${esc(latest)}" target="_blank" rel="noopener">${esc(work.title)}</a>`
    : esc(work.title);
  const sheet = sheetText(work, hand);
  return `
<section class="work" id="w-${esc(slug(work.title))}-${esc(String(work.key).slice(0, 6))}">
  <div class="work-head">
    <p class="kicker">// ${n === 1 ? "one press" : `${n} presses`}${latest ? ` · <a class="hole" href="${esc(latest)}" target="_blank" rel="noopener">open in the room</a>` : ""}${sheet ? ` · ${copyable(sheet, "copy details")}` : ""}</p>
    <h3>${title}</h3>
    ${work.question ? `<p class="question">${copyable(work.question, esc(work.question))}</p>` : `<p class="question unasked">no question written down</p>`}
    ${
      work.group || work.members.length
        ? `<dl class="who">
      ${work.group ? `<div><dt>Group</dt><dd>${copyable(work.group, esc(work.group))}</dd></div>` : ""}
      ${work.members.length ? `<div><dt>Members</dt><dd>${copyable(work.members.join(", "), work.members.map(esc).join(" · "))}</dd></div>` : ""}
    </dl>`
        : ""
    }
  </div>
  <div class="stations">${stations}</div>
</section>`;
}

function renderChapter(hand, idx) {
  const works = [...hand.works.values()].sort((a, b) => a.stations[0].ts_t - b.stations[0].ts_t);
  const presses = works.reduce((n, w) => n + w.stations.length, 0);
  return `
<section class="chapter" id="h-${esc(slug(hand.name))}">
  <header class="chapter-head">
    <p class="kicker">// hand ${idx + 1} · ${esc(hand.clan)}</p>
    <h2>${copyable(hand.name, esc(hand.name))}</h2>
    <p class="tally">${works.length} ${works.length === 1 ? "work" : "works"} · ${presses} ${presses === 1 ? "press" : "presses"} · first arrived ${esc(day(hand.firstAt))}</p>
  </header>
  ${works.map((w) => renderWork(w, hand)).join("")}
</section>`;
}

const totals = {
  hands: chapters.length,
  works: chapters.reduce((n, h) => n + h.works.size, 0),
  presses: live.length,
  clans: [...new Set(live.map((k) => k.clan))],
};

const html = `<title>${esc(onlyClan || "PaperLands")} Keep Book</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
${paperLang}

/* The twilight palette, inherited from the PaperLands site (tailwind.config.js).
   This book deliberately lives in one visual world — the room's own dusk — so
   it declares every colour rather than inheriting a host theme. Print flips it
   to ink on paper further down, because a report book gets printed. */
:root{
  --twilight:#160F1B; --deep:#0F0A13;
  --phosphor:#F0A83D; --ember:#D96F37;
  --gold:#F1DBA4; --mute:#978CA2; --dim:#5D5366;
  --line:rgb(240 168 61 / .20); --line-soft:rgb(240 168 61 / .10);
  --display:"Cormorant Garamond",Lora,Georgia,serif;
  --body:Lora,Georgia,"Book Antiqua",serif;
  --mono:"FiraCode",ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
  --brand:"paperLang",var(--display);
  --measure:66ch;
  /* Abbott faces — the same linting a student writes under (theme.js). */
  --t-keyword:#d80450; --t-number:#D42A04; --t-name:#D3D05B;
  --t-comment:#fbb32f; --t-string:#e6a2f3; --t-bracket:#fef3b4;
  --t-meta:#ec6c99; --t-heading:#ffd479; --t-quote:#c2b280;
  --t-type:oklch(0.68 0.14 140); --t-error:oklch(0.63 0.21 25);
  --t-marker:rgb(251 179 47 / .35);
}
*{box-sizing:border-box}
body{
  margin:0;padding:0 clamp(1.1rem,5vw,3.5rem) 6rem;
  background:var(--twilight);color:var(--mute);
  font-family:var(--body);font-size:clamp(.95rem,1.05vw,1.02rem);line-height:1.75;
  -webkit-font-smoothing:antialiased;
}
.book{max-width:78rem;margin:0 auto}
h1,h2,h3,h4{text-wrap:balance;margin:0;font-weight:400}
img{max-width:100%;display:block}

.kicker{
  margin:0;font-family:var(--mono);font-size:.62rem;font-weight:400;
  text-transform:uppercase;letter-spacing:.32em;color:var(--phosphor);
  text-shadow:0 0 8px rgb(240 168 61 / .5);
}
.chip{
  border:1px solid var(--line);background:rgb(22 15 27 / .65);
  padding:.25rem .5rem;font-family:var(--mono);font-size:.58rem;
  letter-spacing:.14em;color:var(--phosphor);white-space:nowrap;
  text-shadow:0 0 6px rgb(240 168 61 / .55);
}
.rule{margin:clamp(3.5rem,9vh,6rem) 0;text-align:center;border:0}
.rule::before{
  content:'☙ ——— ✦ ——— ❧';display:block;font-size:.78rem;letter-spacing:.15em;
  color:rgb(240 168 61 / .45);font-family:var(--display);line-height:1;
}

/* ── cover ─────────────────────────────────────────────────────────── */
.cover{min-height:78vh;display:flex;flex-direction:column;justify-content:center;gap:clamp(1.5rem,4vh,2.6rem);padding-top:8vh}
.cover h1{
  font-family:var(--brand);font-size:clamp(2.6rem,8vw,6rem);line-height:.98;
  letter-spacing:.01em;color:var(--gold);max-width:14ch;
  text-shadow:0 0 18px rgb(240 168 61 / .28),0 0 60px rgb(217 111 55 / .18);
}
.cover .lede{max-width:var(--measure);font-size:clamp(1rem,1.4vw,1.14rem);line-height:1.8;margin:0}
.cover em{font-style:italic;color:var(--gold)}
.census{
  display:grid;gap:1px;background:var(--line-soft);border:1px solid var(--line);
  grid-template-columns:repeat(auto-fit,minmax(9rem,1fr));margin-top:1rem;
}
.census div{background:var(--twilight);padding:1.1rem 1.2rem}
.census dt{font-family:var(--mono);font-size:.56rem;letter-spacing:.26em;text-transform:uppercase;color:var(--dim)}
.census dd{
  margin:.5rem 0 0;font-family:var(--display);font-size:clamp(1.6rem,3vw,2.2rem);
  color:var(--phosphor);line-height:1;font-variant-numeric:tabular-nums;
}
.census dd small{display:block;font-family:var(--body);font-size:.8rem;color:var(--mute);margin-top:.45rem;line-height:1.5}

/* ── contents ──────────────────────────────────────────────────────── */
.contents ol{list-style:none;margin:1.6rem 0 0;padding:0;display:grid;gap:.15rem}
.contents a{
  display:flex;align-items:baseline;gap:1rem;padding:.7rem .2rem;
  text-decoration:none;color:var(--mute);border-bottom:1px solid var(--line-soft);
  transition:color .35s,border-color .35s;
}
.contents a:hover,.contents a:focus-visible{color:var(--gold);border-color:var(--line)}
.contents a:focus-visible{outline:2px solid var(--phosphor);outline-offset:3px}
.contents .nm{font-family:var(--display);font-size:1.3rem;font-style:italic;color:var(--gold)}
.contents .fill{flex:1;border-bottom:1px dotted rgb(93 83 102 / .5);transform:translateY(-.25rem)}
.contents .cnt{font-family:var(--mono);font-size:.64rem;letter-spacing:.16em;color:var(--dim);font-variant-numeric:tabular-nums}

/* ── chapter ───────────────────────────────────────────────────────── */
.chapter{margin-top:clamp(4rem,10vh,7rem);scroll-margin-top:2rem}
.chapter-head{border-top:1px solid var(--line);padding-top:1.6rem;margin-bottom:2.6rem}
.chapter-head h2{
  font-family:var(--brand);font-size:clamp(1.9rem,5vw,3.2rem);color:var(--gold);
  margin:.7rem 0 .5rem;line-height:1.05;
}
.tally{margin:0;font-family:var(--mono);font-size:.66rem;letter-spacing:.14em;color:var(--dim);text-transform:uppercase}

/* ── work ──────────────────────────────────────────────────────────── */
.work{margin:0 0 clamp(3rem,7vh,4.5rem)}
.work-head{max-width:var(--measure);margin-bottom:1.8rem}
.work-head h3{font-family:var(--display);font-style:italic;font-size:clamp(1.5rem,3.2vw,2.1rem);color:var(--phosphor);margin:.5rem 0 .7rem;line-height:1.15}
.hole{color:inherit;text-decoration:none}
.hole:hover,.hole:focus-visible{color:var(--gold)}
.kicker .hole{letter-spacing:.14em;text-shadow:none}
.kicker .hole:hover,.kicker .hole:focus-visible{color:var(--gold);text-decoration:underline;text-underline-offset:3px}
.plate .hole{display:block}
.plate .hole:hover img,.plate .hole:focus-visible img{outline:1px solid var(--phosphor);outline-offset:2px}
.hash.hole:hover,.hash.hole:focus-visible{color:var(--phosphor)}
.hole:focus-visible{outline:2px solid var(--phosphor);outline-offset:3px}
.question{margin:0;font-size:1.06rem;line-height:1.7;color:var(--gold)}
.question.unasked{color:var(--dim);font-style:italic;font-size:.92rem}
.who{display:flex;flex-wrap:wrap;gap:.4rem 2.2rem;margin:1.1rem 0 0}
.who div{display:flex;gap:.7rem;align-items:baseline}
.who dt{font-family:var(--mono);font-size:.56rem;letter-spacing:.24em;text-transform:uppercase;color:var(--dim)}
.who dd{margin:0;font-size:.92rem;color:var(--mute)}
.copy{
  appearance:none;background:none;border:0;padding:0;margin:0;
  font:inherit;color:inherit;cursor:copy;text-align:inherit;
  user-select:all;-webkit-user-select:all;
}
.copy:hover,.copy:focus-visible{color:var(--gold)}
.copy:focus-visible{outline:2px solid var(--phosphor);outline-offset:3px}
.copy.copied{color:var(--phosphor)}
.copy.copied::after{
  content:" copied";font-family:var(--mono);font-size:.56rem;
  letter-spacing:.16em;text-transform:uppercase;color:var(--phosphor);
  font-style:normal;font-weight:400;
}
.kicker .copy{letter-spacing:.14em;cursor:copy}

/* ── stations: the journey, drawn as a river down the left ─────────── */
.stations{display:flex;flex-direction:column}
.station{position:relative;padding:0 0 2.4rem 1.9rem;scroll-margin-top:2rem}
.station .beat{position:absolute;left:0;top:.6rem;bottom:0;width:1px;background:linear-gradient(to bottom,var(--line),var(--line-soft))}
.station:last-child .beat{bottom:2.4rem}
.station::before{
  content:'';position:absolute;left:-3px;top:.55rem;width:7px;height:7px;
  background:var(--phosphor);box-shadow:0 0 10px rgb(240 168 61 / .6);
}
.station-head{display:flex;flex-wrap:wrap;align-items:baseline;gap:.6rem 1rem;margin-bottom:1rem}
.station-head h4{font-family:var(--display);font-size:1.25rem;font-style:italic;color:var(--gold)}
.station-head time,.delta{font-family:var(--mono);font-size:.6rem;letter-spacing:.14em;color:var(--dim);text-transform:uppercase}
.delta{color:var(--ember)}
.delta.seed{color:var(--dim)}

.plate-and-code{display:grid;gap:1.4rem;grid-template-columns:minmax(0,1fr)}
@media (min-width:64rem){.plate-and-code{grid-template-columns:minmax(0,22rem) minmax(0,1fr);align-items:start}}
.plate{
  margin:0;position:relative;border:1px solid var(--line);background:var(--deep);
  padding:.6rem;
}
.plate::before,.plate::after{content:'';position:absolute;width:11px;height:11px}
.plate::before{left:-1px;top:-1px;border-left:1px solid var(--phosphor);border-top:1px solid var(--phosphor)}
.plate::after{right:-1px;bottom:-1px;border-right:1px solid var(--phosphor);border-bottom:1px solid var(--phosphor)}
.plate.empty{display:grid;place-items:center;min-height:9rem}
.plate.empty span{font-family:var(--mono);font-size:.6rem;letter-spacing:.2em;text-transform:uppercase;color:var(--dim)}

.code{border:1px solid var(--line-soft);background:var(--deep);overflow-x:auto}
.code.bare{display:grid;place-items:center;min-height:6rem;padding:1rem;overflow:visible}
.code.bare p{margin:0;font-family:var(--mono);font-size:.62rem;letter-spacing:.16em;text-transform:uppercase;color:var(--dim);text-align:center}
.code pre{margin:0;padding:1rem 0;font-family:var(--mono);font-size:.79rem;line-height:1.65;color:var(--mute);tab-size:2;font-variant-ligatures:contextual}
.ln{display:block;padding:0 1rem 0 0;white-space:pre}
.gutter{display:inline-block;width:1.9rem;padding-left:.7rem;color:var(--dim);user-select:none}
/* Growth is marked by a rule, not by washing the line one colour — the
   tokens keep the Abbott faces, the rule says what moved. */
.ln.new{background:rgb(240 168 61 / .07);box-shadow:inset 2px 0 0 var(--phosphor)}
.ln.new .gutter{color:var(--phosphor)}
.ln.gone{text-decoration:line-through;text-decoration-color:rgb(217 111 55 / .55);box-shadow:inset 2px 0 0 rgb(217 111 55 / .4)}
.ln.gone .gutter{color:var(--ember)}
.ln.gone [class^="t-"]{opacity:.45}

/* The linting itself — one class per tokenizer face (id:gw-grammar). */
.t-keyword,.t-tag{color:var(--t-keyword);font-weight:700}
.t-number{color:var(--t-number)}
.t-variable,.t-def,.t-builtin,.t-ident{color:var(--t-name)}
.t-comment,.t-labelName{color:var(--t-comment);font-style:italic;font-family:var(--body)}
.t-string,.t-link{color:var(--t-string)}
.t-link{text-decoration:underline;text-underline-offset:2px;text-shadow:0 0 8px rgb(230 162 243 / .55)}
.t-bracket,.t-property{color:var(--t-bracket)}
.t-operator,.t-arrow{font-weight:700}
.t-type{color:var(--t-type)}
.t-meta{color:var(--t-meta)}
.t-error{color:var(--t-error)}
.t-lineComment{color:var(--t-marker);font-size:.82em}
.t-heading,.t-heading1,.t-heading2,.t-heading3,.t-heading4,.t-heading5,.t-heading6{
  color:var(--t-heading);font-weight:700;font-family:var(--display)
}
.t-heading1{font-size:1.35em}.t-heading2{font-size:1.18em}.t-heading3{font-size:1.05em}
.t-strong{color:var(--t-comment);font-weight:700;font-family:var(--body)}
.t-emphasis{color:var(--t-comment);font-style:italic;font-family:var(--body)}
.t-quote{color:var(--t-quote);font-style:italic;font-family:var(--body)}
.t-monospace{opacity:.6}

.prov{margin-top:.7rem}
.hash{font-family:var(--mono);font-size:.55rem;letter-spacing:.1em;color:rgb(93 83 102 / .8);word-break:break-all}

/* ── colophon ──────────────────────────────────────────────────────── */
.colophon{margin-top:clamp(3rem,8vh,5rem);border-top:1px solid var(--line);padding-top:1.6rem;max-width:var(--measure)}
.colophon p{font-size:.85rem;line-height:1.7;color:var(--dim)}
.colophon code{font-family:var(--mono);font-size:.76rem;color:var(--mute);word-break:break-all}

@media (prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}

/* ── printed for the staffroom ─────────────────────────────────────── */
@media print{
  :root{
    --twilight:#FFFFFF;--deep:#FBF8F2;--phosphor:#8A5A16;--ember:#9A4A1E;
    --gold:#2A2028;--mute:#3A3340;--dim:#6B6472;
    --line:rgb(138 90 22 / .38);--line-soft:rgb(138 90 22 / .16);
    --t-keyword:#9A1840; --t-number:#9A2A10; --t-name:#6A6818;
    --t-comment:#8A5A16; --t-string:#7A3A88; --t-bracket:#5A4830;
    --t-meta:#8A3860; --t-heading:#6A4810; --t-quote:#6A6048;
    --t-type:#2A5A30; --t-error:#8A2018; --t-marker:rgb(138 90 22 / .45);
  }
  body{padding:0;font-size:10.5pt}
  .cover{min-height:auto;padding-top:0;page-break-after:always}
  .cover h1,.chapter-head h2{text-shadow:none}
  .kicker,.chip{text-shadow:none}
  .chapter{page-break-before:always;margin-top:0}
  .work,.station{page-break-inside:avoid}
  .contents{display:none}
  .plate-and-code{grid-template-columns:minmax(0,16rem) minmax(0,1fr)}
  .code{overflow:visible}
  .ln{white-space:pre-wrap}
  .t-link{text-shadow:none}
  .copy{cursor:auto;user-select:text;-webkit-user-select:text}
  .copy.copied::after,.kicker .copy{display:none}
}
</style>

<div class="book">

<header class="cover">
  <p class="kicker">// keep book · ${esc(span)}</p>
  <h1>${esc(onlyClan || "PaperLands")} Keep Book</h1>
  <p class="lede">
    Every picture here was <em>drawn by a rule a student wrote</em>. Nothing was
    dragged into place. A shape only exists because someone said, in plain words,
    how to walk it — <em>go forward, turn, go again</em> — and the turtle obeyed.
    <br><br>
    So this book is not a gallery of results. It is the <em>walk</em>: each time a
    student pressed the circle, the code they had at that moment and the picture it
    made were kept together, forever, side by side. Read down a page and you are
    watching someone <em>think</em>.
  </p>
  <dl class="census">
    <div><dt>Hands</dt><dd>${totals.hands}<small>students who bound a name to this room</small></dd></div>
    <div><dt>Works</dt><dd>${totals.works}<small>separate things they set out to build</small></dd></div>
    <div><dt>Presses</dt><dd>${totals.presses}<small>moments kept, code and picture together</small></dd></div>
    <div><dt>Rooms</dt><dd>${totals.clans.length}<small>${esc(totals.clans.join(" · "))}</small></dd></div>
  </dl>
</header>

<div class="rule" role="separator"></div>

<nav class="contents" aria-labelledby="toc-h">
  <p class="kicker">// who is in here</p>
  <h2 id="toc-h" class="sr-only" hidden>Contents</h2>
  <ol>
    ${chapters
      .map((h) => {
        const presses = [...h.works.values()].reduce((n, w) => n + w.stations.length, 0);
        return `<li><a href="#h-${esc(slug(h.name))}">
          <span class="nm">${esc(h.name)}</span>
          <span class="fill"></span>
          <span class="cnt">${h.works.size} ${h.works.size === 1 ? "work" : "works"} · ${presses} ${presses === 1 ? "press" : "presses"}</span>
        </a></li>`;
      })
      .join("")}
  </ol>
</nav>

${chapters.map(renderChapter).join('\n<div class="rule" role="separator"></div>\n')}

<footer class="colophon">
  <p class="kicker">// how to read this</p>
  <p style="margin-top:1rem">
    Click a name, a group, the members, or the question to copy it. The work's
    <em>copy details</em> takes the whole header at once — name, group, members, question —
    ready to paste into a marksheet.
  </p>
  <p>
    A <strong style="color:var(--mute);font-weight:400">press</strong> is one moment a student chose to keep.
    Lines marked <span style="color:var(--phosphor)">+</span> are what they added since their last press;
    <span style="color:var(--ember)">−</span> is what they took away. The gap between presses
    (<span style="color:var(--ember)">+4 min</span>) is how long they worked before keeping again — the rhythm of the thinking.
  </p>
  <p>
    Every press carries its own content address, printed under it — that address is a door:
    it opens this press in the live room at <code>dojo.paperland.sg</code> (<code>?fork=</code>).
    The work's title opens the latest. Nothing in this book was retyped:
    it was rendered straight from the room's journal, which only ever appends.
  </p>
  <p>Rendered ${esc(day(Date.now()))} from <code>${esc(db)}</code>${onlyClan ? ` · room <code>${esc(onlyClan)}</code>` : ""}</p>
</footer>

</div>
<script>
document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-copy]");
  if (!el) return;
  e.preventDefault();
  const text = el.getAttribute("data-copy");
  const done = () => {
    el.classList.add("copied");
    setTimeout(() => el.classList.remove("copied"), 1100);
  };
  const pick = () => {
    const r = document.createRange();
    r.selectNodeContents(el);
    const s = getSelection();
    s.removeAllRanges();
    s.addRange(r);
  };
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).then(done).catch(pick);
  } else {
    pick();
  }
});
</script>
`;

writeFileSync(outPath, html);
console.error(
  `keepbook: ${totals.hands} hands · ${totals.works} works · ${totals.presses} presses -> ${outPath}`,
);
console.log(outPath);
