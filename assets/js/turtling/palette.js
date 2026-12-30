export const FALLBACK_DARK_RGB = Object.freeze({
    sun: Object.freeze([245, 165, 82]),
    moon: Object.freeze([252, 232, 212]),
    ack: Object.freeze([254, 230, 133]),
    ink: Object.freeze([243, 237, 223]),
    base: Object.freeze([5, 0, 9]),
})

export const FALLBACK_LIGHT_RGB = Object.freeze({
    sun: Object.freeze([168, 105, 36]),
    moon: Object.freeze([123, 107, 93]),
    ack: Object.freeze([154, 116, 38]),
    ink: Object.freeze([93, 78, 109]),
    base: Object.freeze([255, 253, 242]),
})

export const rgbStr = rgb => `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`
export const rgbaStr = (rgb, a) => `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a <= 0 ? 0 : a})`

const FALLBACK_DARK = Object.freeze({
    light: false,
    sun: rgbStr(FALLBACK_DARK_RGB.sun),
    moon: rgbStr(FALLBACK_DARK_RGB.moon),
    ack: rgbStr(FALLBACK_DARK_RGB.ack),
    ink: rgbStr(FALLBACK_DARK_RGB.ink),
    sunRgb: FALLBACK_DARK_RGB.sun,
    moonRgb: FALLBACK_DARK_RGB.moon,
    ackRgb: FALLBACK_DARK_RGB.ack,
    inkRgb: FALLBACK_DARK_RGB.ink,
    base: rgbStr(FALLBACK_DARK_RGB.base),
    baseRgb: FALLBACK_DARK_RGB.base,
})

let colorProbeCtx = null
let cachedRoot = null
let cachedKey = null
let cachedPalette = null

export function parseHexRgb(str) {
    if (typeof str !== 'string' || str.charCodeAt(0) !== 35) return null
    if (str.length === 7) {
        const n = parseInt(str.slice(1), 16)
        if (!Number.isNaN(n)) return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
    } else if (str.length === 4) {
        const r = parseInt(str[1], 16), g = parseInt(str[2], 16), b = parseInt(str[3], 16)
        if (!Number.isNaN(r + g + b)) return [r * 17, g * 17, b * 17]
    }
    return null
}

const colorCache = new Map()

function parseCssRgb(css) {
    const match = /^rgba?\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*([0-9.]+)/i.exec(css)
    if (!match) return null
    const rgb = [Math.round(+match[1]), Math.round(+match[2]), Math.round(+match[3])]
    return rgb.every((n) => Number.isFinite(n) && n >= 0 && n <= 255) ? rgb : null
}

function remember(css, rgb) {
    if (colorCache.size > 64) colorCache.clear()
    const frozen = Object.freeze(rgb)
    colorCache.set(css, frozen)
    return frozen
}

export function resolveColorRgb(css, fallbackRgb) {
    if (!css) return fallbackRgb
    const cached = colorCache.get(css)
    if (cached) return cached
    const hex = parseHexRgb(css)
    if (hex) return remember(css, hex)
    const rgb = parseCssRgb(css)
    if (rgb) return remember(css, rgb)
    const doc = globalThis.document
    if (!doc?.createElement) return fallbackRgb
    try {
        if (!colorProbeCtx) {
            const c = doc.createElement('canvas')
            c.width = 1
            c.height = 1
            colorProbeCtx = c.getContext?.('2d', { willReadFrequently: true }) ?? null
        }
        if (!colorProbeCtx) return fallbackRgb
        colorProbeCtx.clearRect(0, 0, 1, 1)
        colorProbeCtx.fillStyle = css
        colorProbeCtx.fillRect(0, 0, 1, 1)
        const d = colorProbeCtx.getImageData(0, 0, 1, 1).data
        return d[3] > 0 ? remember(css, [d[0], d[1], d[2]]) : fallbackRgb
    } catch {
        return fallbackRgb
    }
}

export function readCuePalette(root = globalThis.document?.documentElement ?? null) {
    if (!root || typeof globalThis.getComputedStyle !== 'function') return FALLBACK_DARK
    const theme = root.getAttribute?.('data-theme') || 'dark'
    const styles = globalThis.getComputedStyle(root)
    const rawSun = styles.getPropertyValue('--helios-sun')?.trim() ?? ''
    const rawMoon = styles.getPropertyValue('--helios-moon')?.trim() ?? ''
    const rawAck = styles.getPropertyValue('--ack-ink')?.trim() ?? ''
    const rawInk = styles.getPropertyValue('--helios-ink')?.trim() ?? ''
    const rawBase = styles.getPropertyValue('--color-base-100')?.trim() ?? ''
    const key = `${theme}|${rawSun}|${rawMoon}|${rawAck}|${rawInk}|${rawBase}`
    if (cachedPalette && cachedRoot === root && cachedKey === key) return cachedPalette
    const light = theme === 'light'
    const fallbackRgb = light ? FALLBACK_LIGHT_RGB : FALLBACK_DARK_RGB
    const readRgb = (raw, key) => resolveColorRgb(raw, fallbackRgb[key])
    const sunRgb = readRgb(rawSun, 'sun')
    const moonRgb = readRgb(rawMoon, 'moon')
    const ackRgb = readRgb(rawAck, 'ack')
    const inkRgb = readRgb(rawInk, 'ink')
    const baseRgb = readRgb(rawBase, 'base')
    cachedRoot = root
    cachedKey = key
    cachedPalette = Object.freeze({
        light,
        sun: rgbStr(sunRgb),
        moon: rgbStr(moonRgb),
        ack: rgbStr(ackRgb),
        ink: rgbStr(inkRgb),
        sunRgb,
        moonRgb,
        ackRgb,
        inkRgb,
        base: rgbStr(baseRgb),
        baseRgb,
    })
    return cachedPalette
}
