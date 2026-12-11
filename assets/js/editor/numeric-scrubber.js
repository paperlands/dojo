import { scrubSpecForCommand } from '../turtling/forms.js'
import { blockDelta, classify, ROLE, splitLines } from '../turtling/parse.js'

const FALLBACK_SPECS = Object.freeze([
    Object.freeze({ step: 1, decimals: 0, min: null, max: null, halfSpan: 50 }),
    Object.freeze({ step: 0.1, decimals: 1, min: null, max: null, halfSpan: 5 }),
    Object.freeze({ step: 0.01, decimals: 2, min: null, max: null, halfSpan: 0.5 }),
])

const UNARY_MINUS_PREV = /[\s([,=+\-*/%^<>!:]/
const MAGNET_PX = 12
const RESERVED_WORDS = new Set([
    'let', 'do', 'end', 'loop', 'def', 'as', 'when', 'if', 'else',
    'for', 'in', 'and', 'or', 'not', 'true', 'false', 'fn', 'func',
])

function tokenDecimals(tokenText) {
    const str = String(tokenText ?? '').trim()
    const dot = str.indexOf('.')
    if (dot < 0) return 0
    return Math.min(4, Math.max(0, str.length - dot - 1))
}

function isDigit(ch) {
    return ch >= '0' && ch <= '9'
}

function isIdentStart(ch) {
    return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_'
}

function isIdentPart(ch) {
    return isIdentStart(ch) || isDigit(ch)
}

function directCommandContext(lineText, tokenStart) {
    const prefix = lineText.slice(0, Math.max(0, tokenStart)).trim()
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(prefix)) return null
    return extractCommandContext(lineText, tokenStart)
}

function lineStartsOf(docText, lines) {
    const starts = new Array(lines.length)
    let pos = 0
    for (let i = 0; i < lines.length; i++) {
        starts[i] = pos
        pos += lines[i].length
        if (pos < docText.length) {
            pos += docText[pos] === '\r' && docText[pos + 1] === '\n' ? 2 : 1
        }
    }
    return starts
}

function parseNumericLetLine(lineText) {
    const m = /^(\s*let\s+)([A-Za-z_][A-Za-z0-9_]*)(\s*=\s*)(-?(?:\d+(?:\.\d+)?|\.\d+))\s*(?:#.*)?$/.exec(lineText)
    if (!m) return null
    const nameStart = m[1].length
    const name = m[2]
    const numStart = nameStart + name.length + m[3].length
    const numText = m[4]
    return {
        name,
        nameStart,
        nameEnd: nameStart + name.length,
        numStart,
        numEnd: numStart + numText.length,
        numText,
    }
}

function defHeaderHasParam(lineText, name) {
    const m = /^\s*def\s+[A-Za-z_][A-Za-z0-9_]*\s+(.+?)\s+do\s*(?:#.*)?$/.exec(lineText)
    if (!m) return false
    return m[1].split(/\s+/).includes(name)
}

function findIdentAt(lineText, ch) {
    let i = 0
    while (i < lineText.length) {
        const c = lineText[i]
        if (c === '#') break
        if (c === '\'' || c === '"') {
            const quote = c
            i += 1
            while (i < lineText.length) {
                if (lineText[i] === '\\' && i + 1 < lineText.length) {
                    i += 2
                    continue
                }
                if (lineText[i] === quote) {
                    i += 1
                    break
                }
                i += 1
            }
            continue
        }
        if (isIdentStart(c)) {
            const start = i
            i += 1
            while (i < lineText.length && isIdentPart(lineText[i])) i += 1
            const end = i
            if (start <= ch && ch <= end) {
                if (start > 0 && lineText[start - 1] === '.') return null
                if (lineText[end] === '(') return null
                const name = lineText.slice(start, end)
                if (RESERVED_WORDS.has(name)) return null
                return { name, start, end }
            }
            continue
        }
        i += 1
    }
    return null
}

function resolveNumericBinding(docText, lines, rows, lineNo, varName, identStart) {
    const starts = lineStartsOf(docText, lines)
    const curIdx = lineNo - 1
    const sameLineLet = parseNumericLetLine(lines[curIdx] ?? '')
    if (sameLineLet && sameLineLet.name === varName && identStart === sameLineLet.nameStart) {
        return {
            line: lineNo,
            from: starts[curIdx] + sameLineLet.numStart,
            to: starts[curIdx] + sameLineLet.numEnd,
            text: sameLineLet.numText,
        }
    }
    const lhsSameLine = /^\s*let\s+([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(lines[curIdx] ?? '')
    if (lhsSameLine && lhsSameLine[1] === varName) {
        const lhsStart = lines[curIdx].indexOf(varName, lines[curIdx].indexOf('let') + 3)
        if (identStart === lhsStart) return null
    }

    let closedDepth = 0
    for (let idx = curIdx - 1; idx >= 0; idx--) {
        if (rows[idx]?.role !== ROLE.code) continue
        const text = lines[idx] ?? ''
        const delta = blockDelta(text)
        if (delta < 0) {
            closedDepth += -delta
            continue
        }
        if (delta > 0) {
            if (closedDepth > 0) {
                closedDepth = Math.max(0, closedDepth - delta)
                continue
            }
            if (defHeaderHasParam(text, varName)) return null
            continue
        }
        if (closedDepth > 0) continue
        const anyLet = /^\s*let\s+([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(text)
        if (!anyLet || anyLet[1] !== varName) continue
        const parsed = parseNumericLetLine(text)
        if (!parsed) return null
        return {
            line: idx + 1,
            from: starts[idx] + parsed.numStart,
            to: starts[idx] + parsed.numEnd,
            text: parsed.numText,
        }
    }
    return null
}

export function findNumericOperandAt(docText, offset) {
    if (typeof docText !== 'string' || !Number.isFinite(offset)) return null
    const clamped = Math.max(0, Math.min(docText.length, Math.floor(offset)))
    const prevNl = docText.lastIndexOf('\n', clamped - 1)
    const lineStart = prevNl < 0 ? 0 : prevNl + 1
    const nextNl = docText.indexOf('\n', lineStart)
    const lineEnd = nextNl < 0 ? docText.length : nextNl
    const lineText = docText.slice(lineStart, lineEnd)

    const ch = clamped - lineStart
    let lineNo = 1
    for (let k = 0; k < lineStart; k++) {
        if (docText[k] === '\n') lineNo += 1
    }

    const rows = classify(splitLines(docText), lineNo)
    const role = rows[lineNo - 1]?.role ?? ROLE.code
    if (role !== ROLE.code) return null

    let i = 0
    while (i < lineText.length) {
        const c = lineText[i]
        if (c === '#') break
        if (c === '\'' || c === '"') {
            const quote = c
            i += 1
            while (i < lineText.length) {
                if (lineText[i] === '\\' && i + 1 < lineText.length) {
                    i += 2
                    continue
                }
                if (lineText[i] === quote) {
                    i += 1
                    break
                }
                i += 1
            }
            continue
        }
        if (isIdentStart(c)) {
            i += 1
            while (i < lineText.length && isIdentPart(lineText[i])) i += 1
            continue
        }

        const prev = i > 0 ? lineText[i - 1] : null
        const unarySign = c === '-' &&
            (prev === null || UNARY_MINUS_PREV.test(prev)) &&
            (isDigit(lineText[i + 1]) || (lineText[i + 1] === '.' && isDigit(lineText[i + 2])))
        const bareDot = c === '.' &&
            isDigit(lineText[i + 1]) &&
            (prev === null || (!isIdentPart(prev) && prev !== '.'))

        if (unarySign || isDigit(c) || bareDot) {
            const start = i
            if (unarySign) i += 1
            let hasDot = false
            while (i < lineText.length) {
                if (isDigit(lineText[i])) {
                    i += 1
                } else if (lineText[i] === '.' && !hasDot && isDigit(lineText[i + 1])) {
                    hasDot = true
                    i += 1
                } else {
                    break
                }
            }
            const after = lineText[i]
            if (after && (isIdentStart(after) || after === '.')) {
                while (i < lineText.length && (isIdentPart(lineText[i]) || lineText[i] === '.')) i += 1
                continue
            }
            const end = i
            if (start <= ch && ch <= end) {
                return Object.freeze({
                    from: lineStart + start,
                    to: lineStart + end,
                    text: lineText.slice(start, end),
                    line: lineNo,
                    commandName: directCommandContext(lineText, start),
                })
            }
            continue
        }
        i += 1
    }
    return null
}

export function findScrubTargetAt(docText, offset) {
    const literal = findNumericOperandAt(docText, offset)
    if (literal) {
        return Object.freeze({
            kind: 'literal',
            varName: null,
            from: literal.from,
            to: literal.to,
            text: literal.text,
            line: literal.line,
            commandName: literal.commandName,
            handleFrom: literal.from,
            handleTo: literal.to,
            handleLine: literal.line,
        })
    }
    if (typeof docText !== 'string' || !Number.isFinite(offset)) return null
    const clamped = Math.max(0, Math.min(docText.length, Math.floor(offset)))
    const prevNl = docText.lastIndexOf('\n', clamped - 1)
    const lineStart = prevNl < 0 ? 0 : prevNl + 1
    const nextNl = docText.indexOf('\n', lineStart)
    const lineEnd = nextNl < 0 ? docText.length : nextNl
    const lineText = docText.slice(lineStart, lineEnd)
    const ch = clamped - lineStart

    let lineNo = 1
    for (let k = 0; k < lineStart; k++) {
        if (docText[k] === '\n') lineNo += 1
    }
    const lines = splitLines(docText)
    const rows = classify(lines, lineNo)
    if ((rows[lineNo - 1]?.role ?? ROLE.code) !== ROLE.code) return null

    const ident = findIdentAt(lineText, ch)
    if (!ident) return null

    const binding = resolveNumericBinding(docText, lines, rows, lineNo, ident.name, ident.start)
    if (!binding) return null

    return Object.freeze({
        kind: 'variable',
        varName: ident.name,
        from: binding.from,
        to: binding.to,
        text: binding.text,
        line: binding.line,
        commandName: directCommandContext(lineText, ident.start),
        handleFrom: lineStart + ident.start,
        handleTo: lineStart + ident.end,
        handleLine: lineNo,
    })
}

export function extractCommandContext(lineText, tokenStart) {
    if (typeof lineText !== 'string' || !Number.isFinite(tokenStart)) return null
    const prefix = lineText.slice(0, Math.max(0, tokenStart)).trim()
    if (!prefix) return null
    const first = prefix.split(/\s+/)[0]
    if (!first || /^(let|set|const|def|fn|if|while|return)$/i.test(first)) return null
    const key = first.toLowerCase()
    return scrubSpecForCommand(key) ? key : null
}

export function resolveScrubSpec(tokenText, commandName = null) {
    const spec = typeof commandName === 'string' ? scrubSpecForCommand(commandName) : null
    if (spec) return spec
    const dec = tokenDecimals(tokenText)
    return FALLBACK_SPECS[Math.min(dec, FALLBACK_SPECS.length - 1)]
}

export function formatScrubValue(value, decimals) {
    if (!Number.isFinite(value)) return '0'
    const normalized = Math.abs(value) < 1e-12 ? 0 : value
    if (decimals <= 0) return String(Math.round(normalized))
    const fixed = normalized.toFixed(decimals)
    return fixed.replace(/(\.\d*?[1-9])0+$/, '$1').replace(/\.0+$/, '')
}

function clamp(v, min, max) {
    let out = v
    if (min != null && out < min) out = min
    if (max != null && out > max) out = max
    return out
}

function pxPerStepFor(spec) {
    if (spec.min === 1 && spec.halfSpan <= 15) return 14
    if (spec.step === 0.1 && spec.min === 0) return 10
    if (spec.step === 0.5) return 10
    if (spec.step >= 10) return 6
    if (spec.step < 1) return 5
    return 4
}

export function createDeltaScrubSession(tokenText, commandName = null, { magnetPx = MAGNET_PX } = {}) {
    const initialText = String(tokenText ?? '0')
    const baseSpec = resolveScrubSpec(initialText, commandName)
    const litDec = tokenDecimals(initialText)
    const decimals = Math.max(baseSpec.decimals, litDec)
    const step = decimals > baseSpec.decimals
        ? Math.min(baseSpec.step, Number((10 ** -decimals).toFixed(decimals)))
        : baseSpec.step
    const spec = Object.freeze({ ...baseSpec, step, decimals })
    const pxPerStep = pxPerStepFor(spec)
    const detentPx = Number.isFinite(magnetPx) && magnetPx > 0 ? magnetPx : 0
    const parsed = Number(initialText)
    const anchor = clamp(Number.isFinite(parsed) ? parsed : 0, spec.min, spec.max)
    let rawValue = anchor
    let current = anchor
    let currentDecimals = decimals
    let dirty = false
    let hasLeftAnchor = false
    let magnetHold = false
    let magnetEscapePx = 0

    const read = () => {
        const text = dirty ? formatScrubValue(current, currentDecimals) : initialText
        return Object.freeze({
            anchor,
            current,
            text,
            initialText,
            changed: text !== initialText,
            magnetized: magnetHold,
            spec,
        })
    }

    return {
        read,
        scrubBy(deltaPx, { fine = false, coarse = false } = {}) {
            if (!Number.isFinite(deltaPx) || deltaPx === 0) return read()
            const effectiveStep = fine ? step * 0.1 : coarse ? step * 10 : step
            const effectiveDecimals = fine ? Math.min(4, decimals + 1) : decimals
            const useMagnet = detentPx > 0 && !fine

            let movePx = deltaPx
            if (!useMagnet) {
                magnetHold = false
                magnetEscapePx = 0
            } else if (magnetHold) {
                magnetEscapePx += movePx
                if (Math.abs(magnetEscapePx) < detentPx) {
                    rawValue = anchor
                    current = anchor
                    currentDecimals = decimals
                    dirty = true
                    return read()
                }
                movePx = magnetEscapePx - Math.sign(magnetEscapePx) * detentPx
                magnetHold = false
                magnetEscapePx = 0
            }

            const prevRaw = rawValue
            let nextRaw = clamp(prevRaw + (movePx / pxPerStep) * effectiveStep, spec.min, spec.max)

            if (useMagnet && hasLeftAnchor) {
                const crossed = (prevRaw < anchor && nextRaw >= anchor) || (prevRaw > anchor && nextRaw <= anchor)
                if (crossed) {
                    const pxToAnchor = ((anchor - prevRaw) / effectiveStep) * pxPerStep
                    const remPx = movePx - pxToAnchor
                    if (Math.abs(remPx) < detentPx) {
                        magnetHold = true
                        magnetEscapePx = remPx
                        rawValue = anchor
                        current = anchor
                        currentDecimals = decimals
                        dirty = true
                        return read()
                    }
                    const overflowPx = remPx - Math.sign(remPx) * detentPx
                    nextRaw = clamp(anchor + (overflowPx / pxPerStep) * effectiveStep, spec.min, spec.max)
                }
            }

            rawValue = nextRaw
            const snapped = clamp(Math.round(rawValue / effectiveStep) * effectiveStep, spec.min, spec.max)
            const precision = 10 ** Math.max(0, effectiveDecimals + 2)
            current = Math.round(snapped * precision) / precision
            currentDecimals = effectiveDecimals
            dirty = true
            if (current !== anchor) hasLeftAnchor = true
            return read()
        },
        reset() {
            rawValue = anchor
            current = anchor
            currentDecimals = decimals
            dirty = false
            hasLeftAnchor = false
            magnetHold = false
            magnetEscapePx = 0
            return initialText
        },
    }
}

function computeWindow(anchor, spec) {
    let lo = spec.min != null ? Math.max(spec.min, anchor - spec.halfSpan) : anchor - spec.halfSpan
    let hi = spec.max != null ? Math.min(spec.max, anchor + spec.halfSpan) : anchor + spec.halfSpan
    if (lo >= anchor) hi = spec.max != null ? Math.min(spec.max, lo + spec.halfSpan * 2) : lo + spec.halfSpan * 2
    if (hi <= anchor) lo = spec.min != null ? Math.max(spec.min, hi - spec.halfSpan * 2) : hi - spec.halfSpan * 2
    if (hi <= lo) hi = lo + spec.step
    return { lo, hi }
}

export function createScrubSession(tokenText, commandName = null) {
    const spec = resolveScrubSpec(tokenText, commandName)
    const parsed = Number(tokenText)
    let anchor = clamp(Number.isFinite(parsed) ? parsed : 0, spec.min, spec.max)
    let current = anchor
    let win = computeWindow(anchor, spec)

    const fractionOf = (value) => {
        const span = win.hi - win.lo
        if (span <= 0) return 0.5
        return Math.max(0, Math.min(1, (value - win.lo) / span))
    }

    const read = () => Object.freeze({
        anchor,
        current,
        min: win.lo,
        max: win.hi,
        minLabel: formatScrubValue(win.lo, spec.decimals),
        maxLabel: formatScrubValue(win.hi, spec.decimals),
        text: formatScrubValue(current, spec.decimals),
        fraction: fractionOf(current),
        spec,
    })

    return {
        read,
        scrub(fraction) {
            const f = Math.max(0, Math.min(1, Number.isFinite(fraction) ? fraction : 0.5))
            const raw = win.lo + f * (win.hi - win.lo)
            const steps = Math.round((raw - anchor) / spec.step)
            const next = clamp(anchor + steps * spec.step, spec.min, spec.max)
            const precision = 10 ** Math.max(0, spec.decimals + 2)
            current = Math.round(next * precision) / precision
            return read()
        },
        recenter() {
            anchor = current
            win = computeWindow(anchor, spec)
            return read()
        },
    }
}
