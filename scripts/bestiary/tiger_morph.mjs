#!/usr/bin/env node
// tiger_morph.mjs — the papertiger metamorphosis engine (canon:
// specs/papertiger-moodboards.org id:moodboard-morph-toolchain).
//
// Lines EVOLVE, they do not crossfade. Given two carved house SVGs it pairs
// their ink subpaths by optimal assignment (Hungarian, munkres) and interpolates
// each pair INTRINSICALLY — edges in (angle, length) space — so strokes rotate
// and bend rather than melting through the centroid (the collapse that linear
// x/y interpolation and naive flubber both suffer). This is the build-time core;
// the runtime performer will consume pre-matched control-point arrays and only
// lerp them under its one rAF (RETHREAD generalized from draw/undraw to evolve).
//
// Correspondence quality tracks TOPOLOGY similarity: adjacent keyframes of one
// body (spring→pounce) morph beautifully; bodies of different structure
// (cub→bare-ensō) mispair — the case Lever 1 (shared-topology centerline carve)
// dissolves. See the spec.
//
// Needs: node, svg-path-properties, munkres-js (npm i in scripts/bestiary/).
// Render the emitted frame SVGs with rsvg-convert, encode with ffmpeg.
//
// Usage:
//   node scripts/bestiary/tiger_morph.mjs <from.svg> <to.svg> <outDir> \
//        [--frames 24] [--samples 200] [--top 14] [--ease smooth|linear]
import { readFileSync, writeFileSync } from "node:fs";
import pkg from "svg-path-properties";
import munkres from "munkres-js";
const { svgPathProperties } = pkg;

const args = process.argv.slice(2);
const pos = args.filter((a) => !a.startsWith("--"));
const opt = (k, d) => {
  const i = args.indexOf("--" + k);
  return i >= 0 && args[i + 1] ? args[i + 1] : d;
};
const [fromSvg, toSvg, outDir] = pos;
if (!fromSvg || !toSvg || !outDir) {
  console.error("usage: tiger_morph.mjs <from.svg> <to.svg> <outDir> [--frames N] [--samples K] [--top T] [--ease smooth|linear]");
  process.exit(1);
}
const N = +opt("frames", 24), K = +opt("samples", 200), TOP = +opt("top", 14);
const ease = opt("ease", "smooth") === "linear" ? (t) => t : (t) => t * t * (3 - 2 * t);
const STROKE = args.includes("--stroke"); // render centerline (fill:none) instead of fill

// --- read a normalized house SVG: the body g-transform and the ink path d ---
function readBody(file) {
  const s = readFileSync(file, "utf8");
  const dm = s.match(/id="body"[\s\S]*?<path d="([\s\S]*?)"/);
  if (!dm) throw new Error("no id=body path in " + file);
  // the g that carries id="body" holds the potrace coordinate transform
  const gt = s.match(/<g\s+transform="([^"]*)"[^>]*\bid="body"/) ||
             s.match(/<g[^>]*\bid="body"[^>]*transform="([^"]*)"/);
  return { d: dm[1].replace(/\s+/g, " ").trim(), transform: gt ? gt[1] : "" };
}

const splitSubpaths = (d) => (d.match(/[Mm][^Mm]*/g) || []).map((p) => p.trim());

function sampleSub(dsub, K) {
  const props = new svgPathProperties(dsub);
  const L = props.getTotalLength();
  if (!(L > 0)) return null;
  const pts = [];
  for (let i = 0; i < K; i++) { const { x, y } = props.getPointAtLength((i / K) * L); pts.push([x, y]); }
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < K; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[(i + 1) % K];
    const cr = x0 * y1 - x1 * y0; a += cr; cx += (x0 + x1) * cr; cy += (y0 + y1) * cr;
  }
  a *= 0.5;
  if (Math.abs(a) < 1e-9) {
    cx = pts.reduce((s, p) => s + p[0], 0) / K; cy = pts.reduce((s, p) => s + p[1], 0) / K;
    return { pts, area: 0, C: [cx, cy], len: L };
  }
  return { pts, area: a, C: [cx / (6 * a), cy / (6 * a)], len: L };
}

function dominant(subs, top) {
  const good = subs.filter(Boolean).sort((p, q) => Math.abs(q.area) - Math.abs(p.area));
  const total = good.reduce((s, p) => s + Math.abs(p.area), 0) || 1;
  const out = []; let acc = 0;
  for (const s of good) { out.push(s); acc += Math.abs(s.area); if (out.length >= top || acc / total > 0.97) break; }
  return out;
}

const rev = (pts) => [pts[0], ...pts.slice(1).reverse()];

function alignClosed(Apts, AC, Bpts, BC) {
  const Ac = Apts.map(([x, y]) => [x - AC[0], y - AC[1]]);
  const step = Math.max(1, Math.floor(K / 64));
  const bestOffset = (Bc) => {
    let best = 0, bestErr = Infinity;
    for (let o = 0; o < K; o += step) {
      let e = 0;
      for (let i = 0; i < K; i += step) { const a = Ac[i], b = Bc[(i + o) % K]; e += (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2; }
      if (e < bestErr) { bestErr = e; best = o; }
    }
    return { best, bestErr };
  };
  const f = bestOffset(Bpts.map(([x, y]) => [x - BC[0], y - BC[1]]));
  const Br = rev(Bpts);
  const r = bestOffset(Br.map(([x, y]) => [x - BC[0], y - BC[1]]));
  const useRev = r.bestErr < f.bestErr, src = useRev ? Br : Bpts, off = useRev ? r.best : f.best;
  return src.map((_, i) => src[(i + off) % K]);
}

function angLerp(a, b, t) { let d = ((b - a + Math.PI) % (2 * Math.PI)) - Math.PI; if (d < -Math.PI) d += 2 * Math.PI; return a + d * t; }

function intrinsic(Apts, Bpts, t) {
  const eA = [], eB = [];
  for (let i = 0; i < K; i++) {
    const a0 = Apts[i], a1 = Apts[(i + 1) % K], b0 = Bpts[i], b1 = Bpts[(i + 1) % K];
    eA.push([Math.hypot(a1[0] - a0[0], a1[1] - a0[1]), Math.atan2(a1[1] - a0[1], a1[0] - a0[0])]);
    eB.push([Math.hypot(b1[0] - b0[0], b1[1] - b0[1]), Math.atan2(b1[1] - b0[1], b1[0] - b0[0])]);
  }
  let x = Apts[0][0] * (1 - t) + Bpts[0][0] * t, y = Apts[0][1] * (1 - t) + Bpts[0][1] * t;
  const out = [[x, y]];
  for (let i = 0; i < K - 1; i++) {
    const len = eA[i][0] * (1 - t) + eB[i][0] * t, ang = angLerp(eA[i][1], eB[i][1], t);
    x += len * Math.cos(ang); y += len * Math.sin(ang); out.push([x, y]);
  }
  const gx = out[0][0] - x, gy = out[0][1] - y;
  for (let i = 1; i < K; i++) { const f = i / (K - 1); out[i][0] += gx * f; out[i][1] += gy * f; }
  return out;
}

const from = readBody(fromSvg), to = readBody(toSvg);
const A = dominant(splitSubpaths(from.d).map((d) => sampleSub(d, K)), TOP);
const B = dominant(splitSubpaths(to.d).map((d) => sampleSub(d, K)), TOP);
const n = Math.max(A.length, B.length);
const pad = (list, m) => {
  const out = list.slice();
  while (out.length < m) { const s = list[list.length - 1]; out.push({ pts: s.pts.map(() => s.C.slice()), area: 0, C: s.C.slice(), len: 0 }); }
  return out;
};
const Ap = pad(A, n), Bp = pad(B, n);

const bbox = (list) => {
  const xs = list.flatMap((s) => s.pts.map((p) => p[0])), ys = list.flatMap((s) => s.pts.map((p) => p[1]));
  return [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
};
const span = (Math.hypot(...bbox(Ap)) + Math.hypot(...bbox(Bp))) / 2 || 1;
const compact = (s) => (4 * Math.PI * Math.abs(s.area)) / (s.len * s.len || 1);
const cost = Ap.map((a) => Bp.map((b) => {
  const dc = Math.hypot(a.C[0] - b.C[0], a.C[1] - b.C[1]) / span;
  const da = Math.abs(Math.sqrt(Math.abs(a.area)) - Math.sqrt(Math.abs(b.area))) / Math.sqrt(span);
  const dk = Math.abs(compact(a) - compact(b));
  return dc * 1.3 + da * 0.4 + dk * 0.6;
}));
const pairs = munkres(cost.map((r) => r.slice()));
const aligned = pairs.map(([ai, bi]) => {
  const a = Ap[ai], b = Bp[bi];
  const Bal = a.area === 0 || b.area === 0 ? b.pts : alignClosed(a.pts, a.C, b.pts, b.C);
  return { a: a.pts, b: Bal };
});

const GWRAP = STROKE
  ? `<g transform="${from.transform}" fill="none" stroke="#ee9230" stroke-width="170" stroke-linecap="round" stroke-linejoin="round">`
  : `<g transform="${from.transform}" fill="#ee9230" stroke="none">`;
for (let fi = 0; fi < N; fi++) {
  const t = ease(N === 1 ? 1 : fi / (N - 1));
  let d = "";
  for (const { a, b } of aligned) {
    const pts = intrinsic(a, b, t);
    d += "M" + pts.map((p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join("L") + "Z";
  }
  writeFileSync(`${outDir}/f${String(fi).padStart(3, "0")}.svg`,
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 150 150" width="150" height="150">\n  ${GWRAP}<path fill-rule="evenodd" d="${d}"/></g>\n</svg>\n`);
}
console.log(`morph ${fromSvg.split("/").pop()} → ${toSvg.split("/").pop()}: ${A.length}→${B.length} dominant subpaths, ${N} frames → ${outDir}`);
