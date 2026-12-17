const R = 15.1
const T = 3
const GAP = Math.PI * 58 / 180
const APERTURE = -Math.PI / 9
const ZENITH = -Math.PI / 2
const TIP = 0.64

const STEPS = 72

const TAU = 2 * Math.PI
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x))
const mix = (a, b, t) => a + (b - a) * t
const smooth = x => { x = clamp(x); return x * x * (3 - 2 * x) }

const at = (a, r) => `${(20 + r * Math.cos(a)).toFixed(3)} ${(20 + r * Math.sin(a)).toFixed(3)}`

export const radians = deg => (deg - 90) * Math.PI / 180

function contour(head, seal) {
    const s = clamp(seal)
    const span = TAU - GAP * (1 - s)
    const from = APERTURE + GAP / 2 // the leading tip holds its seat: the mouth shuts from its trailing edge, so the walk continues the stroke instead of sliding the hole
    const rest = a => 1.36 + .36 * Math.cos(a - ZENITH)
    const width = u => {
        const a = from + u * span
        if (s >= 1) return rest(a)
        const edge = smooth(Math.min(u, 1 - u) * span / TIP)
        const belly = .20 + .80 * Math.exp(2.25 * (Math.cos(a - head) - 1))
        return mix(T * edge * belly, rest(a), s)
    }
    const outer = [], inner = []
    for (let i = 0; i <= STEPS; i++) {
        const u = i / STEPS, a = from + u * span, w = width(u) / 2
        outer.push(at(a, R + w))
        inner.push(at(a, R - w))
    }
    const out = `M${outer.join('L')}`, back = inner.reverse().join('L')
    return s >= 1 ? `${out}Z M${back}Z` : `${out}L${back}Z`
}

const track = (() => {
    const span = TAU - GAP, from = APERTURE + GAP / 2
    let d = ''
    for (let i = 0; i <= STEPS; i++) d += `${i ? 'L' : 'M'}${at(from + i / STEPS * span, R)}`
    return d
})()

export const LAP_MS = 5200

export const START_DEG = Math.round((APERTURE + GAP / 2 - ZENITH) * 180 / Math.PI)

export const dialAngle = ms => START_DEG + (ms * 360) / LAP_MS

export const nearestAngle = (from, target) => from + ((((target - from) % 360) + 540) % 360 - 180)

export const openAt = head => contour(head, 0)
export const sealAt = (head, seal) => contour(head, seal)
export const OPEN = openAt(radians(START_DEG))
export const CLOSED = contour(ZENITH, 1)
export const TRACK = track
