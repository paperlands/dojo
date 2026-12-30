// bestiary/keys.mjs — VECTORIZE stage (Lever 1 shared-topology keys).
//
// Emits house SVGs with IDENTICAL stroke topology for every key:
//   body/ring · body/face · soul/eye
// Same point counts, same order — correspondence is index identity.
//
// Keys:
//   cub_age / scout_age / elder_age  — the ages rack
//   intent_age                       — intent stance as the SAME rack posed
//                                      for the alert face (ears on the ring,
//                                      structured brow/muzzle, open soul).
//                                      Not a dump of intent.svg's compound
//                                      crumbs — a true key, morphable from ages.
//
// usage: node scripts/bestiary/keys.mjs [outDir]
import { writeFileSync, mkdirSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import {
  N_RING, N_FACE, N_SOUL, ORDER, resample, svgForAge, STROKE_W,
} from "./lib.mjs"

const __dir = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dir, "../..")
const OUT = resolve(process.argv[2] || resolve(ROOT, "priv/static/papertiger"))

const CX = 75, CY = 78
const TAU = Math.PI * 2

/**
 * Open ring / ensō. Optional ear lobes (intent) as radius spikes at the crown.
 * gap / gapAt control the open; swell is brush pressure.
 */
function ringPath({
  r, gap, gapAt, swell = 0.05, tail = 0,
  rx = 1, ry = 1,
  ears = 0,          // 0 = none; >0 = ear lobe height
  earSpread = 0.55,  // radians from top for each ear
}) {
  const a0 = gapAt + gap / 2
  const a1 = gapAt + TAU - gap / 2
  const pts = []
  const M = 200
  // crown is -π/2 in standard math (x=cos, y=sin with y down → +π/2 is bottom)
  // our SVG y grows down; cos/sin standard: a=0 east, a=π/2 south.
  // Ears at top of head ≈ a = -π/2 ± earSpread  → use 3π/2 or -π/2
  const earL = -Math.PI / 2 - earSpread
  const earR = -Math.PI / 2 + earSpread
  const earW = 0.22 // half-width of ear bump in radians

  for (let i = 0; i <= M; i++) {
    const t = i / M
    const a = a0 + (a1 - a0) * t
    let rr = r * (1 + swell * Math.sin(a * 2 + 1.1) - 0.08 * Math.cos(a))
    if (ears > 0) {
      for (const ea of [earL, earR]) {
        let da = a - ea
        while (da > Math.PI) da -= TAU
        while (da < -Math.PI) da += TAU
        const u = Math.abs(da) / earW
        if (u < 1) {
          // smooth ear lobe: rise then a notch (two-peak ear silhouette)
          const lobe = Math.cos(u * Math.PI * 0.5)
          const notch = Math.cos(u * Math.PI) * 0.15
          rr += ears * (lobe * lobe - notch)
        }
      }
    }
    pts.push([CX + rr * rx * Math.cos(a), CY + rr * ry * Math.sin(a)])
  }
  if (tail > 0) {
    const last = pts[pts.length - 1]
    pts.push([last[0] - tail * 0.7, last[1] - tail * 0.15])
    pts.push([last[0] - tail * 1.1, last[1] + tail * 0.55])
  }
  return pts
}

/**
 * ONE continuous face stroke — structured, not a scribble.
 * Order (fixed, for morph):
 *   L-brow → crown peaks (W) → R-brow → nose bridge → tip →
 *   R-whisker out/back → L-whisker out/back → muzzle shelf
 * scale / drop / spread / ferocity pose the same skeleton.
 */
function facePath({
  scale = 1, drop = 0, spread = 1,
  brow = 1,      // forehead W amplitude
  nose = 1,      // nose length
  whisk = 1,     // whisker reach
  muzzle = 1,    // muzzle shelf width
}) {
  const s = scale
  const y0 = CY - 10 + drop
  const x0 = CX
  // brow / forehead W (three peaks — intent's signature mark)
  const b = 7 * s * brow
  const w = 11 * s * spread
  const anchors = [
    // left outer brow
    [x0 - w, y0 + 2 * s],
    [x0 - w * 0.72, y0 - b * 0.15],
    // left peak
    [x0 - w * 0.45, y0 - b * 0.95],
    // left valley
    [x0 - w * 0.18, y0 - b * 0.25],
    // center peak (taller)
    [x0, y0 - b * 1.15],
    // right valley
    [x0 + w * 0.18, y0 - b * 0.25],
    // right peak
    [x0 + w * 0.45, y0 - b * 0.95],
    // right outer brow
    [x0 + w * 0.72, y0 - b * 0.15],
    [x0 + w, y0 + 2 * s],
    // nose bridge down
    [x0 + 1.2 * s, y0 + 4 * s],
    [x0 + 0.4 * s, y0 + 8 * s * nose],
    // nose tip
    [x0, y0 + 11 * s * nose],
    // right whisker out
    [x0 + 4 * s, y0 + 12 * s * nose],
    [x0 + 12 * s * whisk, y0 + 11 * s],
    [x0 + 14 * s * whisk, y0 + 13.5 * s],
    // back toward muzzle
    [x0 + 5 * s, y0 + 14 * s],
    // muzzle shelf center
    [x0, y0 + 15 * s * muzzle],
    // left whisker out
    [x0 - 5 * s, y0 + 14 * s],
    [x0 - 14 * s * whisk, y0 + 13.5 * s],
    [x0 - 12 * s * whisk, y0 + 11 * s],
    [x0 - 4 * s, y0 + 12 * s * nose],
    // settle under nose
    [x0 - 0.5 * s, y0 + 11.5 * s * nose],
  ]
  return anchors
}

/** Soul eye — almond for intent, round for youth, pin for elder. */
function soulPath({ r, ox = 0, oy = -2, almond = 0 }) {
  const c = [CX + ox, CY + oy]
  const pts = []
  const M = 36
  for (let i = 0; i <= M; i++) {
    const a = (i / M) * TAU
    // almond: squash vertical, stretch horizontal, slight tilt via oy
    const rx = r * (1 + almond * 0.35)
    const ry = r * (1 - almond * 0.45)
    pts.push([c[0] + rx * Math.cos(a), c[1] + ry * Math.sin(a) * 0.85])
  }
  return pts
}

// ---------------------------------------------------------------------------
// THE KEYS — shared topology, posed per age / stance
// ---------------------------------------------------------------------------
export const AGES = {
  // lively coil, full face, liquid round eye
  cub: {
    ring: resample(ringPath({
      r: 34, gap: 0.42, gapAt: -1.2, swell: 0.09, tail: 14,
      rx: 1.1, ry: 0.94, ears: 0,
    }), N_RING),
    face: resample(facePath({
      scale: 1.05, drop: 4, spread: 1.05,
      brow: 0.85, nose: 0.9, whisk: 1.05, muzzle: 0.95,
    }), N_FACE),
    soul: resample(soulPath({ r: 5.8, ox: 5, oy: 2, almond: 0 }), N_SOUL, true),
    soulOpacity: 1,
    faceOpacity: 1,
    strokeW: 2.8,
  },

  // opens, thins, earless, eye smaller
  scout: {
    ring: resample(ringPath({
      r: 40, gap: 0.85, gapAt: -0.75, swell: 0.05, tail: 5,
      rx: 1.03, ry: 0.98, ears: 0,
    }), N_RING),
    face: resample(facePath({
      scale: 0.92, drop: 0, spread: 1.15,
      brow: 0.75, nose: 0.85, whisk: 1.2, muzzle: 0.9,
    }), N_FACE),
    soul: resample(soulPath({ r: 4.0, ox: 4, oy: 1, almond: 0.15 }), N_SOUL, true),
    soulOpacity: 0.85,
    faceOpacity: 1,
    strokeW: 2.5,
  },

  // bare open ensō; face residual; soul fused
  elder: {
    ring: resample(ringPath({
      r: 46, gap: 1.2, gapAt: -0.5, swell: 0.02, tail: 0,
      rx: 1, ry: 1, ears: 0,
    }), N_RING),
    face: resample(facePath({
      scale: 0.5, drop: 2, spread: 0.55,
      brow: 0.45, nose: 0.55, whisk: 0.4, muzzle: 0.5,
    }), N_FACE),
    soul: resample(soulPath({ r: 2.0, ox: 2, oy: 0, almond: 0 }), N_SOUL, true),
    soulOpacity: 0.0,
    faceOpacity: 0.75,
    strokeW: 2.4,
  },

  // INTENT — the alert face. Same rack, posed for the stance:
  // ring = nearly closed circle WITH ear lobes (the intent halo-frame)
  // face = full forehead W + nose + whiskers (reads as the face in intent.svg)
  // soul = open almond eye, full opacity (gaze is the point of intent)
  intent: {
    ring: resample(ringPath({
      r: 48, gap: 0.35, gapAt: 0.9, // small gap bottom-right, frame holds
      swell: 0.04, tail: 0,
      rx: 0.98, ry: 1.02,
      ears: 11, earSpread: 0.52,
    }), N_RING),
    face: resample(facePath({
      scale: 1.12, drop: -2, spread: 1.2,
      brow: 1.25, nose: 1.05, whisk: 1.15, muzzle: 1.05,
    }), N_FACE),
    soul: resample(soulPath({ r: 5.2, ox: -8, oy: 0, almond: 0.55 }), N_SOUL, true),
    soulOpacity: 1,
    faceOpacity: 1,
    strokeW: 2.7,
  },
}

export function writeKeys(outDir = OUT) {
  mkdirSync(outDir, { recursive: true })
  const files = []
  for (const key of ORDER) {
    const a = AGES[key]
    // ages keep _age suffix; intent is intent_age for the evolve rack
    const file = resolve(outDir, `${key}_age.svg`)
    writeFileSync(file, svgForAge({
      ring: a.ring, face: a.face, soul: a.soul,
      faceOpacity: a.faceOpacity, soulOpacity: a.soulOpacity,
      strokeW: a.strokeW ?? STROKE_W,
    }))
    files.push(file)
  }
  return files
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])
if (isMain) {
  const files = writeKeys(OUT)
  console.log(`bestiary keys → ${OUT}`)
  for (const f of files) console.log(`  ${f.split("/").pop()}`)
}
