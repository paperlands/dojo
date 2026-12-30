// bestiary/bake_ladder.mjs — HYBRID bake (potrace-now, author-later).
//
// Turns a LADDER of carved house SVGs (the unfolding-ladder waypoints) into a
// dense-waypoint evolve table. Each waypoint becomes a KEY in `order`; the
// runtime (assets/js/tiger/evolve.js) chains adjacent segments — the small,
// clean, structure-preserving deltas the spike proved (adjacent morph clean;
// endpoint morph slosh). Ring-only for the fast seat: extract each frame's
// DOMINANT contour (the tail-ring → ensō invariant), sample to a shared point
// count, and START-ALIGN each frame to its predecessor so the runtime's
// index-wise lerp corresponds. The hand-authored fixed alphabet
// (ring/brow/muzzle/whisk/soul centerlines) replaces this later.
//
// usage: node scripts/bestiary/bake_ladder.mjs <outJson> <key1>=<svg1> <key2>=<svg2> ...
import { readFileSync, writeFileSync } from "node:fs"
import pkg from "svg-path-properties"
import { lengthOf } from "./lib.mjs"
const { svgPathProperties } = pkg

const N = 120 // ring points (matches lib.N_RING so author-later stays compatible)

// --- affine transform parse/compose (house <g transform> → viewBox-150) ---
const mul = (M, T) => ({
  a: M.a * T.a + M.c * T.b, b: M.b * T.a + M.d * T.b,
  c: M.a * T.c + M.c * T.d, d: M.b * T.c + M.d * T.d,
  e: M.a * T.e + M.c * T.f + M.e, f: M.b * T.e + M.d * T.f + M.f,
})
const apply = (M, [x, y]) => [M.a * x + M.c * y + M.e, M.b * x + M.d * y + M.f]
function parseTransform(str) {
  let M = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }
  const re = /(scale|translate|matrix)\(([^)]*)\)/g
  let m
  while ((m = re.exec(str))) {
    const p = m[2].split(/[\s,]+/).map(Number)
    let T
    if (m[1] === "scale") T = { a: p[0], b: 0, c: 0, d: p[1] ?? p[0], e: 0, f: 0 }
    else if (m[1] === "translate") T = { a: 1, b: 0, c: 0, d: 1, e: p[0], f: p[1] ?? 0 }
    else T = { a: p[0], b: p[1], c: p[2], d: p[3], e: p[4], f: p[5] }
    M = mul(M, T)
  }
  return M
}

function readHouse(file) {
  const s = readFileSync(file, "utf8")
  const gt = (s.match(/<g\s+transform="([^"]*)"[^>]*id="body"/) ||
    s.match(/id="body"[^>]*transform="([^"]*)"/))?.[1] || ""
  const dm = s.match(/id="body"[\s\S]*?<path d="([\s\S]*?)"/)
  if (!dm) throw new Error("no id=body path in " + file)
  return { M: parseTransform(gt), d: dm[1].replace(/\s+/g, " ").trim() }
}

const splitSubpaths = (d) => (d.match(/[Mm][^Mm]*/g) || []).map((p) => p.trim())

function sampleSub(dsub, M, K) {
  const props = new svgPathProperties(dsub)
  const L = props.getTotalLength()
  if (!(L > 0)) return null
  const pts = []
  for (let i = 0; i < K; i++) {
    const { x, y } = props.getPointAtLength((i / K) * L)
    pts.push(apply(M, [x, y]))
  }
  let a = 0
  for (let i = 0; i < K; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[(i + 1) % K]
    a += x0 * y1 - x1 * y0
  }
  return { pts, area: Math.abs(a * 0.5) }
}

/** The dominant (largest-area) contour = the ring/tail-loop invariant. */
function dominantRing(file) {
  const { M, d } = readHouse(file)
  const subs = splitSubpaths(d).map((s) => sampleSub(s, M, N)).filter(Boolean)
  if (!subs.length) throw new Error("no subpaths in " + file)
  subs.sort((p, q) => q.area - p.area)
  return subs[0].pts
}

const centroid = (p) => {
  let x = 0, y = 0
  for (const q of p) { x += q[0]; y += q[1] }
  return [x / p.length, y / p.length]
}
const rev = (p) => [p[0], ...p.slice(1).reverse()]

/** Rotate/flip B's point order to minimise travel from A (index correspondence). */
function align(A, B) {
  const CA = centroid(A), CB = centroid(B)
  const Ac = A.map(([x, y]) => [x - CA[0], y - CA[1]])
  const test = (cand) => {
    const Cc = cand.map(([x, y]) => [x - CB[0], y - CB[1]])
    let best = 0, bestE = Infinity
    for (let o = 0; o < N; o++) {
      let e = 0
      for (let i = 0; i < N; i += 2) {
        const a = Ac[i], b = Cc[(i + o) % N]
        e += (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2
      }
      if (e < bestE) { bestE = e; best = o }
    }
    return { best, bestE }
  }
  const f = test(B), r = test(rev(B))
  const useRev = r.bestE < f.bestE, src = useRev ? rev(B) : B, off = useRev ? r.best : f.best
  return src.map((_, i) => src[(i + off) % N])
}

const args = process.argv.slice(2)
const outJson = args[0]
const pairs = args.slice(1).map((a) => {
  const i = a.indexOf("=")
  return { key: a.slice(0, i), file: a.slice(i + 1) }
})
if (!outJson || pairs.length < 2) {
  console.error("usage: bake_ladder.mjs <outJson> <key1>=<svg1> <key2>=<svg2> ...")
  process.exit(1)
}

let prev = null
const ring = []
for (const { key, file } of pairs) {
  let pts = dominantRing(file)
  if (prev) pts = align(prev, pts)
  prev = pts
  ring.push({
    key,
    pts: pts.map((p) => [+p[0].toFixed(2), +p[1].toFixed(2)]),
    len: +lengthOf(pts, true).toFixed(2),
  })
}

const table = { order: pairs.map((p) => p.key), groups: { ring } }
if (/"ms"\s*:|"duration"\s*:|"delay"\s*:/.test(JSON.stringify(table))) {
  throw new Error("table must be time-free")
}
writeFileSync(outJson, JSON.stringify(table))
console.log(`baked ${ring.length} ring waypoints → ${outJson}`)
console.log(`  order: ${table.order.join(" → ")}`)
