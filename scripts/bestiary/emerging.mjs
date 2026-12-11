// bestiary/emerging.mjs — arūpa → rūpa-arūpa → sarūpa: THE LINE CATCHES.
//
// Not blur-condensation (fog means nothing) and not a flame-pen tracing the
// contour (a genie-trace is an effect, not a being). Fire never traces —
// FIRE CATCHES ALONG FUEL, and the ink is the wick (the fire law,
// specs::anima-enso-bridge). Two layers, kept separate (Takahata/Miyazaki
// pipeline):
//   PERFORMANCE (settled)  the ember never travels: it sits at its hearth on
//     the night — held low burn (ma), one draft-dip-and-recover, one weighted
//     eruption with anticipation + overshoot, and a guttering death at the
//     end. Underdamped springs per frame = real weight.
//   TEXTURE (restrained, gated)  tiny deterministic edge-flicker, ON only
//     around the eruption and two brief gutter blips — zero otherwise; the
//     lick exists only inside the eruption event. Truthful guttering, no
//     continuous stylized licking.
// The emerging (rūpa-arūpa, the key center): a combustion FRONT creeps along
// the latent coil from the point of contact — mostly steady, quickening
// briefly where a new stroke catches (junction flares) — and behind the
// front the freshly caught line COOLS: white-hot bead → hot orange → settled
// ink. When all has cooled and the hearth gutters out, the two eyes CATCH
// LAST and stay lit a beat before settling dark (sarūpa): the fire dies
// everywhere except the gaze.
//
// usage: node scripts/bestiary/emerging.mjs [nFrames] [outDir]
import { readFileSync, writeFileSync, mkdirSync } from "node:fs"
import { execFileSync } from "node:child_process"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const __dir = dirname(fileURLToPath(import.meta.url))
const SRC = resolve(__dir, "papertiger/core/coiled_light.svg")
const N = Number(process.argv[2] || 73)
const OUT = resolve(process.argv[3] || resolve(__dir, "papertiger/_ladder/emerging"))

// --- path flattener, subpath-aware (position road + true ink length) --------
function flattenPieces(d, K = 20) {
  const tok = d.match(/[a-zA-Z]|-?\d*\.?\d+(?:e[-+]?\d+)?/g) || []
  let i = 0, cmd = "", x = 0, y = 0, sx = 0, sy = 0, px = null, py = null
  const pieces = [] // {pts, draw}
  let cur = null
  const num = () => Number(tok[i++])
  const start = (X, Y) => { cur = { pts: [[X, Y]], draw: true }; pieces.push(cur) }
  const emit = (X, Y) => cur.pts.push([X, Y])
  const cubic = (x1, y1, x2, y2, X, Y) => {
    for (let k = 1; k <= K; k++) {
      const t = k / K, m = 1 - t
      emit(
        m * m * m * x + 3 * m * m * t * x1 + 3 * m * t * t * x2 + t * t * t * X,
        m * m * m * y + 3 * m * m * t * y1 + 3 * m * t * t * y2 + t * t * t * Y,
      )
    }
    px = x2; py = y2; x = X; y = Y
  }
  const quad = (x1, y1, X, Y) =>
    cubic(x + (2 / 3) * (x1 - x), y + (2 / 3) * (y1 - y),
      X + (2 / 3) * (x1 - X), Y + (2 / 3) * (y1 - Y), X, Y)
  const arc = (rx, ry, rot, laf, sf, X, Y) => {
    if (rx === 0 || ry === 0) { emit(X, Y); x = X; y = Y; return }
    rx = Math.abs(rx); ry = Math.abs(ry)
    const phi = (rot * Math.PI) / 180, cp = Math.cos(phi), sp = Math.sin(phi)
    const dx = (x - X) / 2, dy = (y - Y) / 2
    const x1 = cp * dx + sp * dy, y1 = -sp * dx + cp * dy
    const lam = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry)
    if (lam > 1) { const s = Math.sqrt(lam); rx *= s; ry *= s }
    const sgn = laf === sf ? -1 : 1
    const den = rx * rx * y1 * y1 + ry * ry * x1 * x1
    const rad = Math.max(0, (rx * rx * ry * ry - den) / den)
    const co = sgn * Math.sqrt(rad)
    const cxp = (co * rx * y1) / ry, cyp = (-co * ry * x1) / rx
    const cx = cp * cxp - sp * cyp + (x + X) / 2
    const cy = sp * cxp + cp * cyp + (y + Y) / 2
    const ang = (ux, uy, vx, vy) => {
      const dot = ux * vx + uy * vy
      const len = Math.hypot(ux, uy) * Math.hypot(vx, vy)
      let a = Math.acos(Math.min(1, Math.max(-1, dot / len)))
      if (ux * vy - uy * vx < 0) a = -a
      return a
    }
    const th1 = ang(1, 0, (x1 - cxp) / rx, (y1 - cyp) / ry)
    let dth = ang((x1 - cxp) / rx, (y1 - cyp) / ry, (-x1 - cxp) / rx, (-y1 - cyp) / ry)
    if (!sf && dth > 0) dth -= 2 * Math.PI
    if (sf && dth < 0) dth += 2 * Math.PI
    for (let k = 1; k <= K; k++) {
      const th = th1 + (dth * k) / K
      emit(cx + rx * Math.cos(th) * cp - ry * Math.sin(th) * sp,
        cy + rx * Math.cos(th) * sp + ry * Math.sin(th) * cp)
    }
    x = X; y = Y
  }
  while (i < tok.length) {
    const t = tok[i]
    if (/^[a-zA-Z]$/.test(t)) { cmd = t; i++; if (/z/i.test(cmd)) { emit(sx, sy); x = sx; y = sy; continue } }
    const rel = cmd === cmd.toLowerCase()
    const C = cmd.toUpperCase()
    if (C === "M") {
      const X = num() + (rel ? x : 0), Y = num() + (rel ? y : 0)
      if (cur) pieces.push({ pts: [[x, y], [X, Y]], draw: false }) // pen lift-glide
      start(X, Y); x = sx = X; y = sy = Y; cmd = rel ? "l" : "L"
    }
    else if (C === "L") { const X = num() + (rel ? x : 0), Y = num() + (rel ? y : 0); emit(X, Y); x = X; y = Y }
    else if (C === "H") { const X = num() + (rel ? x : 0); emit(X, y); x = X }
    else if (C === "V") { const Y = num() + (rel ? y : 0); emit(x, Y); y = Y }
    else if (C === "C") { const a1 = num() + (rel ? x : 0), b1 = num() + (rel ? y : 0), a2 = num() + (rel ? x : 0), b2 = num() + (rel ? y : 0), X = num() + (rel ? x : 0), Y = num() + (rel ? y : 0); cubic(a1, b1, a2, b2, X, Y) }
    else if (C === "S") { const rx1 = px !== null ? 2 * x - px : x, ry1 = py !== null ? 2 * y - py : y, a2 = num() + (rel ? x : 0), b2 = num() + (rel ? y : 0), X = num() + (rel ? x : 0), Y = num() + (rel ? y : 0); cubic(rx1, ry1, a2, b2, X, Y) }
    else if (C === "Q") { const a1 = num() + (rel ? x : 0), b1 = num() + (rel ? y : 0), X = num() + (rel ? x : 0), Y = num() + (rel ? y : 0); quad(a1, b1, X, Y) }
    else if (C === "T") { const a1 = px !== null ? 2 * x - px : x, b1 = py !== null ? 2 * y - py : y, X = num() + (rel ? x : 0), Y = num() + (rel ? y : 0); quad(a1, b1, X, Y) }
    else if (C === "A") { const rx = num(), ry = num(), rot = num(), laf = num(), sf = num(), X = num() + (rel ? x : 0), Y = num() + (rel ? y : 0); arc(rx, ry, rot, laf, sf, X, Y) }
    else i++
    if (!/[CSQT]/.test(C)) { px = py = null }
  }
  for (const p of pieces) {
    let L = 0
    for (let k = 1; k < p.pts.length; k++)
      L += Math.hypot(p.pts[k][0] - p.pts[k - 1][0], p.pts[k][1] - p.pts[k - 1][1])
    p.len = L
  }
  return pieces
}

// --- source organs ----------------------------------------------------------
const src = readFileSync(SRC, "utf8")
const dOf = (id) => (src.match(new RegExp(`d="([^"]+)"[^>]*id="${id}"`)) ||
  src.match(new RegExp(`id="${id}"[^>]*d="([^"]+)"`)) || [])[1]
const dCoil = dOf("path1")
const dEyeL = dOf("path2")
const dEyeR = dOf("path3")
if (!dCoil || !dEyeL || !dEyeR) throw new Error("coiled_light anatomy not found")

const pieces = flattenPieces(dCoil)
const ROAD = pieces.reduce((s, p) => s + p.len, 0)          // pen travel incl. lifts
const L_INK = pieces.filter((p) => p.draw).reduce((s, p) => s + p.len, 0)

/** pen state at road-distance s: position, unit tangent, ink laid so far */
function penAt(s) {
  let acc = 0, ink = 0
  for (const p of pieces) {
    if (s > acc + p.len) { acc += p.len; if (p.draw) ink += p.len; continue }
    const local = s - acc
    let l = 0
    for (let k = 1; k < p.pts.length; k++) {
      const a = p.pts[k - 1], b = p.pts[k]
      const seg = Math.hypot(b[0] - a[0], b[1] - a[1])
      if (l + seg >= local && seg > 0) {
        const f = (local - l) / seg
        return {
          x: a[0] + (b[0] - a[0]) * f, y: a[1] + (b[1] - a[1]) * f,
          tx: (b[0] - a[0]) / seg, ty: (b[1] - a[1]) / seg,
          ink: ink + (p.draw ? local : 0),
        }
      }
      l += seg
    }
    const last = p.pts[p.pts.length - 1]
    return { x: last[0], y: last[1], tx: 1, ty: 0, ink: ink + (p.draw ? p.len : 0) }
  }
  const last = pieces[pieces.length - 1].pts.at(-1)
  return { x: last[0], y: last[1], tx: 1, ty: 0, ink: L_INK }
}

// --- helpers -----------------------------------------------------------------
const clamp01 = (u) => Math.min(1, Math.max(0, u))
const smooth = (u) => clamp01(u) ** 2 * (3 - 2 * clamp01(u))
const lerp = (a, b, u) => a + (b - a) * u
const hex = (a, b, u) => {
  const c = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))
  const [r1, g1, b1] = c(a), [r2, g2, b2] = c(b)
  return "#" + [lerp(r1, r2, u), lerp(g1, g2, u), lerp(b1, b2, u)]
    .map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")
}
const gauss = (t, t0, w) => Math.exp(-((t - t0) ** 2) / (2 * w * w))

// phases: arūpa [0,.2) · the catch [.2,.84) · last coals [.84,1]
const PH = { A: 0.2, B: 0.84 }
// the combustion front: mostly steady creep, two gentle quickenings — a fuse,
// not a dance; observed fire varies speed with the fuel, never with rhythm
function frontP(t) {
  if (t < PH.A) return 0
  if (t >= PH.B) return 1
  const u = (t - PH.A) / (PH.B - PH.A)
  return clamp01(u + 0.05 * Math.sin(u * Math.PI * 2) * (u < 0.5 ? 1 : 0.6))
}
// PERFORMANCE energy: held low burn; one draft dip-and-recover; one weighted
// eruption (anticipation → kick); guttering death at the end. Sparse. Ma.
function energy(t) {
  let E = 0.85
  E -= 0.30 * gauss(t, 0.10, 0.014)                       // draft: dip…
  E += 0.10 * gauss(t, 0.145, 0.02)                       // …and soft recover
  E += 0.55 * gauss(t, 0.20, 0.012) - 0.28 * gauss(t, 0.178, 0.009) // the catch
  E += 0.95 * gauss(t, 0.55, 0.014) - 0.42 * gauss(t, 0.522, 0.010) // eruption
  if (t > PH.B) { // guttering: dip, half-recover, sink
    const u = (t - PH.B) / (1 - PH.B)
    E -= 0.4 * gauss(u, 0.15, 0.08)
    E += 0.18 * gauss(u, 0.38, 0.09)
    E *= 1 - smooth((u - 0.35) / 0.5)
  }
  return Math.min(2.0, Math.max(0, E))
}
// TEXTURE gate: flicker exists only here — around the eruption, two gutter
// blips — and nowhere else. Amplitude stays tiny even when on.
function flickerGate(t) {
  return gauss(t, 0.55, 0.03) + 0.6 * gauss(t, 0.38, 0.008) + 0.6 * gauss(t, 0.66, 0.008)
}
const noise = (f, k) => { const s = Math.sin((f * 12.9898 + k * 78.233)) * 43758.5453; return (s - Math.floor(s)) * 2 - 1 }

// the flame being: three nested tongues, stretch h / squash w, tip lag,
// windward lick with its own (lagging) length — all in local coords, base at 0,0
function flamePath(h, w, tipLag, lick, r) {
  const H = 7.2 * h * r, W = 3.1 * w * r
  const tx = tipLag * W * 0.9
  const body = `M ${(-W).toFixed(2)} 0
    C ${(-W * 1.06).toFixed(2)} ${(-H * 0.36).toFixed(2)} ${(tx * 0.35 - W * 0.38).toFixed(2)} ${(-H * 0.62).toFixed(2)} ${tx.toFixed(2)} ${(-H).toFixed(2)}
    C ${(tx * 0.35 + W * 0.42).toFixed(2)} ${(-H * 0.58).toFixed(2)} ${(W * 1.06).toFixed(2)} ${(-H * 0.34).toFixed(2)} ${W.toFixed(2)} 0
    C ${(W * 0.55).toFixed(2)} ${(H * 0.16).toFixed(2)} ${(-W * 0.55).toFixed(2)} ${(H * 0.16).toFixed(2)} ${(-W).toFixed(2)} 0 Z`
  const lx = -Math.sign(tipLag || 1) * W * 0.7, lh = H * 0.52 * lick
  const lickD = lick > 0.12
    ? `M ${(lx - W * 0.22).toFixed(2)} ${(-H * 0.30).toFixed(2)}
       C ${(lx - W * 0.5).toFixed(2)} ${(-H * 0.30 - lh * 0.55).toFixed(2)} ${(lx + W * 0.05).toFixed(2)} ${(-H * 0.30 - lh * 0.8).toFixed(2)} ${(lx - W * 0.12).toFixed(2)} ${(-H * 0.30 - lh).toFixed(2)}
       C ${(lx + W * 0.18).toFixed(2)} ${(-H * 0.30 - lh * 0.5).toFixed(2)} ${(lx + W * 0.34).toFixed(2)} ${(-H * 0.32).toFixed(2)} ${(lx + W * 0.14).toFixed(2)} ${(-H * 0.18).toFixed(2)} Z`
    : ""
  return body + " " + lickD
}

// --- integrate + emit --------------------------------------------------------
mkdirSync(OUT, { recursive: true })
const eyeL = [62.5, 74], eyeR = [89.3, 71.4]
const HEARTH = penAt(0) // the ember sits where the wick begins; it never travels
let hPos = 0.85, hVel = 0, lickPos = 0, lickVel = 0
for (let f = 0; f < N; f++) {
  const t = N === 1 ? 1 : f / (N - 1)
  const p = frontP(t)
  const front = penAt(p * ROAD)
  // PERFORMANCE: settled ember — spring toward the phrased energy (weight);
  // the lick spring only ever chases the eruption, nothing else
  const E = energy(t)
  hVel += (E - hPos) * 0.30; hVel *= 0.74; hPos = Math.max(0, Math.min(2.2, hPos + hVel))
  const lickTarget = Math.max(0, (E - 1.15) * 1.6) // exists only inside the eruption
  lickVel += (lickTarget - lickPos) * 0.18; lickVel *= 0.78
  lickPos = Math.max(0, lickPos + lickVel)
  const squash = 1 / Math.sqrt(Math.max(hPos, 0.5))
  // TEXTURE: gated micro-flicker — tiny, deterministic, mostly zero
  const gate = flickerGate(t)
  const flickH = 1 + 0.05 * gate * noise(f, 1)
  const flickW = 1 + 0.03 * gate * noise(f, 2)
  // ground: night through warm dun to paper, riding the catch
  const g = smooth((t - PH.A - 0.04) / (PH.B - PH.A))
  const ground = g < 0.5 ? hex("#0d0b09", "#4a3520", g * 2) : hex("#4a3520", "#ffffff", (g - 0.5) * 2)
  // the hearth ember: alive while it has fuel, guttering out after the catch
  const emberOp = t < PH.B ? 1 : Math.max(0, 1 - smooth((t - PH.B) / 0.10))
  const emberS = lerp(1, 0.8, p) // it spends, but it does not zip
  // the cooling wick: three dash windows behind the front
  const inkVis = front.ink
  const hot = (a, len, col, w, op = 1) => a <= 0 ? "" :
    `<path d="${dCoil}" fill="none" stroke="${col}" stroke-width="${w}" stroke-linecap="round"
      stroke-dasharray="${Math.min(len, a).toFixed(1)} ${(L_INK + 20).toFixed(1)}"
      stroke-dashoffset="${(-(Math.max(0, a - len))).toFixed(1)}" opacity="${op}"/>`
  const catching = p > 0 && p < 1
  // junction flare: a brief puff where a new stroke has just caught
  let puff = ""
  if (catching) {
    let acc = 0
    for (const piece of pieces) {
      if (piece.draw && front.ink > acc && front.ink - acc < 7 && acc > 0) {
        const start = piece.pts[0]
        const a = clamp01(1 - (front.ink - acc) / 7)
        puff = `<circle cx="${start[0].toFixed(2)}" cy="${start[1].toFixed(2)}" r="${(3.2 * a + 1.6).toFixed(2)}" fill="url(#halo)" opacity="${(0.5 * a).toFixed(3)}"/>`
      }
      if (piece.draw) acc += piece.len
    }
  }
  // sarūpa: the eyes catch LAST — lit coals that settle into dark ink
  const kindle = t < 0.86 ? 0 : smooth((t - 0.86) / 0.07)
  const settle = t < 0.93 ? 0 : smooth((t - 0.93) / 0.07)
  const eyeStroke = hex("#ffd28a", "#ee9230", settle)
  const eyeFill = hex("#ff9933", "#1a1a1a", settle)
  const press = 1 + 0.06 * gauss(t, 0.85, 0.02)
  const eyeTx = (s, ex, ey) => `translate(${ex} ${ey}) scale(${s.toFixed(3)}) translate(${-ex} ${-ey})`
  const halo = (1 - g) ** 1.6 * 0.55 * emberOp
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 120" width="512" height="614">
  <defs>
    <radialGradient id="halo"><stop offset="0%" stop-color="#ff9933" stop-opacity="0.8"/>
      <stop offset="100%" stop-color="#ff9933" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="100" height="120" fill="${ground}"/>
  <g transform="translate(-30.214781,-11.593042)">
    <path d="${dCoil}" fill="#ffffff" fill-opacity="${(t >= PH.B ? smooth((t - PH.B) / (0.96 - PH.B)) : 0).toFixed(3)}"
      stroke="${hex("#f5811e", "#ee9230", Math.min(1, g + 0.3))}" stroke-width="${(1.0 * press).toFixed(2)}"
      stroke-dasharray="${inkVis.toFixed(1)} ${(L_INK + 20).toFixed(1)}" opacity="${p > 0 ? 1 : 0}"/>
    ${catching ? hot(inkVis, 14, "#f5811e", 1.35, 0.8) : ""}
    ${catching ? hot(inkVis, 5, "#ffd28a", 1.7, 0.95) : ""}
    ${catching ? `<circle cx="${front.x.toFixed(2)}" cy="${front.y.toFixed(2)}" r="1.5" fill="#fff3d9"/>
    <circle cx="${front.x.toFixed(2)}" cy="${front.y.toFixed(2)}" r="4.5" fill="url(#halo)" opacity="${(0.5 * (1 - g)).toFixed(3)}"/>` : ""}
    ${puff}
    ${emberOp > 0.01 ? `<g transform="translate(${HEARTH.x.toFixed(2)} ${HEARTH.y.toFixed(2)})" opacity="${emberOp.toFixed(3)}">
      <circle r="${(8.5 * emberS * Math.sqrt(Math.max(hPos, 0.2))).toFixed(2)}" fill="url(#halo)" opacity="${halo.toFixed(3)}"/>
      <path d="${flamePath(hPos * flickH, squash * flickW, 0.06 * gate * noise(f, 3), lickPos, emberS)}" fill="#ff9933"/>
      <path d="${flamePath(hPos * 0.9 * flickH, squash, 0.04 * gate * noise(f, 4), lickPos * 0.6, emberS * 0.62)}" fill="#ffb95e"/>
      <path d="${flamePath(hPos * 0.78, squash, 0, 0, emberS * 0.3)}" fill="#fff3d9"/>
    </g>` : ""}
    <g stroke="${eyeStroke}" stroke-width="0.8" fill="${eyeFill}"
      stroke-linecap="round" opacity="${kindle.toFixed(3)}">
      <path d="${dEyeL}" transform="${eyeTx(kindle, ...eyeL)}"/>
      <path d="${dEyeR}" transform="${eyeTx(kindle, ...eyeR)}"/>
    </g>
  </g>
</svg>
`
  writeFileSync(resolve(OUT, `f${String(f).padStart(2, "0")}.svg`), svg)
}

// --- rasterize + strip + film ----------------------------------------------
const pngs = []
for (let f = 0; f < N; f++) {
  const s = resolve(OUT, `f${String(f).padStart(2, "0")}.svg`)
  const png = s.replace(/\.svg$/, ".png")
  execFileSync("rsvg-convert", ["-o", png, s])
  pngs.push(png)
}
const step = Math.max(1, Math.round((N - 1) / 8))
const pick = pngs.filter((_, i) => i % step === 0).slice(0, 9)
if (!pick.includes(pngs[N - 1])) pick.push(pngs[N - 1])
execFileSync("montage", [...pick, "-tile", `${pick.length}x1`, "-geometry", "200x240+3+3", "-background", "white", resolve(OUT, "STRIP.png")])
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", "12", "-i", resolve(OUT, "f%02d.png"),
  "-vf", "format=yuv420p,pad=ceil(iw/2)*2:ceil(ih/2)*2", resolve(OUT, "emerging.mp4")])
console.log(`road=${ROAD.toFixed(0)} ink=${L_INK.toFixed(0)} → ${OUT}: ${N} frames, STRIP.png, emerging.mp4`)
