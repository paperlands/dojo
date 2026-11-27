// THE DIAL'S FACE. One annular contour: open while a play stands, closed once it ends,
// and one centreline the light travels. The open band is a LOADED BRUSH — wettest at the
// head, running out behind it — so its silhouette is a function of where the light is.
// (id:nav-core-sill)
const R = 15.1                    // the rim the light rides
const T = 3                       // the band where the brush is wettest
const GAP = Math.PI * 58 / 180    // an opening, not a broken spinner
const APERTURE = -Math.PI / 9     // 20° above the horizon: where a day begins
const ZENITH = -Math.PI / 2       // noon weighs the closed ring
const TIP = 0.64                  // radians of taper at each tip
// 72 chords at 1.1px are still a curve, and 0.01px of sagitta is under any eye. The
// resolution is tuned to the 40px face: a LARGER ring must raise STEPS, or the brush's
// tips flare where the taper runs out between two samples. (id:nav-core-sill)
const STEPS = 72

const TAU = 2 * Math.PI
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x))
const mix = (a, b, t) => a + (b - a) * t
const smooth = x => { x = clamp(x); return x * x * (3 - 2 * x) }
// Thousandths, not hundredths: 0.01 quantisation is the same order as the taper's own
// tip widths, and it makes "which point carries the weight" ambiguous in the model.
const at = (a, r) => `${(20 + r * Math.cos(a)).toFixed(3)} ${(20 + r * Math.sin(a)).toFixed(3)}`

// The dial reads degrees from zenith; the contour is drawn in the SVG's own angle. One
// conversion, so the load and the turning gradient can never disagree about the head.
export const radians = deg => (deg - 90) * Math.PI / 180

// `seal` is the whole difference between a play that stands and one that ended: the
// closed ring is independent of where the light stopped. (id:nav-core-sill)
function contour(head, seal) {
    const span = seal ? TAU : TAU - GAP
    const from = seal ? 0 : APERTURE + GAP / 2
    const width = u => {
        const a = from + u * span
        const edge = smooth(Math.min(u, 1 - u) * span / TIP)
        const belly = .20 + .80 * Math.exp(2.25 * (Math.cos(a - head) - 1))
        const rest = 1.36 + .36 * Math.cos(a - ZENITH)
        return mix(T * edge * belly, rest, seal)
    }
    const outer = [], inner = []
    for (let i = 0; i <= STEPS; i++) {
        const u = i / STEPS, a = from + u * span, w = width(u) / 2
        outer.push(at(a, R + w))
        inner.push(at(a, R - w))
    }
    const out = `M${outer.join('L')}`, back = inner.reverse().join('L')
    return seal ? `${out}Z M${back}Z` : `${out}L${back}Z`
}

// The light's own road: the rim between the tips, drawn the way the sun walks.
const track = (() => {
    const span = TAU - GAP, from = APERTURE + GAP / 2
    let d = ''
    for (let i = 0; i <= STEPS; i++) d += `${i ? 'L' : 'M'}${at(from + i / STEPS * span, R)}`
    return d
})()

export const LAP_MS = 5200
// Clockwise degrees from zenith (0°) to the aperture's opening tip.
export const START_DEG = Math.round((APERTURE + GAP / 2 - ZENITH) * 180 / Math.PI)

// Elapsed time in degrees around the rim: the dial measures again. (id:nav-core-sill)
export const dialAngle = ms => START_DEG + (ms * 360) / LAP_MS

// Nearest angle congruent to `target` (mod 360) from `from` (within ±180°).
export const nearestAngle = (from, target) => from + ((((target - from) % 360) + 540) % 360 - 180)

// The band a play paints for a head standing at `head` (radians, SVG angle).
export const openAt = head => contour(head, 0)
export const OPEN = openAt(radians(START_DEG))
export const CLOSED = contour(ZENITH, 1)
export const TRACK = track
