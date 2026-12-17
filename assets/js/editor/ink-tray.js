import {
    PAINT_BOX,
    MAGIC_INKS,
    ALL_TRAY_INKS,
    COLOR_VOICES,
    parseColor,
    mixOklab,
    srgbToOklch,
    oklchToSrgb,
    nearestInkName,
    formatColorVoice,
    isNamedInk,
} from '../turtling/color_ink.js'
import { classify, ROLE, splitLines } from '../turtling/parse.js'

const COLOR_CMD_RE = /^([ \t]*)(?:color|colour|beColour)([ \t]+)(.*)$/
const COLOR_CALL_RE = /\b(rgba?|hsla?|oklcha?|mix)\s*\(([^()]*)\)/g
const QUOTED_HEX_RE = /(['"])(#[0-9a-f]{3}(?:[0-9a-f]{3})?(?:[0-9a-f]{2})?)\1/gi
const PREFIX_WORD_RE = /^['"]?[#a-zA-Z0-9_-]*['"]?$/
const MIX_CALL_RE = /^mix\s*\(\s*([^,()]+?)\s*,\s*([^,()]+?)(?:\s*,\s*([^,()]+?))?\s*\)$/i
const ALPHA_DETENTS = [0, 0.25, 0.5, 0.75, 1]
const STIR_DETENTS = [0.25, 0.5, 0.75]
const GRID_COLS = 5

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v)
const round2 = (v) => Math.round(v * 100) / 100
const snapDetent = (v, detents, tol) => {
    for (const d of detents) {
        if (Math.abs(v - d) <= tol) return d
    }
    return v
}

const stripLineComment = (raw) => {
    let quote = null
    for (let i = 0; i < raw.length; i++) {
        const ch = raw[i]
        if (quote) {
            if (ch === '\\') { i++; continue }
            if (ch === quote) quote = null
            continue
        }
        if (ch === '"' || ch === "'") { quote = ch; continue }
        if (ch === '#') return raw.slice(0, i)
    }
    return raw
}

const unquote = (s) => {
    const t = String(s ?? '').trim()
    if ((t.startsWith("'") && t.endsWith("'")) || (t.startsWith('"') && t.endsWith('"'))) {
        return t.slice(1, -1)
    }
    return t
}

const parseVectorLiteral = (text) => {
    const m = /^\[\s*([^\]]+)\s*\]$/.exec(text.trim())
    if (!m) return null
    const parts = m[1].split(',').map((p) => Number(p.trim()))
    if ((parts.length !== 3 && parts.length !== 4) || parts.some((n) => !Number.isFinite(n))) return null
    return parseColor(parts)
}

export function parseMixCall(text) {
    const m = MIX_CALL_RE.exec(String(text ?? '').trim())
    if (!m) return null
    const aRaw = m[1].trim()
    const bRaw = m[2].trim()
    const tRaw = m[3] != null ? Number(m[3].trim()) : 0.5
    if (!Number.isFinite(tRaw)) return null
    const aParsed = parseColor(unquote(aRaw))
    const bParsed = parseColor(unquote(bRaw))
    if (!aParsed || !bParsed) return null
    const mixedCss = mixOklab(aParsed.css, bParsed.css, tRaw)
    const parsed = parseColor(mixedCss)
    return {
        aLabel: aRaw,
        bLabel: bRaw,
        aHex: aParsed.hex,
        bHex: bParsed.hex,
        t: clamp(round2(tRaw), 0, 1),
        parsed,
    }
}

export function parseStaticColorExpr(text) {
    const t = String(text ?? '').trim()
    if (!t) return null
    const mixed = parseMixCall(t)
    if (mixed) return { parsed: mixed.parsed, mix: mixed, voice: 'mix' }
    if (/^\[\s*[^\]]+\s*\]$/.test(t)) {
        const parsed = parseVectorLiteral(t)
        return parsed ? { parsed, mix: null, voice: 'vec' } : null
    }
    if (/^-?\d+(?:\.\d+)?$/.test(t)) {
        const parsed = parseColor(Number(t))
        return parsed ? { parsed, mix: null, voice: 'hue' } : null
    }
    const inner = unquote(t)
    if (inner !== t) {
        const parsed = parseColor(inner)
        return parsed ? { parsed, mix: null, voice: inner.startsWith('#') ? 'rgb' : 'name' } : null
    }
    if (/^oklcha?\s*\(/i.test(t)) {
        const parsed = parseColor(t)
        return parsed ? { parsed, mix: null, voice: 'oklch' } : null
    }
    if (/^rgba?\s*\(/i.test(t)) {
        const parsed = parseColor(t)
        return parsed ? { parsed, mix: null, voice: 'rgb' } : null
    }
    if (/^hsla?\s*\(/i.test(t)) {
        const parsed = parseColor(t)
        return parsed ? { parsed, mix: null, voice: 'rgb' } : null
    }
    if (/^(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(t)) {
        const parsed = parseColor('#' + t)
        return parsed ? { parsed, mix: null, voice: 'rgb' } : null
    }
    if (t.toLowerCase() === 'random' || t.toLowerCase() === 'invisible' || isNamedInk(t)) {
        const parsed = parseColor(t)
        return parsed ? { parsed, mix: null, voice: 'name' } : null
    }
    return null
}

const lineInfoAt = (docText, pos) => {
    const lines = splitLines(docText)
    const rows = classify(lines)
    let offset = 0
    for (let i = 0; i < lines.length; i++) {
        const len = lines[i].length
        const end = offset + len
        if (pos <= end || i === lines.length - 1) {
            return {
                lineNumber: i + 1,
                lineText: lines[i],
                lineStart: offset,
                col: pos - offset,
                role: rows[i]?.role ?? ROLE.code,
            }
        }
        offset = end + 1
    }
    return { lineNumber: 1, lineText: '', lineStart: 0, col: 0, role: ROLE.code }
}

const findInlineColorAt = (codeLine, lineStart, col) => {
    COLOR_CALL_RE.lastIndex = 0
    let m
    while ((m = COLOR_CALL_RE.exec(codeLine)) !== null) {
        const start = m.index
        const end = start + m[0].length
        if (col >= start && col <= end) {
            const text = m[0]
            const stat = parseStaticColorExpr(text)
            return {
                from: lineStart + start,
                to: lineStart + end,
                anchor: lineStart + start,
                initialText: text,
                parsed: stat?.parsed ?? null,
                mix: stat?.mix ?? null,
                voice: stat?.voice ?? 'rgb',
                prefix: '',
                isHole: false,
                modeHint: stat?.mix ? 'tray' : 'mix',
            }
        }
    }
    QUOTED_HEX_RE.lastIndex = 0
    while ((m = QUOTED_HEX_RE.exec(codeLine)) !== null) {
        const start = m.index
        const end = start + m[0].length
        if (col >= start && col <= end) {
            const text = m[0]
            const stat = parseStaticColorExpr(text)
            return {
                from: lineStart + start,
                to: lineStart + end,
                anchor: lineStart + start,
                initialText: text,
                parsed: stat?.parsed ?? null,
                mix: null,
                voice: 'rgb',
                prefix: '',
                isHole: false,
                modeHint: 'mix',
            }
        }
    }
    return null
}

export function matchColorSite(docText, pos, { explicit = false } = {}) {
    const info = lineInfoAt(docText, pos)
    if (info.role !== ROLE.code) return null
    const code = stripLineComment(info.lineText)
    if (info.col > code.length) return null

    const cmd = COLOR_CMD_RE.exec(code)
    if (cmd) {
        const argStartCol = cmd[0].length - cmd[3].length
        const rawArg = cmd[3]
        const trimmedArg = rawArg.trimEnd()
        const argFrom = info.lineStart + argStartCol
        const argTo = argFrom + trimmedArg.length

        if (info.col >= argStartCol) {
            if (!explicit) {
                if (trimmedArg.length === 0) {
                    return {
                        from: argFrom,
                        to: argFrom,
                        anchor: argFrom,
                        initialText: '',
                        parsed: null,
                        mix: null,
                        voice: 'name',
                        prefix: '',
                        isHole: true,
                        modeHint: 'tray',
                    }
                }
                if (info.col <= argStartCol + trimmedArg.length && PREFIX_WORD_RE.test(trimmedArg)) {
                    const cleanPrefix = trimmedArg.replace(/^['"]|['"]$/g, '')
                    const stat = parseStaticColorExpr(trimmedArg)
                    if (stat && info.col === argStartCol + trimmedArg.length && isNamedInk(cleanPrefix)) {
                        const moreMatches = ALL_TRAY_INKS.some(
                            (ink) => ink.name !== cleanPrefix.toLowerCase() && ink.name.startsWith(cleanPrefix.toLowerCase())
                        )
                        if (!moreMatches) return null
                    }
                    const matchesAny = cleanPrefix.startsWith('#') || ALL_TRAY_INKS.some(
                        (ink) => ink.name.startsWith(cleanPrefix.toLowerCase())
                    )
                    if (!matchesAny) return null
                    return {
                        from: argFrom,
                        to: argTo,
                        anchor: argFrom,
                        initialText: trimmedArg,
                        parsed: stat?.parsed ?? null,
                        mix: null,
                        voice: 'name',
                        prefix: cleanPrefix,
                        isHole: false,
                        modeHint: 'tray',
                    }
                }
                return null
            }

            const stat = parseStaticColorExpr(trimmedArg)
            return {
                from: argFrom,
                to: argTo,
                anchor: argFrom,
                initialText: trimmedArg,
                parsed: stat?.parsed ?? null,
                mix: stat?.mix ?? null,
                voice: stat?.voice ?? 'name',
                prefix: '',
                isHole: trimmedArg.length === 0,
                modeHint: stat?.voice && stat.voice !== 'name' && stat.voice !== 'mix' ? 'mix' : 'tray',
            }
        }
    }

    if (explicit) {
        return findInlineColorAt(code, info.lineStart, info.col)
    }

    return null
}

export function scanColorTokens(docText) {
    const lines = splitLines(docText)
    const rows = classify(lines)
    const tokens = []
    let offset = 0
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i]
        const role = rows[i]?.role ?? ROLE.code
        if (role === ROLE.code) {
            const code = stripLineComment(line)
            const covered = []
            const cmd = COLOR_CMD_RE.exec(code)
            if (cmd) {
                const argStartCol = cmd[0].length - cmd[3].length
                const trimmed = cmd[3].trimEnd()
                if (trimmed.length > 0) {
                    const from = offset + argStartCol
                    const to = from + trimmed.length
                    const stat = parseStaticColorExpr(trimmed)
                    covered.push([argStartCol, argStartCol + trimmed.length])
                    if (stat?.parsed) {
                        tokens.push({
                            kind: 'literal',
                            from,
                            to,
                            text: trimmed,
                            line: i + 1,
                            parsed: stat.parsed,
                            css: stat.parsed.css,
                            special: stat.parsed.special,
                            mix: stat.mix ?? null,
                            voice: stat.voice,
                        })
                    } else {
                        tokens.push({
                            kind: 'computed',
                            from,
                            to,
                            text: trimmed,
                            line: i + 1,
                            parsed: null,
                            css: null,
                            special: null,
                            mix: null,
                            voice: 'name',
                        })
                    }
                }
            }

            const overlaps = (s, e) => covered.some(([cs, ce]) => s < ce && e > cs)
            COLOR_CALL_RE.lastIndex = 0
            let m
            while ((m = COLOR_CALL_RE.exec(code)) !== null) {
                const s = m.index
                const e = s + m[0].length
                if (overlaps(s, e)) continue
                const stat = parseStaticColorExpr(m[0])
                if (stat?.parsed) {
                    covered.push([s, e])
                    tokens.push({
                        kind: 'literal',
                        from: offset + s,
                        to: offset + e,
                        text: m[0],
                        line: i + 1,
                        parsed: stat.parsed,
                        css: stat.parsed.css,
                        special: stat.parsed.special,
                        mix: stat.mix ?? null,
                        voice: stat.voice,
                    })
                }
            }
            QUOTED_HEX_RE.lastIndex = 0
            while ((m = QUOTED_HEX_RE.exec(code)) !== null) {
                const s = m.index
                const e = s + m[0].length
                if (overlaps(s, e)) continue
                const stat = parseStaticColorExpr(m[0])
                if (stat?.parsed) {
                    covered.push([s, e])
                    tokens.push({
                        kind: 'literal',
                        from: offset + s,
                        to: offset + e,
                        text: m[0],
                        line: i + 1,
                        parsed: stat.parsed,
                        css: stat.parsed.css,
                        special: stat.parsed.special,
                        mix: null,
                        voice: 'rgb',
                    })
                }
            }
        }
        offset += line.length + 1
    }
    return tokens
}

export function extractDocumentColors(docText, max = 6) {
    const tokens = scanColorTokens(docText)
    const seen = new Set()
    const out = []
    for (const tok of tokens) {
        if (tok.kind !== 'literal' || !tok.parsed || tok.special) continue
        const key = `${tok.parsed.hex}@${Math.round(tok.parsed.a * 100)}`
        if (seen.has(key)) continue
        seen.add(key)
        out.push({
            hex: tok.parsed.hex,
            css: tok.parsed.css,
            a: tok.parsed.a,
            label: tok.text,
            parsed: tok.parsed,
        })
        if (out.length >= max) break
    }
    return out
}

const DEFAULT_RGBA = Object.freeze({ r: 255, g: 127, b: 80, a: 1, hex: '#ff7f50', css: '#ff7f50', special: null })

export function createInkTrayModel(site = null) {
    const initialParsed = site?.parsed ?? DEFAULT_RGBA
    const [initL, initC, initH] = srgbToOklch(initialParsed.r / 255, initialParsed.g / 255, initialParsed.b / 255)

    let mode = site?.modeHint === 'mix' ? 'mix' : 'tray'
    let voice = site?.voice && COLOR_VOICES.includes(site.voice) ? site.voice : 'name'
    let rgba = { ...initialParsed }
    let oklch = { L: clamp(initL, 0.05, 0.98), C: clamp(initC, 0, 0.32), H: initH }
    let stir = site?.mix
        ? { aLabel: site.mix.aLabel, aHex: site.mix.aHex, bLabel: site.mix.bLabel, bHex: site.mix.bHex, t: site.mix.t }
        : null
    let stirArmed = false
    let stirAnchor = null
    let harmony = null
    let filter = String(site?.prefix ?? '').toLowerCase()
    let selectedIndex = 0
    let explicitLabel = site?.initialText && !site?.isHole ? site.initialText : null

    const visibleInks = () => {
        if (!filter) return ALL_TRAY_INKS
        const filtered = ALL_TRAY_INKS.filter((ink) => ink.name.startsWith(filter))
        return filtered.length > 0 ? filtered : ALL_TRAY_INKS
    }

    const syncIndexToName = (name) => {
        const list = visibleInks()
        const idx = list.findIndex((ink) => ink.name === name)
        if (idx >= 0) selectedIndex = idx
    }

    if (site?.initialText && isNamedInk(site.initialText)) {
        syncIndexToName(site.initialText.toLowerCase())
    } else if (filter) {
        selectedIndex = 0
    } else {
        const near = nearestInkName(rgba)
        syncIndexToName(near.name)
    }

    const syncOklchFromRgba = () => {
        const [L, C, H] = srgbToOklch(rgba.r / 255, rgba.g / 255, rgba.b / 255)
        oklch = { L: clamp(L, 0, 1), C: clamp(C, 0, 0.37), H }
    }

    const syncRgbaFromOklch = () => {
        const [r, g, b] = oklchToSrgb(oklch.L, oklch.C, oklch.H)
        const parsed = parseColor([Math.round(r * 255), Math.round(g * 255), Math.round(b * 255), rgba.a])
        rgba = parsed ?? DEFAULT_RGBA
    }

    const currentCode = () => {
        if (stir) {
            return `mix(${stir.aLabel}, ${stir.bLabel}, ${round2(stir.t)})`
        }
        if (rgba.special === 'random') return 'random'
        if (rgba.special === 'invisible' || rgba.a <= 0.001) return 'invisible'
        if (explicitLabel && mode === 'tray' && voice === 'name') return explicitLabel
        return formatColorVoice(rgba, voice)
    }

    return {
        captureInk() {
            const seat = { rgba, oklch, voice, explicitLabel, selectedIndex }
            return () => { ({ rgba, oklch, voice, explicitLabel, selectedIndex } = seat) }
        },
        get mode() { return mode },
        get voice() { return voice },
        get rgba() { return rgba },
        get oklch() { return oklch },
        get stir() { return stir },
        get stirArmed() { return stirArmed },
        get stirAnchor() { return stirAnchor },
        get harmony() { return harmony },
        get filter() { return filter },
        get selectedIndex() { return selectedIndex },

        visibleInks,
        currentCode,

        selectedInk() {
            const list = visibleInks()
            return list[clamp(selectedIndex, 0, Math.max(0, list.length - 1))] ?? ALL_TRAY_INKS[0]
        },

        setMode(next) {
            if (next !== 'tray' && next !== 'mix') return
            mode = next
            if (mode === 'mix') {
                stir = null
                stirArmed = false
                stirAnchor = null
                explicitLabel = null
                if (voice === 'name' && rgba.a < 0.995) voice = 'rgb'
            }
        },

        setFilter(next) {
            filter = String(next ?? '').toLowerCase()
            selectedIndex = 0
        },

        selectInk(ink) {
            if (!ink) return currentCode()
            voice = 'name'
            stir = null
            if (ink.special === 'random') {
                rgba = { r: 255, g: 127, b: 80, a: 1, hex: '#ff7f50', css: '#ff7f50', special: 'random' }
                explicitLabel = 'random'
                syncIndexToName('random')
                return 'random'
            }
            if (ink.special === 'invisible') {
                rgba = { r: 0, g: 0, b: 0, a: 0, hex: '#000000', css: 'rgba(0, 0, 0, 0)', special: 'invisible' }
                explicitLabel = 'invisible'
                syncIndexToName('invisible')
                return 'invisible'
            }
            const parsed = parseColor(ink.hex ?? ink.name)
            if (parsed) {
                rgba = parsed
                syncOklchFromRgba()
            }
            explicitLabel = ink.name ?? null
            if (ink.name) syncIndexToName(ink.name)
            return currentCode()
        },

        selectDocumentColor(docColor) {
            if (!docColor?.parsed) return currentCode()
            stir = null
            voice = 'name'
            rgba = { ...docColor.parsed }
            syncOklchFromRgba()
            explicitLabel = docColor.label ?? null
            return currentCode()
        },

        moveGrid(dx, dy) {
            const list = visibleInks()
            if (list.length === 0) return this.selectedInk()
            const paintCount = Math.min(list.length, PAINT_BOX.length)
            if (dx !== 0) {
                selectedIndex = (selectedIndex + dx + list.length) % list.length
            } else if (dy !== 0) {
                const next = selectedIndex + dy * GRID_COLS
                if (next >= 0 && next < list.length) {
                    selectedIndex = next
                } else if (dy > 0) {
                    selectedIndex = selectedIndex < paintCount ? Math.min(list.length - 1, paintCount) : selectedIndex % GRID_COLS
                } else {
                    const lastRowStart = Math.floor((list.length - 1) / GRID_COLS) * GRID_COLS
                    selectedIndex = Math.min(list.length - 1, lastRowStart + (selectedIndex % GRID_COLS))
                }
            }
            const ink = list[selectedIndex]
            this.selectInk(ink)
            return ink
        },

        toggleStirArm() {
            stirArmed = !stirArmed
            if (!stirArmed) stirAnchor = null
            return stirArmed
        },

        pickForStir(ink) {
            if (!ink || ink.special) return null
            if (!stirAnchor) {
                stirAnchor = ink
                return null
            }
            if (stirAnchor.name === ink.name) return null
            const first = stirAnchor
            stirAnchor = null
            stirArmed = false
            return this.startStir(first, ink, 0.5)
        },

        startStir(inkA, inkB, t = 0.5) {
            if (!inkA || !inkB || inkA.special || inkB.special) return null
            const aHex = inkA.hex ?? parseColor(inkA.name)?.hex
            const bHex = inkB.hex ?? parseColor(inkB.name)?.hex
            if (!aHex || !bHex) return null
            const k = clamp(round2(t), 0, 1)
            stir = { aLabel: inkA.name, aHex, bLabel: inkB.name, bHex, t: k }
            stirArmed = false
            stirAnchor = null
            explicitLabel = null
            const mixed = mixOklab(aHex, bHex, k)
            const parsed = parseColor(mixed)
            if (parsed) {
                rgba = parsed
                syncOklchFromRgba()
            }
            return currentCode()
        },

        setStirT(t) {
            if (!stir) return currentCode()
            const snapped = snapDetent(clamp(Number(t) || 0, 0, 1), STIR_DETENTS, 0.025)
            stir = { ...stir, t: round2(snapped) }
            const mixed = mixOklab(stir.aHex, stir.bHex, stir.t)
            const parsed = parseColor(mixed)
            if (parsed) {
                rgba = parsed
                syncOklchFromRgba()
            }
            return currentCode()
        },

        clearStir() {
            stir = null
            stirArmed = false
            stirAnchor = null
        },

        setHue(deg) {
            stir = null
            explicitLabel = null
            const h = ((Number(deg) % 360) + 360) % 360
            oklch = { ...oklch, H: h, C: oklch.C < 0.02 ? 0.16 : oklch.C }
            if (rgba.special) rgba = { ...rgba, special: null, a: rgba.a <= 0.001 ? 1 : rgba.a }
            syncRgbaFromOklch()
            if (voice === 'name') voice = 'oklch'
            return currentCode()
        },

        setLC(L, C) {
            stir = null
            explicitLabel = null
            oklch = { ...oklch, L: clamp(L, 0.02, 0.99), C: clamp(C, 0, 0.33) }
            if (rgba.special) rgba = { ...rgba, special: null, a: rgba.a <= 0.001 ? 1 : rgba.a }
            syncRgbaFromOklch()
            if (voice === 'name') voice = 'oklch'
            return currentCode()
        },

        setAlpha(a) {
            stir = null
            explicitLabel = null
            const snapped = snapDetent(clamp(Number(a) || 0, 0, 1), ALPHA_DETENTS, 0.03)
            const nextA = round2(snapped)
            rgba = { ...parseColor([rgba.r, rgba.g, rgba.b, nextA]), special: nextA === 0 ? 'invisible' : null }
            if (nextA < 0.995 && nextA > 0.001 && (voice === 'name' || voice === 'hue')) voice = 'rgb'
            return currentCode()
        },

        setVoice(nextVoice) {
            if (!COLOR_VOICES.includes(nextVoice)) return currentCode()
            stir = null
            explicitLabel = null
            voice = nextVoice
            return currentCode()
        },

        cycleVoice() {
            const list = rgba.a < 0.995
                ? COLOR_VOICES.filter((v) => v !== 'name' && v !== 'hue')
                : COLOR_VOICES
            const idx = list.indexOf(voice)
            const next = list[(idx + 1) % list.length] ?? 'oklch'
            return this.setVoice(next)
        },

        setHarmony(nextHarmony) {
            harmony = harmony === nextHarmony ? null : nextHarmony
            return harmony
        },

        harmonyAngles() {
            if (!harmony) return []
            const base = oklch.H
            if (harmony === 'complement') return [(base + 180) % 360]
            if (harmony === 'triad') return [(base + 120) % 360, (base + 240) % 360]
            if (harmony === 'analogous') return [(base + 30) % 360, (base + 330) % 360]
            return []
        },

        wadaBand() {
            const L = oklch.L
            const C = oklch.C < 0.02 ? 0.16 : oklch.C
            const base = oklch.H
            const offsets = [0, 180, 120, 240]
            return offsets.map((offset) => {
                const angle = ((base + offset) % 360 + 360) % 360
                if (offset === 0) {
                    return { offset, angle, hex: rgba.hex, css: rgba.css, isLive: true }
                }
                const [r, g, b] = oklchToSrgb(L, C, angle)
                const parsed = parseColor([Math.round(r * 255), Math.round(g * 255), Math.round(b * 255), rgba.special ? 1 : rgba.a])
                return {
                    offset,
                    angle,
                    hex: parsed?.hex ?? rgba.hex,
                    css: parsed?.css ?? rgba.css,
                    isLive: false,
                }
            })
        },

        chordGeometry() {
            if (!stir) return null
            const pA = parseColor(stir.aHex)
            const pB = parseColor(stir.bHex)
            if (!pA || !pB) return null
            const [, cA, hA] = srgbToOklch(pA.r / 255, pA.g / 255, pA.b / 255)
            const [, cB, hB] = srgbToOklch(pB.r / 255, pB.g / 255, pB.b / 255)
            const aAngle = cA < 0.03 ? (cB < 0.03 ? 210 : (hB + 180) % 360) : hA
            const bAngle = cB < 0.03 ? (aAngle + 180) % 360 : hB
            const cx = 84
            const cy = 84
            const R = 64
            const pt = (deg) => {
                const rad = (deg * Math.PI) / 180
                return [cx + Math.cos(rad) * R, cy + Math.sin(rad) * R]
            }
            const aPos = pt(aAngle)
            const bPos = pt(bAngle)
            const tPos = [
                aPos[0] + (bPos[0] - aPos[0]) * stir.t,
                aPos[1] + (bPos[1] - aPos[1]) * stir.t,
            ]
            const stops = [0, 0.25, 0.5, 0.75, 1].map((k) => mixOklab(stir.aHex, stir.bHex, k) ?? stir.aHex)
            return { aAngle, bAngle, aPos, bPos, tPos, stops }
        },
    }
}

const SVG_NS = 'http://www.w3.org/2000/svg'

const svgEl = (tag, attrs = {}) => {
    const el = document.createElementNS(SVG_NS, tag)
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v))
    return el
}

const buildHueConicCss = () => {
    const stops = []
    for (let deg = 0; deg <= 360; deg += 15) {
        const hue = ((deg - 90) % 360 + 360) % 360
        const [r, g, b] = oklchToSrgb(0.72, 0.16, hue)
        stops.push(`rgb(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}) ${deg}deg`)
    }
    return `conic-gradient(from 90deg, ${stops.join(', ')})`
}

const HUE_RING_BG = buildHueConicCss()

const makeCompassSvg = () => {
    const svg = svgEl('svg', { viewBox: '0 0 168 168', class: 'cm-ink-compass-svg', 'aria-hidden': 'true' })
    const cx = 84
    const cy = 84
    svg.appendChild(svgEl('circle', { cx, cy, r: 78, class: 'cm-ink-compass-rim' }))
    for (let i = 0; i < 72; i++) {
        const deg = i * 5
        const major = deg % 90 === 0
        const mid = deg % 30 === 0
        const rad = (deg * Math.PI) / 180
        const rOut = 78
        const rIn = major ? 71.5 : mid ? 73.5 : 75.2
        svg.appendChild(svgEl('line', {
            x1: (cx + Math.cos(rad) * rIn).toFixed(2),
            y1: (cy + Math.sin(rad) * rIn).toFixed(2),
            x2: (cx + Math.cos(rad) * rOut).toFixed(2),
            y2: (cy + Math.sin(rad) * rOut).toFixed(2),
            class: major ? 'cm-ink-tick-major' : 'cm-ink-tick',
        }))
    }
    return svg
}

const makeRandomGlyphSvg = () => {
    const svg = svgEl('svg', { viewBox: '0 0 24 24', class: 'cm-ink-glyph-svg', 'aria-hidden': 'true' })
    const arcs = [
        { d: 'M12 3 A9 9 0 0 1 21 12', stroke: '#f97066' },
        { d: 'M21 12 A9 9 0 0 1 12 21', stroke: '#eab308' },
        { d: 'M12 21 A9 9 0 0 1 3 12', stroke: '#34d399' },
        { d: 'M3 12 A9 9 0 0 1 12 3', stroke: '#60a5fa' },
    ]
    for (const a of arcs) {
        svg.appendChild(svgEl('path', {
            d: a.d,
            fill: 'none',
            stroke: a.stroke,
            'stroke-width': '1.35',
            'stroke-linecap': 'round',
        }))
    }
    svg.appendChild(svgEl('circle', {
        cx: 12,
        cy: 12,
        r: 5.4,
        fill: 'none',
        stroke: 'currentColor',
        'stroke-width': '1',
        opacity: '0.55',
    }))
    return svg
}

const makeCrescentGlyphSvg = () => {
    const svg = svgEl('svg', { viewBox: '0 0 24 24', class: 'cm-ink-glyph-svg', 'aria-hidden': 'true' })
    svg.appendChild(svgEl('path', {
        d: 'M15.8 4.4 A8.2 8.2 0 1 0 19.6 15.8 A6.6 6.6 0 1 1 15.8 4.4 Z',
        fill: 'none',
        stroke: 'currentColor',
        'stroke-width': '1.2',
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
    }))
    return svg
}

const makeSundialIconSvg = () => {
    const svg = svgEl('svg', { viewBox: '0 0 16 16', class: 'cm-ink-portal-svg', 'aria-hidden': 'true' })
    svg.appendChild(svgEl('circle', { cx: 8, cy: 8, r: 6.2, fill: 'none', stroke: 'currentColor', 'stroke-width': '1.15' }))
    svg.appendChild(svgEl('circle', { cx: 8, cy: 8, r: 2.3, fill: 'none', stroke: 'currentColor', 'stroke-width': '1.1' }))
    svg.appendChild(svgEl('line', { x1: 8, y1: 1.8, x2: 8, y2: 4.1, stroke: 'currentColor', 'stroke-width': '1.1', 'stroke-linecap': 'round' }))
    return svg
}

const makeConstellationIconSvg = () => {
    const svg = svgEl('svg', { viewBox: '0 0 16 16', class: 'cm-ink-portal-svg', 'aria-hidden': 'true' })
    for (const y of [4, 8, 12]) {
        for (const x of [4, 8, 12]) {
            svg.appendChild(svgEl('circle', { cx: x, cy: y, r: 1.15, fill: 'currentColor' }))
        }
    }
    return svg
}

const makeDropletIconSvg = () => {
    const svg = svgEl('svg', { viewBox: '0 0 14 14', class: 'cm-ink-drop-svg', 'aria-hidden': 'true' })
    svg.appendChild(svgEl('path', {
        d: 'M7 1.8 C7 1.8 3 6.5 3 9.1 A4 4 0 0 0 11 9.1 C11 6.5 7 1.8 7 1.8 Z',
        fill: 'none',
        stroke: 'currentColor',
        'stroke-width': '1.1',
        'stroke-linejoin': 'round',
    }))
    return svg
}

const SEA_HALF_CHROMA = 0.165

// squareToDisk and diskToSquare must stay exact inverses or the loupe drifts off its own color.
const squareToDisk = (p, q) => {
    const r = Math.hypot(p, q)
    if (r < 1e-9) return [0, 0]
    const k = Math.max(Math.abs(p), Math.abs(q)) / r
    return [p * k, q * k]
}

const diskToSquare = (u, v) => {
    const r = Math.hypot(u, v)
    if (r < 1e-9) return [0, 0]
    const k = Math.min(r, 1) / Math.max(Math.abs(u), Math.abs(v))
    return [u * k, v * k]
}

const seaColorAt = (u, v) => {
    const [p, q] = diskToSquare(u * 2 - 1, 1 - v * 2)
    return {
        L: clamp((1 + q) / 2, 0.02, 0.99),
        C: clamp((1 + p) * SEA_HALF_CHROMA, 0, 0.33),
    }
}

const seaLoupePosition = (L, C) => {
    const [u, v] = squareToDisk(clamp(C / SEA_HALF_CHROMA - 1, -1, 1), clamp(2 * L - 1, -1, 1))
    return { left: 50 + u * 45, top: 50 - v * 45 }
}

const paintSuzuriSea = (canvas, hue) => {
    const ctx = canvas.getContext?.('2d')
    if (!ctx) return
    const w = canvas.width
    const h = canvas.height
    const img = ctx.createImageData(w, h)
    const data = img.data
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const { L, C } = seaColorAt(x / (w - 1), y / (h - 1))
            const [r, g, b] = oklchToSrgb(L, C, hue)
            const idx = (y * w + x) * 4
            data[idx] = Math.round(r * 255)
            data[idx + 1] = Math.round(g * 255)
            data[idx + 2] = Math.round(b * 255)
            data[idx + 3] = 255
        }
    }
    ctx.putImageData(img, 0, 0)
}

const extractWitnessLineColors = (witness, line) => {
    const sightings = witness?.sightings
    if (!Array.isArray(sightings) || sightings.length === 0) return []
    const seen = new Set()
    const colors = []
    for (const s of sightings) {
        if (s.line !== line || s.color == null) continue
        const parsed = parseColor(s.color)
        if (!parsed || parsed.special === 'invisible' || parsed.a <= 0.001) continue
        if (seen.has(parsed.css)) continue
        seen.add(parsed.css)
        colors.push(parsed)
        if (colors.length >= 6) break
    }
    return colors
}

const makeDropWidgetClass = (cm6) => {
    if (!cm6?.WidgetType) return null
    return class InkDropWidget extends cm6.WidgetType {
        constructor(token, witnessColors, openSite) {
            super()
            this.token = token
            this.witnessColors = witnessColors
            this.witnessSig = witnessColors.map((c) => c.css).join('|')
            this.openSite = openSite
        }
        eq(other) {
            return other.token.from === this.token.from
                && other.token.to === this.token.to
                && other.token.text === this.token.text
                && other.token.kind === this.token.kind
                && other.witnessSig === this.witnessSig
        }
        toDOM(view) {
            const btn = document.createElement('button')
            btn.type = 'button'
            btn.tabIndex = -1
            if (this.token.kind === 'computed') {
                btn.className = 'cm-ink-prism'
                if (this.witnessColors.length === 1) {
                    const live = this.witnessColors[0]
                    btn.classList.add('is-live')
                    btn.style.setProperty('--ink-drop-color', live.css)
                    btn.title = `${this.token.text} → ${live.hex}`
                } else if (this.witnessColors.length > 1) {
                    const stops = this.witnessColors.map((c) => c.css)
                    stops.push(this.witnessColors[0].css)
                    btn.classList.add('is-spectrum')
                    btn.style.setProperty('--ink-drop-color', this.witnessColors[0].css)
                    btn.style.setProperty('--ink-prism-spectrum', `conic-gradient(${stops.join(', ')})`)
                    btn.title = `${this.token.text} (${this.witnessColors.length} inks)`
                } else {
                    btn.title = `${this.token.text} — open sundial`
                }
            } else {
                btn.className = 'cm-ink-drop'
                if (this.token.special === 'random') btn.classList.add('is-random')
                else if (this.token.special === 'invisible' || (this.token.parsed?.a ?? 1) <= 0.001) btn.classList.add('is-invisible')
                else btn.style.setProperty('--ink-drop-color', this.token.css)
                btn.title = this.token.text
            }
            btn.setAttribute('aria-label', `Edit color ${this.token.text}`)
            btn.addEventListener('mousedown', (event) => {
                event.preventDefault()
                event.stopPropagation()
                const seeded = this.token.parsed ?? this.witnessColors[0] ?? null
                const site = {
                    from: this.token.from,
                    to: this.token.to,
                    anchor: this.token.from,
                    initialText: this.token.text,
                    parsed: seeded,
                    mix: this.token.mix ?? null,
                    voice: this.token.voice ?? 'name',
                    prefix: '',
                    isHole: false,
                    modeHint: this.token.mix
                        ? 'tray'
                        : (this.token.kind === 'computed' || (this.token.voice && this.token.voice !== 'name') ? 'mix' : 'tray'),
                }
                this.openSite(view, site)
            })
            return btn
        }
        ignoreEvent() { return true }
    }
}

export function createInkTrayInstrument() {
    let WidgetClass = null

    return {
        id: 'ink-tray',

        match(docText, pos, opts = {}) {
            return matchColorSite(docText, pos, opts)
        },

        decorations(docText, context) {
            const { cm6, openSite } = context
            if (!cm6?.Decoration?.widget) return []
            if (!WidgetClass) WidgetClass = makeDropWidgetClass(cm6)
            if (!WidgetClass) return []
            const tokens = scanColorTokens(docText)
            const out = []
            for (const tok of tokens) {
                const witnessColors = tok.kind === 'computed' ? extractWitnessLineColors(context.witness, tok.line) : []
                out.push({
                    pos: tok.from,
                    decoration: cm6.Decoration.widget({
                        widget: new WidgetClass(tok, witnessColors, openSite),
                        side: -1,
                    }),
                })
            }
            return out
        },

        createPanel(api) {
            let model = createInkTrayModel(api.site)
            const docColors = extractDocumentColors(api.docText(), 6)

            const root = document.createElement('div')
            root.className = 'cm-slot-instrument cm-ink-tray'
            root.setAttribute('role', 'dialog')
            root.setAttribute('aria-label', 'Inkstone')

            root.addEventListener('mousedown', (event) => {
                event.preventDefault()
            })

            let dragSource = null
            let dragMoved = false
            let dragStartX = 0
            let dragStartY = 0
            let dragGhost = null
            let hoverTargetWell = null
            let returnInk = null
            let pointedWell = null
            let litWell = null
            let displayedSurface = null
            const documentWells = new Map()
            const mineralWells = new Map()

            root.addEventListener('pointerleave', (event) => {
                if (!event.buttons) releaseWell()
            })

            const body = document.createElement('div')
            body.className = 'cm-ink-body'

            const foot = document.createElement('div')
            foot.className = 'cm-ink-foot'

            const wordBtn = document.createElement('button')
            wordBtn.type = 'button'
            wordBtn.className = 'cm-ink-word-btn'
            const liveBead = document.createElement('span')
            liveBead.className = 'cm-ink-live-bead'
            const liveWord = document.createElement('span')
            liveWord.className = 'cm-ink-live-name'
            wordBtn.append(liveBead, liveWord)

            const portalBtn = document.createElement('button')
            portalBtn.type = 'button'
            portalBtn.className = 'cm-ink-portal-btn'

            foot.append(wordBtn, portalBtn)
            root.append(body, foot)

            const activeSurface = () => {
                if (model.stir) return 'chord'
                return model.mode === 'mix' ? 'sundial' : 'paintbox'
            }

            const updateFoot = (whisper = null, keyboardWell = null) => {
                const r = model.rgba
                liveBead.classList.toggle('is-random', r.special === 'random')
                liveBead.classList.toggle('is-invisible', r.special === 'invisible' || r.a <= 0.001)
                if (!r.special && r.a > 0.001) {
                    liveBead.style.setProperty('--ink-bead-color', r.css)
                }
                const code = model.currentCode()
                liveWord.textContent = whisper ?? code
                wordBtn.classList.toggle('is-auditioning', api.currentText !== api.baseline?.text)
                const surface = activeSurface()
                const nextWell = surface === 'paintbox' && !hoverTargetWell
                    ? keyboardWell ?? pointedWell ?? documentWells.get(code) ?? mineralWells.get(code)
                    : null
                if (nextWell !== litWell) {
                    litWell?.classList.remove('is-lit')
                    nextWell?.classList.add('is-lit')
                    litWell = nextWell
                }
                const cyclable = surface !== 'chord' && !r.special
                wordBtn.classList.toggle('is-cyclable', cyclable)
                wordBtn.title = cyclable ? 'Click to change notation · Enter to keep' : 'Click or Enter to keep'

                if (displayedSurface === surface) return
                displayedSurface = surface
                portalBtn.replaceChildren()
                if (surface === 'paintbox') {
                    portalBtn.appendChild(makeSundialIconSvg())
                    portalBtn.title = 'Open Chromatic Sundial'
                    portalBtn.setAttribute('aria-label', 'Open Chromatic Sundial')
                } else {
                    portalBtn.appendChild(makeConstellationIconSvg())
                    portalBtn.title = 'Return to Paint-Box'
                    portalBtn.setAttribute('aria-label', 'Return to Paint-Box')
                }
            }

            const aimWell = (well, select) => {
                if (dragSource || model.stirArmed) return
                if (!returnInk) {
                    const restore = model.captureInk()
                    const text = api.currentText
                    returnInk = () => {
                        restore()
                        api.audition(text)
                    }
                }
                pointedWell = well
                api.audition(select())
                updateFoot()
            }

            const releaseWell = () => {
                if (!returnInk || dragSource) return
                const restore = returnInk
                returnInk = null
                pointedWell = null
                restore()
                updateFoot()
            }

            wordBtn.addEventListener('click', () => {
                if (activeSurface() !== 'chord' && !model.rgba.special) {
                    const code = model.cycleVoice()
                    api.audition(code)
                    updateFoot(code)
                    return
                }
                api.commit(model.currentCode(), { via: 'click' })
            })

            portalBtn.addEventListener('click', () => {
                const surface = activeSurface()
                if (surface === 'paintbox') {
                    model.setMode('mix')
                } else {
                    model.clearStir()
                    model.setMode('tray')
                }
                renderBody()
            })

            const clearDragGhost = () => {
                dragGhost?.remove()
                dragGhost = null
                hoverTargetWell?.classList.remove('is-drop-target')
                hoverTargetWell = null
                dragSource = null
                dragMoved = false
            }

            const onDocPointerMove = (event) => {
                if (!dragSource) return
                const dx = event.clientX - dragStartX
                const dy = event.clientY - dragStartY
                if (!dragMoved && Math.hypot(dx, dy) > 6) {
                    dragMoved = true
                    dragGhost = document.createElement('div')
                    dragGhost.className = 'cm-ink-drag-bead'
                    dragGhost.style.setProperty('--ink-well-color', dragSource.hex)
                    document.body.appendChild(dragGhost)
                }
                if (dragMoved && dragGhost) {
                    dragGhost.style.left = `${event.clientX}px`
                    dragGhost.style.top = `${event.clientY}px`
                    const under = document.elementFromPoint(event.clientX, event.clientY)?.closest?.('.cm-ink-well[data-ink-name]')
                    if (hoverTargetWell && hoverTargetWell !== under) hoverTargetWell.classList.remove('is-drop-target')
                    if (under && under.dataset.inkName !== dragSource.name && !under.dataset.special) {
                        hoverTargetWell = under
                        hoverTargetWell.classList.add('is-drop-target')
                        updateFoot(`mix(${dragSource.name}, ${under.dataset.inkName}, 0.5)`)
                    } else {
                        hoverTargetWell = null
                        updateFoot(dragSource.name)
                    }
                }
            }

            const onDocPointerUp = () => {
                if (!dragSource) return
                const moved = dragMoved
                if (dragMoved && hoverTargetWell) {
                    const targetName = hoverTargetWell.dataset.inkName
                    const targetInk = PAINT_BOX.find((i) => i.name === targetName)
                    if (targetInk) {
                        const code = model.startStir(dragSource, targetInk, 0.5)
                        if (code) {
                            api.audition(code)
                            renderBody()
                        }
                    }
                }
                clearDragGhost()
                if (moved) releaseWell()
            }

            const onDocPointerCancel = () => {
                clearDragGhost()
                releaseWell()
            }

            if (typeof window !== 'undefined') {
                window.addEventListener('pointermove', onDocPointerMove)
                window.addEventListener('pointerup', onDocPointerUp)
                window.addEventListener('pointercancel', onDocPointerCancel)
            }

            const bindDrag = (el, onPoint, shouldIgnore = null) => {
                const move = (event) => {
                    const rect = el.getBoundingClientRect()
                    onPoint(event.clientX - rect.left, event.clientY - rect.top, rect.width, rect.height)
                }
                el.addEventListener('pointerdown', (event) => {
                    if (shouldIgnore?.(event)) return
                    event.preventDefault()
                    el.setPointerCapture?.(event.pointerId)
                    move(event)
                    const up = () => {
                        el.removeEventListener('pointermove', move)
                        el.removeEventListener('pointerup', up)
                        el.removeEventListener('pointercancel', up)
                    }
                    el.addEventListener('pointermove', move)
                    el.addEventListener('pointerup', up)
                    el.addEventListener('pointercancel', up)
                })
            }

            const renderPaintBox = () => {
                body.innerHTML = ''
                documentWells.clear()
                mineralWells.clear()
                if (docColors.length > 0) {
                    const row = document.createElement('div')
                    row.className = 'cm-ink-poem-row'
                    row.setAttribute('role', 'group')
                    row.setAttribute('aria-label', 'Inks in this work')
                    for (const dc of docColors) {
                        const btn = document.createElement('button')
                        btn.type = 'button'
                        btn.className = 'cm-ink-doc-well'
                        btn.style.setProperty('--ink-well-color', dc.css)
                        btn.title = dc.label
                        btn.setAttribute('aria-label', dc.label)
                        documentWells.set(dc.label, btn)
                        btn.addEventListener('pointerenter', () => aimWell(btn, () => model.selectDocumentColor(dc)))
                        btn.addEventListener('click', () => {
                            const code = model.selectDocumentColor(dc)
                            api.commit(code, { via: 'click' })
                        })
                        row.appendChild(btn)
                    }
                    row.addEventListener('pointerleave', releaseWell)
                    body.appendChild(row)
                }

                const visible = model.visibleInks()
                const grid = document.createElement('div')
                grid.className = 'cm-ink-grid'

                const paintInks = visible.filter((i) => !i.special)
                for (const ink of paintInks) {
                    const btn = document.createElement('button')
                    btn.type = 'button'
                    btn.className = 'cm-ink-well'
                    btn.dataset.inkName = ink.name
                    if (ink.material === 'metal') btn.classList.add('is-metal')
                    btn.style.setProperty('--ink-well-color', ink.hex)
                    btn.setAttribute('aria-label', ink.name)
                    btn.title = `${ink.name} (drag onto another to mix)`
                    mineralWells.set(ink.name, btn)
                    if (model.stirAnchor?.name === ink.name) btn.classList.add('is-stir-anchor')

                    btn.addEventListener('pointerenter', () => aimWell(btn, () => model.selectInk(ink)))
                    btn.addEventListener('pointerdown', (event) => {
                        if (event.button !== 0 || model.stirArmed) return
                        dragSource = ink
                        dragMoved = false
                        dragStartX = event.clientX
                        dragStartY = event.clientY
                    })
                    btn.addEventListener('click', (event) => {
                        if (dragMoved) return
                        if (model.stirArmed || event.shiftKey) {
                            releaseWell()
                            const code = model.pickForStir(ink)
                            if (code) {
                                api.audition(code)
                            }
                            renderBody()
                            return
                        }
                        const code = model.selectInk(ink)
                        api.commit(code, { via: 'click' })
                    })
                    grid.appendChild(btn)
                }

                grid.addEventListener('pointerleave', releaseWell)
                body.appendChild(grid)

                const magicRow = document.createElement('div')
                magicRow.className = 'cm-ink-magic-row'
                for (const ink of MAGIC_INKS) {
                    const btn = document.createElement('button')
                    btn.type = 'button'
                    btn.className = `cm-ink-magic-glyph is-${ink.special}`
                    btn.dataset.inkName = ink.name
                    btn.dataset.special = ink.special
                    btn.setAttribute('aria-label', ink.name)
                    btn.title = ink.name
                    mineralWells.set(ink.name, btn)
                    btn.appendChild(ink.special === 'random' ? makeRandomGlyphSvg() : makeCrescentGlyphSvg())
                    btn.addEventListener('pointerenter', () => aimWell(btn, () => model.selectInk(ink)))
                    btn.addEventListener('click', () => {
                        const code = model.selectInk(ink)
                        api.commit(code, { via: 'click' })
                    })
                    magicRow.appendChild(btn)
                }
                magicRow.addEventListener('pointerleave', releaseWell)
                body.appendChild(magicRow)
                updateFoot()
            }

            const renderSundial = () => {
                body.innerHTML = ''
                const dial = document.createElement('div')
                dial.className = 'cm-ink-sundial'

                const compass = makeCompassSvg()
                const ring = document.createElement('div')
                ring.className = 'cm-ink-hue-ring'
                ring.style.background = HUE_RING_BG

                const hueLoupe = document.createElement('div')
                hueLoupe.className = 'cm-ink-loupe cm-ink-hue-loupe'

                const seaWrap = document.createElement('div')
                seaWrap.className = 'cm-ink-sea'
                const canvas = document.createElement('canvas')
                canvas.width = 96
                canvas.height = 96
                canvas.className = 'cm-ink-sea-canvas'
                const seaLoupe = document.createElement('div')
                seaLoupe.className = 'cm-ink-loupe cm-ink-sea-loupe'
                seaWrap.append(canvas, seaLoupe)
                dial.append(compass, ring, hueLoupe, seaWrap)
                body.appendChild(dial)

                const washRow = document.createElement('div')
                washRow.className = 'cm-ink-wash-row'
                const dropGlyph = makeDropletIconSvg()
                const washTrack = document.createElement('div')
                washTrack.className = 'cm-ink-wash-track'
                const washFill = document.createElement('div')
                washFill.className = 'cm-ink-wash-fill'
                const washLoupe = document.createElement('div')
                washLoupe.className = 'cm-ink-loupe cm-ink-wash-loupe'
                washTrack.append(washFill, washLoupe)
                const washPct = document.createElement('span')
                washPct.className = 'cm-ink-wash-pct'
                washRow.append(dropGlyph, washTrack, washPct)
                body.appendChild(washRow)

                const wada = document.createElement('div')
                wada.className = 'cm-ink-wada'
                body.appendChild(wada)

                const syncSundial = (repaintSea = false) => {
                    const { L, C, H } = model.oklch
                    const rad = (H * Math.PI) / 180
                    const ringRadiusPct = (63 / 168) * 100
                    hueLoupe.style.left = `${50 + Math.cos(rad) * ringRadiusPct}%`
                    hueLoupe.style.top = `${50 + Math.sin(rad) * ringRadiusPct}%`
                    hueLoupe.style.setProperty('--loupe-color', model.rgba.hex)
                    if (repaintSea) paintSuzuriSea(canvas, H)
                    const seat = seaLoupePosition(L, C)
                    seaLoupe.style.left = `${seat.left}%`
                    seaLoupe.style.top = `${seat.top}%`
                    seaLoupe.style.setProperty('--loupe-color', model.rgba.hex)

                    const rgbStr = `${model.rgba.r}, ${model.rgba.g}, ${model.rgba.b}`
                    washFill.style.background = `linear-gradient(90deg, rgba(${rgbStr}, 0), rgba(${rgbStr}, 1))`
                    washLoupe.style.left = `${clamp(model.rgba.a * 100, 0, 100)}%`
                    washLoupe.style.setProperty('--loupe-color', model.rgba.css)
                    washPct.textContent = model.rgba.a < 0.995 ? `${Math.round(model.rgba.a * 100)}%` : ''

                    wada.innerHTML = ''
                    for (const band of model.wadaBand()) {
                        const cell = document.createElement('button')
                        cell.type = 'button'
                        cell.className = band.isLive ? 'cm-ink-wada-band is-live' : 'cm-ink-wada-band'
                        cell.style.backgroundColor = band.css
                        cell.title = band.isLive ? `${Math.round(band.angle)}°` : `${band.offset > 0 ? '+' : ''}${band.offset}°`
                        if (!band.isLive) {
                            cell.addEventListener('pointerenter', () => {
                                updateFoot(`${band.offset > 0 ? '+' : ''}${band.offset}° · ${Math.round(band.angle)}°`)
                            })
                            cell.addEventListener('pointerleave', () => updateFoot())
                            cell.addEventListener('click', () => {
                                const code = model.setHue(band.angle)
                                api.audition(code)
                                syncSundial(true)
                            })
                        }
                        wada.appendChild(cell)
                    }

                    updateFoot()
                }

                bindDrag(dial, (x, y, w, h) => {
                    const deg = (Math.atan2(y - h * 0.5, x - w * 0.5) * 180) / Math.PI
                    const code = model.setHue(deg)
                    api.audition(code)
                    syncSundial(true)
                }, (event) => Boolean(event.target.closest?.('.cm-ink-sea')))

                bindDrag(seaWrap, (x, y, w, h) => {
                    const { L, C } = seaColorAt(x / w, y / h)
                    const code = model.setLC(L, C)
                    api.audition(code)
                    syncSundial(false)
                })

                bindDrag(washTrack, (x, _y, w) => {
                    const a = clamp(x / Math.max(1, w), 0, 1)
                    const code = model.setAlpha(a)
                    api.audition(code)
                    syncSundial(false)
                })

                syncSundial(true)
            }

            const renderChord = () => {
                body.innerHTML = ''
                const stir = model.stir
                const geom = model.chordGeometry()
                if (!stir || !geom) {
                    renderPaintBox()
                    return
                }

                const dial = document.createElement('div')
                dial.className = 'cm-ink-sundial cm-ink-chord-dial'

                const compass = makeCompassSvg()
                const ring = document.createElement('div')
                ring.className = 'cm-ink-hue-ring is-muted'
                ring.style.background = HUE_RING_BG

                const gradId = `cm-chord-grad-${Math.random().toString(36).slice(2, 8)}`
                const svg = svgEl('svg', { viewBox: '0 0 168 168', class: 'cm-ink-chord-svg' })
                const defs = svgEl('defs')
                const grad = svgEl('linearGradient', {
                    id: gradId,
                    gradientUnits: 'userSpaceOnUse',
                    x1: geom.aPos[0].toFixed(2),
                    y1: geom.aPos[1].toFixed(2),
                    x2: geom.bPos[0].toFixed(2),
                    y2: geom.bPos[1].toFixed(2),
                })
                const offsets = ['0%', '25%', '50%', '75%', '100%']
                geom.stops.forEach((hex, idx) => {
                    grad.appendChild(svgEl('stop', { offset: offsets[idx], 'stop-color': hex }))
                })
                defs.appendChild(grad)
                svg.appendChild(defs)

                svg.appendChild(svgEl('line', {
                    x1: geom.aPos[0].toFixed(2),
                    y1: geom.aPos[1].toFixed(2),
                    x2: geom.bPos[0].toFixed(2),
                    y2: geom.bPos[1].toFixed(2),
                    stroke: `url(#${gradId})`,
                    'stroke-width': '2.6',
                    'stroke-linecap': 'round',
                    class: 'cm-ink-chord-line',
                }))

                const drawAnchor = (pos, hex) => {
                    svg.appendChild(svgEl('circle', {
                        cx: pos[0].toFixed(2),
                        cy: pos[1].toFixed(2),
                        r: '8.4',
                        fill: 'none',
                        stroke: hex,
                        class: 'cm-ink-chord-anchor',
                    }))
                }
                const beadHalo = svgEl('circle', {
                    cx: geom.tPos[0].toFixed(2),
                    cy: geom.tPos[1].toFixed(2),
                    r: '5.4',
                    fill: model.rgba.hex,
                    class: 'cm-ink-chord-bead',
                })
                svg.append(beadHalo)
                drawAnchor(geom.aPos, stir.aHex)
                drawAnchor(geom.bPos, stir.bHex)
                const endpoints = document.createElement('div')
                endpoints.className = 'cm-ink-chord-names'
                const nameA = document.createElement('span')
                nameA.className = 'cm-ink-chord-name'
                nameA.textContent = stir.aLabel
                const nameB = document.createElement('span')
                nameB.className = 'cm-ink-chord-name'
                nameB.textContent = stir.bLabel
                endpoints.append(nameA, nameB)

                dial.append(compass, ring, svg)
                body.append(dial, endpoints)

                const syncBead = () => {
                    const g = model.chordGeometry()
                    if (!g || !model.stir) return
                    beadHalo.setAttribute('cx', g.tPos[0].toFixed(2))
                    beadHalo.setAttribute('cy', g.tPos[1].toFixed(2))
                    beadHalo.setAttribute('fill', model.rgba.hex)
                    updateFoot()
                }

                bindDrag(dial, (x, y, w, h) => {
                    const px = (x / Math.max(1, w)) * 168
                    const py = (y / Math.max(1, h)) * 168
                    const dx = geom.bPos[0] - geom.aPos[0]
                    const dy = geom.bPos[1] - geom.aPos[1]
                    const denom = dx * dx + dy * dy
                    const proj = denom > 0.001 ? ((px - geom.aPos[0]) * dx + (py - geom.aPos[1]) * dy) / denom : 0.5
                    const code = model.setStirT(clamp(proj, 0, 1))
                    api.audition(code)
                    syncBead()
                })

                updateFoot()
            }

            const renderBody = () => {
                returnInk = null
                pointedWell = null
                const surface = activeSurface()
                if (surface === 'chord') renderChord()
                else if (surface === 'sundial') renderSundial()
                else renderPaintBox()
            }

            renderBody()

            return {
                dom: root,
                sync(nextSite) {
                    model = createInkTrayModel(nextSite)
                    renderBody()
                },
                onKey(key) {
                    if (key === 'Enter' || key === 'Tab') {
                        return api.commit(model.currentCode(), { via: key.toLowerCase() })
                    }
                    const surface = activeSurface()
                    if (surface === 'chord') {
                        if (key === 'ArrowRight' || key === 'ArrowLeft') {
                            const delta = key === 'ArrowRight' ? 0.05 : -0.05
                            const code = model.setStirT(model.stir.t + delta)
                            api.audition(code)
                            renderChord()
                            return true
                        }
                        return false
                    }
                    if (surface === 'paintbox') {
                        if (key === 'ArrowRight' || key === 'ArrowLeft' || key === 'ArrowDown' || key === 'ArrowUp') {
                            const dx = key === 'ArrowRight' ? 1 : key === 'ArrowLeft' ? -1 : 0
                            const dy = key === 'ArrowDown' ? 1 : key === 'ArrowUp' ? -1 : 0
                            const ink = model.moveGrid(dx, dy)
                            returnInk = null
                            pointedWell = null
                            api.audition(model.currentCode())
                            const well = mineralWells.get(ink?.name)
                            updateFoot(null, well)
                            if (body.scrollHeight > body.clientHeight) well?.scrollIntoView({ block: 'nearest', container: 'nearest' })
                            return true
                        }
                    } else if (surface === 'sundial') {
                        if (key === 'ArrowRight' || key === 'ArrowLeft') {
                            const delta = key === 'ArrowRight' ? 10 : -10
                            const code = model.setHue(model.oklch.H + delta)
                            api.audition(code)
                            renderSundial()
                            return true
                        }
                        if (key === 'ArrowUp' || key === 'ArrowDown') {
                            const delta = key === 'ArrowUp' ? 0.05 : -0.05
                            const code = model.setLC(model.oklch.L + delta, model.oklch.C)
                            api.audition(code)
                            renderSundial()
                            return true
                        }
                    }
                    return false
                },
                destroy() {
                    clearDragGhost()
                    if (typeof window !== 'undefined') {
                        window.removeEventListener('pointermove', onDocPointerMove)
                        window.removeEventListener('pointerup', onDocPointerUp)
                        window.removeEventListener('pointercancel', onDocPointerCancel)
                    }
                },
            }
        },
    }
}
