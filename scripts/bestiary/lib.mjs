// bestiary/lib.mjs — shared geometry for the age-evolve pipeline
// (specs/papertiger-evolve.org). Build-time only; the runtime organ lives in
// assets/js/tiger/evolve.js and reimplements only the cheap lerp.

export const BOX = 150
export const INK = "#ee9230"
export const SOUL = "#1a1a1a"
export const STROKE_W = 2.6

export const N_RING = 120
export const N_FACE = 72
export const N_SOUL = 32

// Ages rack + intent key (stance). Topology is shared across ALL of these:
// body/ring · body/face · soul/eye — same counts, same order, index identity.
export const ORDER = ["cub", "scout", "elder", "intent"]

/** Arc-length resample an anchor polyline to N points. */
export function resample(anchors, N, closed = false) {
  const pts = closed ? [...anchors, anchors[0]] : anchors.slice()
  const segLen = [], cum = [0]
  let total = 0
  for (let i = 0; i < pts.length - 1; i++) {
    const d = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1])
    segLen.push(d)
    total += d
    cum.push(total)
  }
  if (!(total > 0)) return Array.from({ length: N }, () => pts[0].slice())
  const out = []
  for (let k = 0; k < N; k++) {
    const s = (k / (closed ? N : N - 1)) * total
    let i = 0
    while (i < cum.length - 2 && cum[i + 1] < s) i++
    const f = segLen[i] ? (s - cum[i]) / segLen[i] : 0
    out.push([
      pts[i][0] + (pts[i + 1][0] - pts[i][0]) * f,
      pts[i][1] + (pts[i + 1][1] - pts[i][1]) * f,
    ])
  }
  return out
}

export function lengthOf(pts, closed = false) {
  let L = 0
  const n = pts.length
  const last = closed ? n : n - 1
  for (let i = 0; i < last; i++) {
    const a = pts[i], b = pts[(i + 1) % n]
    L += Math.hypot(b[0] - a[0], b[1] - a[1])
  }
  return L
}

export const pathD = (pts, close = false) =>
  "M" + pts.map((p) => `${p[0].toFixed(2)} ${p[1].toFixed(2)}`).join("L") + (close ? "Z" : "")

/** Parse a house age SVG into named stroke point lists (regex, zero-npm). */
export function parseAgeSvg(text) {
  const groups = {}
  const groupRe = /<g\b([^>]*)>([\s\S]*?)<\/g>/g
  let gm
  while ((gm = groupRe.exec(text))) {
    const attrs = gm[1], body = gm[2]
    const idm = attrs.match(/\bid="([^"]+)"/)
    if (!idm) continue
    const gid = idm[1]
    if (gid === "g10") continue
    const paths = []
    const pathRe = /<path\b([^>]*)\/?>/g
    let pm
    while ((pm = pathRe.exec(body))) {
      const pa = pm[1]
      const pid = (pa.match(/\bid="([^"]+)"/) || [])[1] || null
      const d = (pa.match(/\bd="([^"]*)"/) || [])[1]
      if (!d) continue
      const opm = pa.match(/\bopacity="([^"]+)"/)
      const opacity = opm ? Number(opm[1]) : undefined
      paths.push({ id: pid, pts: parsePathPts(d), closed: /Z\s*$/i.test(d.trim()), opacity })
    }
    const gop = attrs.match(/\bopacity="([^"]+)"/)
    groups[gid] = {
      id: gid,
      opacity: gop ? Number(gop[1]) : 1,
      paths,
    }
  }
  return groups
}

export function pathCommandCount(d) {
  const cmds = d.match(/[MLHVCSQTAZ]/gi) || []
  if (cmds.length === 0) return 0
  return cmds[0].toUpperCase() === "M" ? cmds.length - 1 : cmds.length
}

export function parsePathPts(d) {
  const tokens = d.match(/[MLHVCSQTAZ]|-?\d*\.?\d+(?:e[-+]?\d+)?/gi) || []
  const pts = []
  let i = 0, cmd = "M", x = 0, y = 0
  const num = () => Number(tokens[i++])
  while (i < tokens.length) {
    const t = tokens[i]
    if (/^[MLHVCSQTAZ]$/i.test(t)) {
      cmd = t.toUpperCase()
      i++
      if (cmd === "Z") continue
    }
    if (cmd === "M" || cmd === "L") {
      x = num(); y = num()
      pts.push([x, y])
      if (cmd === "M") cmd = "L"
    } else if (cmd === "H") {
      x = num(); pts.push([x, y])
    } else if (cmd === "V") {
      y = num(); pts.push([x, y])
    } else {
      i++
    }
  }
  return pts
}

export function svgForAge({ ring, face, soul, faceOpacity = 1, soulOpacity = 1, strokeW = STROKE_W }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${BOX} ${BOX}" width="${BOX}" height="${BOX}">
  <g id="body" fill="none" stroke="${INK}" stroke-width="${strokeW}" stroke-linecap="round" stroke-linejoin="round">
    <path id="ring" d="${pathD(ring)}"/>
    <path id="face" opacity="${faceOpacity}" d="${pathD(face)}"/>
  </g>
  <g id="soul" fill="${SOUL}" stroke="none" opacity="${soulOpacity}">
    <path id="eye" d="${pathD(soul, true)}"/>
  </g>
</svg>
`
}
