const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v)
const clampByte = (v) => Math.round(clamp(Number(v) || 0, 0, 255))
const clampUnit = (v) => clamp(Number.isFinite(Number(v)) ? Number(v) : 0, 0, 1)
const wrapHue = (h) => ((Number(h) % 360) + 360) % 360
const roundDec = (v, places = 2) => {
    const f = 10 ** places
    return Math.round(v * f) / f
}

const toHexByte = (n) => clampByte(n).toString(16).padStart(2, '0')
const rgbToHex = (r, g, b) => `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`

export const rgbToCss = (r, g, b, a = 1) => {
    const rb = clampByte(r)
    const gb = clampByte(g)
    const bb = clampByte(b)
    const alpha = roundDec(clampUnit(a), 3)
    if (alpha >= 0.999) return rgbToHex(rb, gb, bb)
    return `rgba(${rb}, ${gb}, ${bb}, ${alpha})`
}

const srgbToLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const linearToSrgb = (c) => {
    const v = clamp(c, 0, 1)
    return v <= 0.0031308 ? 12.92 * v : 1.055 * (v ** (1 / 2.4)) - 0.055
}

export function srgbToOklab(r, g, b) {
    const lr = srgbToLinear(clampUnit(r))
    const lg = srgbToLinear(clampUnit(g))
    const lb = srgbToLinear(clampUnit(b))
    const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb)
    const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb)
    const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb)
    return [
        0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
        1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
        0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
    ]
}

const oklabToLinearRgb = (L, a, b) => {
    const l_ = L + 0.3963377774 * a + 0.2158037573 * b
    const m_ = L - 0.1055613458 * a - 0.0638541728 * b
    const s_ = L - 0.0894841775 * a - 1.2914855480 * b
    const l = l_ * l_ * l_
    const m = m_ * m_ * m_
    const s = s_ * s_ * s_
    return [
        4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
        -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
        -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
    ]
}

const inGamut = ([r, g, b]) => r >= -1e-4 && r <= 1.0001 && g >= -1e-4 && g <= 1.0001 && b >= -1e-4 && b <= 1.0001

export function oklabToSrgb(L, a, b) {
    const lc = clampUnit(L)
    if (lc <= 0) return [0, 0, 0]
    if (lc >= 1) return [1, 1, 1]
    let rgb = oklabToLinearRgb(lc, a, b)
    if (!inGamut(rgb)) {
        let lo = 0
        let hi = 1
        for (let i = 0; i < 14; i++) {
            const mid = (lo + hi) * 0.5
            if (inGamut(oklabToLinearRgb(lc, a * mid, b * mid))) lo = mid
            else hi = mid
        }
        rgb = oklabToLinearRgb(lc, a * lo, b * lo)
    }
    return [linearToSrgb(rgb[0]), linearToSrgb(rgb[1]), linearToSrgb(rgb[2])]
}

export function srgbToOklch(r, g, b) {
    const [L, a, b_] = srgbToOklab(r, g, b)
    const C = Math.hypot(a, b_)
    const H = C < 1e-5 ? 0 : wrapHue(Math.atan2(b_, a) * (180 / Math.PI))
    return [L, C, H]
}

export function oklchToSrgb(L, C, H) {
    const c = Math.max(0, Number(C) || 0)
    const rad = wrapHue(H) * (Math.PI / 180)
    return oklabToSrgb(clampUnit(L), c * Math.cos(rad), c * Math.sin(rad))
}

export function hslToSrgb(h, s, l) {
    const hue = wrapHue(h) / 360
    const sat = clampUnit(s / 100)
    const lig = clampUnit(l / 100)
    if (sat === 0) return [lig, lig, lig]
    const q = lig < 0.5 ? lig * (1 + sat) : lig + sat - lig * sat
    const p = 2 * lig - q
    const channel = (t) => {
        const u = t < 0 ? t + 1 : t > 1 ? t - 1 : t
        if (u < 1 / 6) return p + (q - p) * 6 * u
        if (u < 1 / 2) return q
        if (u < 2 / 3) return p + (q - p) * (2 / 3 - u) * 6
        return p
    }
    return [channel(hue + 1 / 3), channel(hue), channel(hue - 1 / 3)]
}

export function srgbToHsl(r, g, b) {
    const rn = clampUnit(r)
    const gn = clampUnit(g)
    const bn = clampUnit(b)
    const max = Math.max(rn, gn, bn)
    const min = Math.min(rn, gn, bn)
    const l = (max + min) * 0.5
    if (max === min) return [0, 0, l * 100]
    const d = max - min
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    let h = 0
    if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0)
    else if (max === gn) h = (bn - rn) / d + 2
    else h = (rn - gn) / d + 4
    return [h * 60, s * 100, l * 100]
}

export const INK_FAMILIES = Object.freeze([
    Object.freeze({
        id: 'classic',
        label: 'Classic',
        inks: Object.freeze([
            Object.freeze({ name: 'red', hex: '#ff0000' }),
            Object.freeze({ name: 'yellow', hex: '#ffff00' }),
            Object.freeze({ name: 'green', hex: '#00a651' }),
            Object.freeze({ name: 'blue', hex: '#0000ff' }),
            Object.freeze({ name: 'purple', hex: '#800080' }),
        ]),
    }),
    Object.freeze({
        id: 'box',
        label: 'Box',
        inks: Object.freeze([
            Object.freeze({ name: 'pink', hex: '#ffc0cb' }),
            Object.freeze({ name: 'orange', hex: '#ffa500' }),
            Object.freeze({ name: 'brown', hex: '#a0522d' }),
            Object.freeze({ name: 'white', hex: '#ffffff' }),
            Object.freeze({ name: 'black', hex: '#000000' }),
        ]),
    }),
    Object.freeze({
        id: 'light',
        label: 'Light',
        inks: Object.freeze([
            Object.freeze({ name: 'rosybrown', hex: '#bc8f8f' }),
            Object.freeze({ name: 'wheat', hex: '#f5deb3' }),
            Object.freeze({ name: 'lightgreen', hex: '#90ee90' }),
            Object.freeze({ name: 'cyan', hex: '#00ffff' }),
            Object.freeze({ name: 'lilac', hex: '#c8a2c8' }),
        ]),
    }),
    Object.freeze({
        id: 'true',
        label: 'True',
        inks: Object.freeze([
            Object.freeze({ name: 'coral', hex: '#ff7f50' }),
            Object.freeze({ name: 'gold', hex: '#b8860b', material: 'metal' }),
            Object.freeze({ name: 'limegreen', hex: '#32cd32' }),
            Object.freeze({ name: 'dodgerblue', hex: '#1e90ff' }),
            Object.freeze({ name: 'mediumorchid', hex: '#ba55d3' }),
        ]),
    }),
    Object.freeze({
        id: 'deep',
        label: 'Deep',
        inks: Object.freeze([
            Object.freeze({ name: 'maroon', hex: '#800000' }),
            Object.freeze({ name: 'darkolivegreen', hex: '#556b2f' }),
            Object.freeze({ name: 'darkgreen', hex: '#006400' }),
            Object.freeze({ name: 'navy', hex: '#000080' }),
            Object.freeze({ name: 'indigo', hex: '#4b0082' }),
        ]),
    }),
])

export const MAGIC_INKS = Object.freeze([
    Object.freeze({ name: 'random', hex: null, special: 'random' }),
    Object.freeze({ name: 'invisible', hex: '#00000000', special: 'invisible' }),
])

export const PAINT_BOX = Object.freeze(
    INK_FAMILIES.flatMap((family) => family.inks.map((ink) => Object.freeze({ ...ink, family: family.id })))
)

export const METAL_INKS = Object.freeze(
    PAINT_BOX.filter((ink) => ink.material === 'metal').map((ink) => ink.name)
)

export const isMetalInk = (name) =>
    typeof name === 'string' && METAL_INKS.includes(name.toLowerCase())

export const ALL_TRAY_INKS = Object.freeze([...PAINT_BOX, ...MAGIC_INKS])

const STANDARD_CSS_COLORS = {
    aliceblue: '#f0f8ff', antiquewhite: '#faebd7', aqua: '#00ffff', aquamarine: '#7fffd4',
    azure: '#f0ffff', beige: '#f5f5dc', bisque: '#ffe4c4', black: '#000000',
    blanchedalmond: '#ffebcd', blue: '#0000ff', blueviolet: '#8a2be2', brown: '#a52a2a',
    burlywood: '#deb887', cadetblue: '#5f9ea0', chartreuse: '#7fff00', chocolate: '#d2691e',
    coral: '#ff7f50', cornflowerblue: '#6495ed', cornsilk: '#fff8dc', crimson: '#dc143c',
    cyan: '#00ffff', darkblue: '#00008b', darkcyan: '#008b8b', darkgoldenrod: '#b8860b',
    darkgray: '#a9a9a9', darkgreen: '#006400', darkgrey: '#a9a9a9', darkkhaki: '#bdb76b',
    darkmagenta: '#8b008b', darkolivegreen: '#556b2f', darkorange: '#ff8c00', darkorchid: '#9932cc',
    darkred: '#8b0000', darksalmon: '#e9967a', darkseagreen: '#8fbc8f', darkslateblue: '#483d8b',
    darkslategray: '#2f4f4f', darkslategrey: '#2f4f4f', darkturquoise: '#00ced1', darkviolet: '#9400d3',
    deeppink: '#ff1493', deepskyblue: '#00bfff', dimgray: '#696969', dimgrey: '#696969',
    dodgerblue: '#1e90ff', firebrick: '#b22222', floralwhite: '#fffaf0', forestgreen: '#228b22',
    fuchsia: '#ff00ff', gainsboro: '#dcdcdc', ghostwhite: '#f8f8ff', gold: '#ffd700',
    goldenrod: '#daa520', gray: '#808080', green: '#008000', greenyellow: '#adff2f',
    grey: '#808080', honeydew: '#f0fff0', hotpink: '#ff69b4', indianred: '#cd5c5c',
    indigo: '#4b0082', ivory: '#fffff0', khaki: '#f0e68c', lavender: '#e6e6fa',
    lavenderblush: '#fff0f5', lawngreen: '#7cfc00', lemonchiffon: '#fffacd', lightblue: '#add8e6',
    lightcoral: '#f08080', lightcyan: '#e0ffff', lightgoldenrodyellow: '#fafad2', lightgray: '#d3d3d3',
    lightgreen: '#90ee90', lightgrey: '#d3d3d3', lightpink: '#ffb6c1', lightsalmon: '#ffa07a',
    lightseagreen: '#20b2aa', lightskyblue: '#87cefa', lightslategray: '#778899', lightslategrey: '#778899',
    lightsteelblue: '#b0c4de', lightyellow: '#ffffe0', lime: '#00ff00', limegreen: '#32cd32',
    linen: '#faf0e6', magenta: '#ff00ff', maroon: '#800000', mediumaquamarine: '#66cdaa',
    mediumblue: '#0000cd', mediumorchid: '#ba55d3', mediumpurple: '#9370db', mediumseagreen: '#3cb371',
    mediumslateblue: '#7b68ee', mediumspringgreen: '#00fa9a', mediumturquoise: '#48d1cc', mediumvioletred: '#c71585',
    midnightblue: '#191970', mintcream: '#f5fffa', mistyrose: '#ffe4e1', moccasin: '#ffe4b5',
    navajowhite: '#ffdead', navy: '#000080', oldlace: '#fdf5e6', olive: '#808000',
    olivedrab: '#6b8e23', orange: '#ffa500', orangered: '#ff4500', orchid: '#da70d6',
    palegoldenrod: '#eee8aa', palegreen: '#98fb98', paleturquoise: '#afeeee', palevioletred: '#db7093',
    papayawhip: '#ffefd5', peachpuff: '#ffdab9', peru: '#cd853f', pink: '#ffc0cb',
    plum: '#dda0dd', powderblue: '#b0e0e6', purple: '#800080', rebeccapurple: '#663399',
    red: '#ff0000', rosybrown: '#bc8f8f', royalblue: '#4169e1', saddlebrown: '#8b4513',
    salmon: '#fa8072', sandybrown: '#f4a460', seagreen: '#2e8b57', seashell: '#fff5ee',
    sienna: '#a0522d', silver: '#c0c0c0', skyblue: '#87ceeb', slateblue: '#6a5acd',
    slategray: '#708090', slategrey: '#708090', snow: '#fffafa', springgreen: '#00ff7f',
    steelblue: '#4682b4', tan: '#d2b48c', teal: '#008080', thistle: '#d8bfd8',
    tomato: '#ff6347', turquoise: '#40e0d0', violet: '#ee82ee', wheat: '#f5deb3',
    white: '#ffffff', whitesmoke: '#f5f5f5', yellow: '#ffff00', yellowgreen: '#9acd32',
}

const DOJO_EXTRAS = {
    mint: '#6ee7b7',
    ocean: '#0284c7',
    peach: '#fdba74',
    sunflower: '#facc15',
    charcoal: '#27272a',
}

const curatedMap = {}
for (const ink of PAINT_BOX) curatedMap[ink.name] = ink.hex
export const CURATED_INK_HEX = Object.freeze(curatedMap)

const mergedMap = { ...STANDARD_CSS_COLORS, ...DOJO_EXTRAS, ...curatedMap }
export const NAMED_INK_HEX = Object.freeze(mergedMap)

export const isCuratedInk = (name) =>
    typeof name === 'string' && Object.hasOwn(CURATED_INK_HEX, name.toLowerCase())

export const isNamedInk = (name) => {
    if (typeof name !== 'string') return false
    const low = name.toLowerCase()
    return low === 'invisible' || Object.hasOwn(NAMED_INK_HEX, low)
}

const parseHex = (raw) => {
    const clean = raw.startsWith('#') ? raw.slice(1) : raw
    if (!/^[0-9a-f]+$/i.test(clean)) return null
    if (clean.length === 3 || clean.length === 4) {
        const r = parseInt(clean[0] + clean[0], 16)
        const g = parseInt(clean[1] + clean[1], 16)
        const b = parseInt(clean[2] + clean[2], 16)
        const a = clean.length === 4 ? parseInt(clean[3] + clean[3], 16) / 255 : 1
        return makeRecord(r, g, b, a)
    }
    if (clean.length === 6 || clean.length === 8) {
        const r = parseInt(clean.slice(0, 2), 16)
        const g = parseInt(clean.slice(2, 4), 16)
        const b = parseInt(clean.slice(4, 6), 16)
        const a = clean.length === 8 ? parseInt(clean.slice(6, 8), 16) / 255 : 1
        return makeRecord(r, g, b, a)
    }
    return null
}

const makeRecord = (r, g, b, a = 1, special = null) => {
    const rb = clampByte(r)
    const gb = clampByte(g)
    const bb = clampByte(b)
    const alpha = roundDec(clampUnit(a), 3)
    const hex = rgbToHex(rb, gb, bb)
    const css = alpha >= 0.999 ? hex : `rgba(${rb}, ${gb}, ${bb}, ${alpha})`
    return { r: rb, g: gb, b: bb, a: alpha, hex, css, special }
}

const parseNumberToken = (tok) => {
    const t = tok.trim()
    if (!t) return NaN
    if (t.endsWith('%')) return parseFloat(t.slice(0, -1))
    if (t.endsWith('deg')) return parseFloat(t.slice(0, -3))
    if (t.endsWith('turn')) return parseFloat(t.slice(0, -4)) * 360
    if (t.endsWith('rad')) return parseFloat(t.slice(0, -3)) * (180 / Math.PI)
    return parseFloat(t)
}

const splitFuncArgs = (inner) => {
    const slash = inner.indexOf('/')
    if (slash !== -1) {
        const left = inner.slice(0, slash).trim().split(/[\s,]+/).filter(Boolean)
        const right = inner.slice(slash + 1).trim()
        return right ? [...left, right] : left
    }
    return inner.trim().split(/[\s,]+/).filter(Boolean)
}

const parseAlphaToken = (tok) => {
    if (tok == null) return 1
    const t = String(tok).trim()
    if (t.endsWith('%')) return clampUnit(parseFloat(t.slice(0, -1)) / 100)
    return clampUnit(parseFloat(t))
}

const FUNC_RE = /^([a-z]+)\(([^)]+)\)$/i

export function parseColor(value) {
    if (value == null) return null
    if (typeof value === 'number') {
        if (!Number.isFinite(value)) return null
        const h = ~~(360 * value)
        const [r, g, b] = hslToSrgb(h, 70, 72)
        return makeRecord(r * 255, g * 255, b * 255, 1)
    }
    if (Array.isArray(value)) {
        if (value.length !== 3 && value.length !== 4) return null
        if (!value.every((n) => typeof n === 'number' && Number.isFinite(n))) return null
        const a = value.length === 4 ? clampUnit(value[3]) : 1
        return makeRecord(value[0], value[1], value[2], a)
    }
    if (typeof value !== 'string') return null
    const trimmed = value.trim()
    if (!trimmed) return null
    const low = trimmed.toLowerCase()
    if (low === 'invisible' || low === 'transparent') {
        return makeRecord(0, 0, 0, 0, 'invisible')
    }
    if (low === 'random') {
        return makeRecord(249, 112, 102, 1, 'random')
    }
    if (Object.hasOwn(NAMED_INK_HEX, low)) {
        return parseHex(NAMED_INK_HEX[low])
    }
    if (trimmed.startsWith('#') || /^[0-9a-f]{3}([0-9a-f]{3})?([0-9a-f]{2})?$/i.test(trimmed)) {
        const parsed = parseHex(trimmed)
        if (parsed) return parsed
    }
    const fn = FUNC_RE.exec(trimmed)
    if (!fn) return null
    const name = fn[1].toLowerCase()
    const parts = splitFuncArgs(fn[2])
    if ((name === 'rgb' || name === 'rgba') && (parts.length === 3 || parts.length === 4)) {
        const r = parseNumberToken(parts[0])
        const g = parseNumberToken(parts[1])
        const b = parseNumberToken(parts[2])
        const a = parts.length === 4 ? parseAlphaToken(parts[3]) : 1
        if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return null
        return makeRecord(r, g, b, a)
    }
    if ((name === 'hsl' || name === 'hsla') && (parts.length === 3 || parts.length === 4)) {
        const h = parseNumberToken(parts[0])
        const s = parseNumberToken(parts[1])
        const l = parseNumberToken(parts[2])
        const a = parts.length === 4 ? parseAlphaToken(parts[3]) : 1
        if (!Number.isFinite(h) || !Number.isFinite(s) || !Number.isFinite(l)) return null
        const [r, g, b] = hslToSrgb(h, s, l)
        return makeRecord(r * 255, g * 255, b * 255, a)
    }
    if ((name === 'oklch' || name === 'oklcha') && (parts.length === 3 || parts.length === 4)) {
        const rawL = parts[0].trim()
        const L = rawL.endsWith('%') ? parseFloat(rawL) / 100 : parseFloat(rawL)
        const C = parseNumberToken(parts[1])
        const H = parseNumberToken(parts[2])
        const a = parts.length === 4 ? parseAlphaToken(parts[3]) : 1
        if (!Number.isFinite(L) || !Number.isFinite(C) || !Number.isFinite(H)) return null
        const [r, g, b] = oklchToSrgb(L, C, H)
        return makeRecord(r * 255, g * 255, b * 255, a)
    }
    return null
}

export function colorAlpha(value) {
    if (value == null) return 1
    if (typeof value === 'string') {
        const low = value.trim().toLowerCase()
        if (low === 'invisible' || low === 'transparent' || low === '#00000000') return 0
        if (!low.includes('(') && !low.startsWith('#')) return 1
        if (low.startsWith('#') && (low.length === 4 || low.length === 7)) return 1
    }
    const parsed = parseColor(value)
    return parsed ? parsed.a : 1
}

export function colorToThreeHex(value) {
    const parsed = parseColor(value)
    return parsed ? parsed.hex : null
}

export function formatRgb(r, g, b) {
    return rgbToCss(r, g, b, 1)
}

export function formatRgba(r, g, b, a) {
    return rgbToCss(r, g, b, a)
}

export function formatHsl(h, s, l) {
    const [r, g, b] = hslToSrgb(h, s, l)
    return rgbToCss(r * 255, g * 255, b * 255, 1)
}

export function formatHsla(h, s, l, a) {
    const [r, g, b] = hslToSrgb(h, s, l)
    return rgbToCss(r * 255, g * 255, b * 255, a)
}

export function formatOklch(L, C, H) {
    const [r, g, b] = oklchToSrgb(L, C, H)
    return rgbToCss(r * 255, g * 255, b * 255, 1)
}

export function formatOklcha(L, C, H, a) {
    const [r, g, b] = oklchToSrgb(L, C, H)
    return rgbToCss(r * 255, g * 255, b * 255, a)
}

export function mixOklab(colorA, colorB, t = 0.5) {
    const pa = parseColor(colorA)
    const pb = parseColor(colorB)
    if (!pa || !pb) return null
    const k = clampUnit(t)
    const [la, aa, ba] = srgbToOklab(pa.r / 255, pa.g / 255, pa.b / 255)
    const [lb, ab, bb] = srgbToOklab(pb.r / 255, pb.g / 255, pb.b / 255)
    const ca = Math.hypot(aa, ba)
    const cb = Math.hypot(ab, bb)
    let r, g, b
    if (ca >= 0.02 && cb >= 0.02) {
        const ha = wrapHue(Math.atan2(ba, aa) * (180 / Math.PI))
        const hb = wrapHue(Math.atan2(bb, ab) * (180 / Math.PI))
        const dh = ((hb - ha + 540) % 360) - 180
        const L = la + (lb - la) * k
        const C = ca + (cb - ca) * k
        const H = wrapHue(ha + dh * k)
        ;[r, g, b] = oklchToSrgb(L, C, H)
    } else {
        ;[r, g, b] = oklabToSrgb(
            la + (lb - la) * k,
            aa + (ab - aa) * k,
            ba + (bb - ba) * k,
        )
    }
    const alpha = pa.a + (pb.a - pa.a) * k
    return rgbToCss(r * 255, g * 255, b * 255, alpha)
}

const PAINT_BOX_LAB = PAINT_BOX.map((ink) => {
    const p = parseHex(ink.hex)
    return {
        name: ink.name,
        hex: ink.hex,
        lab: srgbToOklab(p.r / 255, p.g / 255, p.b / 255),
    }
})

export function nearestInkName(rgba) {
    const p = typeof rgba === 'object' && rgba && 'r' in rgba ? rgba : parseColor(rgba)
    if (!p) return { name: PAINT_BOX[0].name, hex: PAINT_BOX[0].hex, distance: Infinity }
    if (p.special === 'random') return { name: 'random', hex: null, distance: 0 }
    if (p.special === 'invisible' || p.a <= 0.001) return { name: 'invisible', hex: '#00000000', distance: 0 }
    const [L, a, b] = srgbToOklab(p.r / 255, p.g / 255, p.b / 255)
    let best = PAINT_BOX_LAB[0]
    let bestD = Infinity
    for (const entry of PAINT_BOX_LAB) {
        const dL = L - entry.lab[0]
        const da = a - entry.lab[1]
        const db = b - entry.lab[2]
        const d = Math.hypot(dL, da, db)
        if (d < bestD) {
            bestD = d
            best = entry
        }
    }
    return { name: best.name, hex: best.hex, distance: bestD }
}

export const COLOR_VOICES = Object.freeze(['name', 'hue', 'rgb', 'oklch', 'vec'])

export function formatColorVoice(rgba, voice = 'name') {
    const p = typeof rgba === 'object' && rgba && 'r' in rgba ? rgba : parseColor(rgba)
    if (!p) return 'coral'
    if (p.special === 'random') return 'random'
    if (p.special === 'invisible' || p.a <= 0.001) return 'invisible'
    const r = clampByte(p.r)
    const g = clampByte(p.g)
    const b = clampByte(p.b)
    const a = roundDec(clampUnit(p.a), 2)
    const opaque = a >= 0.995
    if (voice === 'name') {
        const near = nearestInkName(p)
        if (opaque && near.distance < 0.035) return near.name
        return opaque ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${a})`
    }
    if (voice === 'hue') {
        const [h] = srgbToHsl(r / 255, g / 255, b / 255)
        return String(roundDec(wrapHue(h) / 360, 2))
    }
    if (voice === 'rgb') {
        return opaque ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${a})`
    }
    if (voice === 'rgba') {
        return `rgba(${r}, ${g}, ${b}, ${a})`
    }
    if (voice === 'oklch') {
        const [L, C, H] = srgbToOklch(r / 255, g / 255, b / 255)
        const lStr = roundDec(L, 2)
        const cStr = roundDec(C, 2)
        const hStr = Math.round(wrapHue(H)) % 360
        return opaque ? `oklch(${lStr}, ${cStr}, ${hStr})` : `oklcha(${lStr}, ${cStr}, ${hStr}, ${a})`
    }
    if (voice === 'vec') {
        return opaque ? `[${r}, ${g}, ${b}]` : `[${r}, ${g}, ${b}, ${a}]`
    }
    if (voice === 'hex') {
        return `'${rgbToHex(r, g, b)}'`
    }
    return rgbToCss(r, g, b, a)
}
