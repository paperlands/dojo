import { classify, ROLE, blockDelta, splitLines, parseProgram, reparseProgram } from './parse.js'
import { SCALAR_BUILTINS, COLOR_BUILTINS } from './mafs/tower.js'
import { Evaluator } from './mafs/evaluate.js'
import { Parser } from './mafs/parse.js'
import { elevationOf, headingOf } from './laws/relations.js'
import { FORM_LIST, previewTextOf, insertionOf, branchSlotAt, pickMatchingParam, requiredSlotsOf } from './forms.js'
import { ALL_TRAY_INKS } from './color_ink.js'
import { colorSwatchOf } from './witness.js'

const BLOCK_TYPES = new Set(['Loop', 'When', 'Define', 'Ambient'])
const COLOR_COMMANDS = new Set(['color', 'colour', 'becolour'])
const STRUCTURAL_IDS = new Set(['loop', 'def', 'as', 'when', 'for', 'let', 'fn', 'end'])
const SECTION_BOOST = Object.freeze({ Move: 100, Turn: 40, Control: 20, Style: 0 })
const FACETS = Object.freeze([
    ['position', 'place in the world', 10],
    ['heading', 'facing', 8],
    ['path', 'accepted trace', 6],
    ['x', 'world x', 4],
    ['y', 'world y', 4],
    ['z', 'world z', 4],
    ['elevation', 'tilt above the plane', 2],
    ['time', 'elapsed time', 0],
    ['birthtime', 'birth time', 0],
    ['done', 'finished', 0],
    ['commands', 'command count', 0],
    ['distance', 'distance to observer', 0],
    ['bearing', 'bearing to observer', 0],
    ['sync', 'sync to observer', 0],
])
const VISIT_FACETS = Object.freeze([['start','first point of a stroke',10],
    ...FACETS.filter(([name]) => ['x','y','z'].includes(name))])

const COLOR_WORDS = Object.freeze(ALL_TRAY_INKS.map((ink) => ink.name))

const MATH_SEEDS = Object.freeze({
    sin: '30', cos: '60', tan: '45', asin: '0.5', acos: '0.5', atan: '1',
    sqrt: '16', log: '1', exp: '1', abs: '-3', atan2: '10, 10', round: '3.7', mod: '10, 3',
})

const COLOR_FN_SEEDS = Object.freeze({
    mix: 'coral, indigo, 0.5',
    rgb: '249, 112, 102',
    rgba: '249, 112, 102, 0.6',
    hsl: '12, 92, 68',
    hsla: '12, 92, 68, 0.6',
    oklch: '0.71, 0.17, 26',
    oklcha: '0.71, 0.17, 26, 0.6',
})

const stripSnippet = (snippet) => String(snippet ?? '').replace(/\$\{(\d+:)?([^{}]*)\}/g, (_, __, value) => value)

const indentLines = (text, indent) => {
    const pad = ' '.repeat(Math.max(0, indent))
    return String(text).split('\n').map((line, index) => index === 0 || line === '' ? line : pad + line).join('\n')
}

const lineNumberAt = (text, offset) => {
    let line = 1
    const end = Math.max(0, Math.min(String(text).length, offset))
    for (let i = 0; i < end; i++) {
        const c = text.charCodeAt(i)
        if (c === 10) line += 1
        else if (c === 13) {
            line += 1
            if (i + 1 < end && text.charCodeAt(i + 1) === 10) i += 1
        }
    }
    return line
}

const cursorAt = (docText, offset) => {
    const text = String(docText ?? '')
    const at = Number.isFinite(offset) ? Math.max(0, Math.min(text.length, Math.trunc(offset))) : 0
    let line = 1
    let lineStart = 0
    for (let i = 0; i < at; i++) {
        const c = text.charCodeAt(i)
        if (c === 10) {
            line += 1
            lineStart = i + 1
        } else if (c === 13) {
            line += 1
            if (i + 1 < at && text.charCodeAt(i + 1) === 10) i += 1
            lineStart = i + 1
        }
    }
    return { line, lineStart, col: at - lineStart }
}

const scanString = (text, col) => {
    let quote = null
    let interp = 0
    let escaped = false
    let comment = false
    for (let i = 0; i < col; i++) {
        const ch = text[i]
        if (quote === null) {
            if (ch === '#') {
                comment = true
                break
            }
            if (ch === "'" || ch === '"' || ch === '`') quote = ch
            continue
        }
        if (escaped) {
            escaped = false
            continue
        }
        if (ch === '\\') {
            escaped = true
            continue
        }
        if (interp > 0) {
            if (ch === '[') interp += 1
            else if (ch === ']') interp -= 1
            continue
        }
        if (ch === '[') interp = 1
        else if (ch === quote) quote = null
    }
    return { quote, interp, comment }
}

const depthAbove = (rows, line, text, col, role) => {
    let depth = 0
    for (let i = 0; i < line - 1; i++) {
        if (rows[i]?.role === ROLE.code) depth += blockDelta(rows[i].text)
    }
    if (role === ROLE.code) depth += blockDelta(text.slice(0, col))
    return Math.max(0, depth)
}

const indentOf = (text) => {
    const match = /^[ \t]*/.exec(text)
    return match ? match[0].length : 0
}

const commandOf = (text) => {
    const match = /^[ \t]*([A-Za-z_][\w-]*)/.exec(text)
    return match ? match[1].toLowerCase() : null
}

const BLOCK_HEAD_COMMANDS = new Set(['def', 'loop', 'when', 'as', 'for'])

export function classifyCursor(docText, offset) {
    const text = String(docText ?? '')
    const lines = splitLines(text)
    const at = cursorAt(text, offset)
    const lineText = lines[at.line - 1] ?? ''
    const rows = classify(lines, at.line)
    const role = rows[at.line - 1]?.role ?? ROLE.code
    const scanned = scanString(lineText, at.col)
    const indent = indentOf(lineText)
    const command = commandOf(lineText)
    const doTailDepth = role === ROLE.code && !scanned.comment && scanned.quote === null &&
        /\bdo\s+\S/.test(lineText.slice(0, at.col)) ? 1 : 0
    const depth = depthAbove(rows, at.line, lineText, at.col, role) + doTailDepth
    const base = {
        line: at.line,
        col: at.col,
        indent,
        command,
        subject: null,
        inBlock: depth > 0,
        inInterpolation: scanned.quote !== null && scanned.interp > 0,
    }
    const inert = role !== ROLE.code || scanned.comment || (scanned.quote !== null && scanned.interp === 0)
    if (inert) {
        return Object.freeze({ ...base, kind: 'inert', from: at.lineStart + at.col, to: at.lineStart + at.col, prefix: '' })
    }

    const facet = /([A-Za-z_][\w-]*)\.([A-Za-z_][\w-]*|)$/.exec(lineText.slice(0, at.col))
    if (facet) {
        const dot = lineText.lastIndexOf('.', Math.max(0, at.col - 1))
        if (dot >= 0 && dot < at.col) {
            const from = dot + 1
            return Object.freeze({
                ...base,
                kind: 'facet',
                subject: facet[1],
                from: at.lineStart + from,
                to: at.lineStart + at.col,
                prefix: lineText.slice(from, at.col),
            })
        }
    }

    const before = lineText.slice(0, at.col)
    if (!base.inInterpolation && BLOCK_HEAD_COMMANDS.has(command) && /[ \t]do$/.test(before)) {
        return Object.freeze({
            ...base,
            kind: 'block-open',
            from: at.lineStart + at.col - 2,
            to: at.lineStart + at.col,
            prefix: 'do',
        })
    }

    const head = /^[ \t]*([A-Za-z_][\w-]*)/.exec(lineText)
    const headEnd = head ? head[0].length : -1
    const afterDo = /\bdo\s+$/.test(before)
    const doPrefix = /(?:^|\s)do\s+([A-Za-z_][\w-]*)$/.exec(before)
    const atStart = /^[ \t]*$/.test(before)
    const last = before.trimEnd().slice(-1)
    const operatorTail = '=+-*/^%<>&|~,(['.includes(last)
    const headerTail = /(?:^|\s)(loop|when|for|as)\s+$/.test(before)
    const letNaming = command === 'let' && !before.includes('=')
    const defNaming = command === 'def' && !/\bdo\b/.test(before)
    const fnNaming = (command === 'fn' || command === 'func') &&
        !/[\)\]]/.test(before) &&
        /^[ \t]*(?:fn|func)[ \t]+[^\s\)\]]*(?:[\(\[][^\)\]]*)?$/.test(before)
    const asNaming = command === 'as' && /^[ \t]*as[ \t]+[A-Za-z_][\w-]*$/.test(before)

    if (atStart) {
        return Object.freeze({
            ...base,
            kind: 'statement',
            from: at.lineStart + indent,
            to: at.lineStart + at.col,
            prefix: lineText.slice(indent, at.col),
        })
    }

    if (afterDo || doPrefix) {
        const word = doPrefix ? doPrefix[1] : ''
        return Object.freeze({
            ...base,
            kind: 'statement',
            from: at.lineStart + at.col - word.length,
            to: at.lineStart + at.col,
            prefix: word,
        })
    }

    const expression = base.inInterpolation ||
        (!defNaming && !fnNaming && (operatorTail || headerTail || (headEnd >= 0 && at.col > headEnd && !letNaming && !asNaming)))
    if (expression) {
        let from = at.col
        while (from > 0 && /[\w-]/.test(lineText[from - 1])) from -= 1
        return Object.freeze({
            ...base,
            kind: 'expression',
            from: at.lineStart + from,
            to: at.lineStart + at.col,
            prefix: lineText.slice(from, at.col),
        })
    }

    return Object.freeze({
        ...base,
        kind: 'statement',
        from: at.lineStart + Math.min(indent, at.col),
        to: at.lineStart + at.col,
        prefix: lineText.slice(Math.min(indent, at.col), at.col),
    })
}

const spansLine = (span, line) => Boolean(span) && span.line <= line && line <= span.endLine

const hasErrorAt = (nodes, line) => {
    if (!Array.isArray(nodes)) return false
    for (const node of nodes) {
        if (!node || typeof node !== 'object') continue
        if (node.type === 'Error' && spansLine(node.span, line)) return true
        if (hasErrorAt(node.children, line)) return true
    }
    return false
}

const SCOPE_CACHE = new Map()
const SCOPE_RESULTS = new Map()
let lastParseText = null
let lastParseAst = null

const parseMemo = (text) => {
    if (lastParseText === text) return lastParseAst
    let ast
    if (lastParseText != null && lastParseAst != null) {
        try {
            ast = reparseProgram(text, lastParseText, lastParseAst)
        } catch {
            ast = parseProgram(text)
        }
    } else {
        ast = parseProgram(text)
    }
    lastParseText = text
    lastParseAst = ast
    return ast
}

const rememberScope = (key, ast) => {
    SCOPE_CACHE.delete(key)
    SCOPE_CACHE.set(key, ast)
    if (SCOPE_CACHE.size > 4) SCOPE_CACHE.delete(SCOPE_CACHE.keys().next().value)
    return ast
}

const blankAt = (docText, line) => {
    const lines = splitLines(docText)
    if (!Number.isInteger(line) || line < 1 || line > lines.length) return docText
    lines[line - 1] = ''
    return lines.join('\n')
}

const parseScopeAst = (docText, line) => {
    const key = docText + '\u0000' + line
    const cached = SCOPE_CACHE.get(key)
    if (cached) return rememberScope(key, cached)
    const lines = splitLines(docText)
    try {
        const ast = parseMemo(docText)
        if (!hasErrorAt(ast, line)) return rememberScope(key, ast)
    } catch {}
    if (line >= 1 && line <= lines.length) {
        const blanked = lines.slice()
        blanked[line - 1] = ''
        try {
            return rememberScope(key, parseMemo(blanked.join('\n')))
        } catch {}
    }
    return rememberScope(key, [])
}

const paramsOfDefine = (node) => (node.meta?.args ?? [])
    .map((arg) => typeof arg === 'string' ? arg : arg?.value)
    .filter((name) => typeof name === 'string' && name.length > 0)

const scopeFunction = (node, parser) => {
    const signature = node.children?.[0]?.value
    const body = node.children?.[1]?.value ?? '0'
    if (typeof signature !== 'string') return null
    let name = signature
    let params = []
    try {
        const parsed = parser.extractSignature(parser.parseSignature(signature))
        name = parsed.name
        params = parsed.params
    } catch {
        const match = /^([A-Za-z_][\w-]*)(?:[\(\[]([^\)\]]*)[\)\]])?$/.exec(signature.trim())
        if (!match) return null
        name = match[1]
        params = match[2] ? match[2].split(',').map((part) => part.trim()).filter(Boolean) : []
    }
    return { name, params, signature, body: String(body) }
}

const isPointSource = (source) => {
    if (typeof source !== 'string') return false
    const text = source.trim()
    return text === 'origin' || text.startsWith('(') || text.startsWith('[') || /\.position\b/.test(text)
}

const pointNamesOf = (scope) => {
    const names = (scope.points ?? []).map((row) => row.name)
    return [...new Set([...names, ...(scope.beings ?? [])])]
}

const pointTargetOf = (scope, ambientEntries = []) => {
    const points = scope.points ?? []
    for (let i = points.length - 1; i >= 0; i--) if (points[i]?.name) return points[i].name
    if (ambientEntries.some((entry) => entry?.name === 'pointer')) return 'pointer'
    return null
}

const scanScope = (docText, line) => {
    const cacheKey = docText + '\u0000' + line
    const cached = SCOPE_RESULTS.get(cacheKey)
    if (cached) return cached
    const ast = parseScopeAst(docText, line)
    const parser = new Parser()
    const defs = []
    const fns = []
    const fnDefs = []
    const locals = []
    const beings = []
    const points = []
    const paramFrames = []

    const visit = (nodes, active) => {
        if (!Array.isArray(nodes)) return
        for (const node of nodes) {
            if (!node || typeof node !== 'object') continue
            const span = node.span
            const before = !span || span.line <= line
            const insideBlock = !BLOCK_TYPES.has(node.type) || (span && span.line <= line && line <= span.endLine)
            const usable = active && before && insideBlock
            const definition = active && before

            if (usable && node.type === 'Loop' && node.meta?.visit) {
                locals.push({ name: node.meta.visit, line: span.line, source: 'visit' })
            }
            if (definition && node.type === 'Define') {
                const params = paramsOfDefine(node)
                defs.push({ name: String(node.value ?? ''), params, line: span?.line ?? 0 })
                if (usable) {
                    if (params.length > 0) paramFrames.push(params)
                    for (const param of params) locals.push({ name: param, line: span?.line ?? 0, source: 'param' })
                }
            } else if (usable && (node.type === 'Declaration' || node.type === 'Existence' || node.type === 'Law')) {
                const name = node.type === 'Law'
                    ? (node.meta?.target ?? node.value)
                    : node.value
                const expr = node.meta?.expr ?? null
                if (typeof name === 'string' && name.length > 0) {
                    locals.push({ name, line: span?.line ?? 0, source: expr })
                    const isPoint = node.type === 'Existence'
                        ? /^[A-Za-z_][\w-]*$/.test(name)
                        : node.type === 'Declaration' && isPointSource(expr)
                    if (isPoint) points.push({ name, line: span?.line ?? 0 })
                }
            }

            if (usable && node.type === 'Ambient' && typeof node.value === 'string') beings.push(node.value)
            if (usable && node.type === 'Existence' && /^[A-Za-z_][\w-]*$/.test(String(node.value ?? ''))) beings.push(node.value)

            if (usable && node.type === 'Call' && (node.value === 'fn' || node.value === 'func')) {
                const found = scopeFunction(node, parser)
                if (found) {
                    fns.push({ name: found.name, params: found.params, line: span?.line ?? 0 })
                    fnDefs.push({ ...found, line: span?.line ?? 0 })
                }
            }

            if (BLOCK_TYPES.has(node.type)) visit(node.children, active && insideBlock)
        }
    }

    visit(ast, true)

    const uniq = (rows) => {
        const seen = new Set()
        const out = []
        for (const row of rows) {
            const key = `${row.line}:${row.name}`
            if (seen.has(key)) continue
            seen.add(key)
            out.push(row)
        }
        return out.sort((a, b) => a.line - b.line || a.name.localeCompare(b.name))
    }

    const enclosingParams = []
    const seenParams = new Set()
    for (let i = paramFrames.length - 1; i >= 0; i--) {
        for (const name of paramFrames[i]) {
            if (seenParams.has(name)) continue
            seenParams.add(name)
            enclosingParams.push(name)
        }
    }

    const result = {
        defs: uniq(defs),
        fns: uniq(fns),
        fnDefs: uniq(fnDefs),
        locals: uniq(locals),
        beings: [...new Set(beings)],
        points: uniq(points),
        enclosingParams,
    }
    SCOPE_RESULTS.delete(cacheKey)
    SCOPE_RESULTS.set(cacheKey, result)
    if (SCOPE_RESULTS.size > 4) SCOPE_RESULTS.delete(SCOPE_RESULTS.keys().next().value)
    return result
}

export function collectDocScope(docText, line) {
    const scope = scanScope(docText, line)
    return Object.freeze({
        defs: Object.freeze(scope.defs.map((row) => Object.freeze(row))),
        fns: Object.freeze(scope.fns.map((row) => Object.freeze(row))),
        locals: Object.freeze(scope.locals.map((row) => Object.freeze(row))),
        beings: Object.freeze(scope.beings.slice()),
        enclosingParams: Object.freeze(scope.enclosingParams.slice()),
    })
}

const formatNumber = (value) => {
    if (!Number.isFinite(value)) return String(value)
    const n = Object.is(value, -0) ? 0 : value
    const abs = Math.abs(n)
    if (abs !== 0 && (abs >= 1e7 || abs < 1e-4)) {
        return n.toExponential(4).replace(/\.?0+e/, 'e')
    }
    return String(Number(n.toFixed(4)))
}

const formatValue = (value) => {
    if (typeof value === 'number') return formatNumber(value)
    if (typeof value === 'string') return `'${value}'`
    if (typeof value === 'boolean' || value == null) return String(value)
    if (Array.isArray(value)) return `[${value.map(formatValue).join(', ')}]`
    return JSON.stringify(value)
}

const ambientEntries = (ambients) => Array.isArray(ambients) ? ambients : []

const ambientReadout = (readout, entry) => {
    if (typeof readout !== "function") return readout ?? null
    try {
        return readout(entry)
    } catch {
        return null
    }
}

const ambientXY = (entry) => {
    const p = entry?.position
    if (!Array.isArray(p) || p.length < 2) return 'false'
    return `[${formatValue(p[0])}, ${formatValue(p[1])}]`
}

const ambientFacetReadout = (entry, label) => {
    if (!entry || entry.present !== true) return '= false'
    if (label === 'present') return '= true'
    if (label === 'position') return `= ${ambientXY(entry)}`
    if (label === 'x' || label === 'y' || label === 'z') {
        return `= ${formatValue(entry.position?.[label === 'x' ? 0 : label === 'y' ? 1 : 2])}`
    }
    if (label === 'heading') {
        const heading = headingOf(entry.rotation)
        return heading == null ? null : `= ${formatNumber(heading)}°`
    }
    if (label === 'elevation') {
        const elevation = elevationOf(entry.rotation)
        return elevation == null ? null : `= ${formatNumber(elevation)}°`
    }
    return null
}

const witnessVars = (witness, line, name = null) => {
    const sightings = Array.isArray(witness?.sightings) ? witness.sightings : []
    let best = null
    for (const sighting of sightings) {
        if (!Number.isInteger(sighting.line) || sighting.line > line) continue
        if (!sighting.vars || typeof sighting.vars !== 'object') continue
        if (name !== null && !(name in sighting.vars)) continue
        if (!best || sighting.line > best.line || (sighting.line === best.line && (sighting.seq ?? 0) > (best.seq ?? 0))) {
            best = sighting
        }
    }
    return best ? best.vars : null
}

const makeItem = (item) => Object.freeze({
    label: item.label,
    kind: item.kind,
    role: item.role ?? null,
    section: item.section,
    detail: item.detail ?? '',
    snippet: item.snippet,
    previewText: item.previewText ?? stripSnippet(item.snippet),
    readout: item.readout ?? null,
    boost: item.boost ?? 0,
    icon: item.icon ?? null,
    core: item.core === true,
    opensSlot: item.opensSlot === true,
    isBlock: item.isBlock === true,
    branching: item.branching === true,
    applySpec: item.applySpec ?? null,
    swatch: item.swatch ?? null,
})

const balanceLine = (docText, from, context = null) => {
    const text = String(docText)
    const lineStart = text.lastIndexOf('\n', Math.max(0, from - 1)) + 1
    const found = text.indexOf('\n', from)
    const lineEnd = found < 0 ? text.length : found
    const line = text.slice(lineStart, lineEnd)
    const stack = []
    const interpolation = context?.inInterpolation === true
    let quote = null
    let interp = 0
    let escaped = false
    const close = (ch) => {
        if (stack[stack.length - 1] === ch) stack.pop()
    }
    for (let i = 0; i < line.length; i++) {
        const ch = line[i]
        if (quote !== null) {
            if (escaped) {
                escaped = false
                continue
            }
            if (ch === '\\') {
                escaped = true
                continue
            }
            if (interp > 0) {
                if (ch === '[') {
                    interp += 1
                    stack.push(']')
                } else if (ch === ']') {
                    interp -= 1
                    close(']')
                } else if (ch === '(') stack.push(')')
                else if (ch === ')') close(')')
            } else if (ch === '[' && interpolation) {
                interp = 1
                stack.push(']')
            } else if (ch === quote) {
                quote = null
            }
            continue
        }
        if (ch === "'" || ch === '"' || ch === '`') {
            quote = ch
            continue
        }
        if (ch === '(') stack.push(')')
        else if (ch === '[') stack.push(']')
        else if (ch === ')' || ch === ']') close(ch)
    }
    let suffix = ''
    if (stack.length > 0) suffix += stack.reverse().join('')
    if (quote !== null) suffix += quote
    if (!suffix) return text
    return text.slice(0, lineEnd) + suffix + text.slice(lineEnd)
}

const inlineFnParams = (docText, line, col) => {
    const lines = splitLines(String(docText ?? ''))
    const before = (lines[line - 1] ?? '').slice(0, col)
    const match = /^[ \t]*(?:fn|func)[ \t]+[A-Za-z_][\w-]*[\(\[]([^\)\]]*)[\)\]][ \t]+/.exec(before)
    if (!match) return []
    return match[1].split(',').map((part) => part.trim()).filter((part) => /^[A-Za-z_][\w-]*$/.test(part))
}

const escapeSnippet = (value) => String(value).replace(/[\\$}]/g, '\\$&')

const callSnippet = (name, args) =>
    `${name}(${args.map((arg, i) => `\${${i + 1}:${escapeSnippet(arg)}}`).join(', ')})\${}`

const paramSeedOf = (name) => {
    if (pickMatchingParam('angle', [name])) return '30'
    if (pickMatchingParam('count', [name])) return '5'
    if (pickMatchingParam('duration', [name])) return '1'
    return '50'
}

export function buildCompletions(docText, offset, { witness = null, context = null, ambients = undefined } = {}) {
    context = context ?? classifyCursor(docText, offset)
    if (context.kind === 'inert' || context.kind === 'block-open') return Object.freeze([])

    const scope = scanScope(blankAt(docText, context.line), context.line)
    const parser = new Parser()
    const evaluator = new Evaluator()
    const liveVars = witnessVars(witness, context.line) ?? {}
    const items = []

    const evaluateAny = (expression) => {
        try {
            return evaluator.run(parser.parse(expression), liveVars)
        } catch {
            return undefined
        }
    }

    const evaluate = (expression) => {
        const value = evaluateAny(expression)
        return typeof value === 'number' && Number.isFinite(value) ? value : undefined
    }

    for (const fn of scope.fnDefs) {
        try {
            parser.defineFunction(fn.signature, fn.body, liveVars)
        } catch {}
    }
    evaluator.userFunctions = parser.userspace

    const add = (item) => items.push(makeItem(item))

    const ambientEntriesFor = ambientEntries(ambients)
    const pointTarget = pointTargetOf(scope, ambientEntriesFor)
    const ambientSubject = context.kind === 'facet'
        ? ambientEntriesFor.find(entry => entry.name === context.subject) ?? null
        : null
    if (context.kind === 'facet') {
        const visit = scope.locals.findLast(row => row.name === context.subject)?.source === 'visit'
        for (const [label, detail, boost] of visit ? VISIT_FACETS : FACETS) {
            add({
                label,
                kind: 'facet',
                section: 'Facet',
                detail,
                snippet: label,
                readout: ambientSubject ? ambientFacetReadout(ambientSubject, label) : null,
                boost,
            })
        }
        if (ambientSubject) {
            add({ label: 'present', kind: 'facet', section: 'Facet', detail: 'available', snippet: 'present', readout: ambientFacetReadout(ambientSubject, 'present'), boost: 12 })
            for (const meta of ambientSubject.facetMeta ?? []) {
                add({
                    label: meta.label,
                    kind: 'facet',
                    section: 'Facet',
                    detail: meta.detail ?? '',
                    snippet: meta.label,
                    readout: ambientReadout(meta.readout, ambientSubject),
                    boost: meta.boost ?? 0,
                })
            }
        }
    }

    if (context.kind === 'statement') {
        for (const form of FORM_LIST) {
            if (form.id === 'for') continue
            const isStructural = STRUCTURAL_IDS.has(form.id)
            const required = requiredSlotsOf(form)
            const pointAt = required.findIndex((slot) => slot.kind === 'point')
            const values = pointAt >= 0 && pointTarget
                ? required.map((slot, i) => i === pointAt ? pointTarget : slot.seed)
                : null
            const applySpec = values
                ? insertionOf(form, context.indent, { values, prelude: false })
                : insertionOf(form, context.indent)
            const boost = form.id === 'end'
                ? (context.inBlock ? 35 : -30)
                : (form.core === true ? 15
                    : isStructural ? 10
                    : form.deck === true ? 5 : 0) + (SECTION_BOOST[form.section] ?? 0)
            add({
                label: form.id,
                kind: isStructural ? 'keyword' : 'verb',
                role: form.role ?? null,
                section: form.section,
                detail: form.detail ?? form.gloss,
                snippet: applySpec.snippet ?? applySpec.text,
                previewText: previewTextOf(form, values, values ? { prelude: false } : undefined),
                icon: form.icon ?? null,
                core: form.core === true,
                opensSlot: applySpec.opensSlot,
                isBlock: Boolean(form.wrap),
                branching: form.branching === true,
                applySpec,
                boost,
            })
        }

        for (const def of scope.defs) {
            const hasParams = def.params.length > 0
            const seeds = def.params.map(paramSeedOf)
            const previewText = hasParams ? `${def.name} ${seeds.join(' ')}` : def.name
            const snippet = hasParams
                ? `${def.name} ${seeds.map((s, i) => `\${${i + 1}:${escapeSnippet(s)}}`).join(' ')}\${}`
                : null
            const applySpec = Object.freeze({
                text: previewText,
                cursorOffset: previewText.length,
                opensSlot: false,
                snippet,
            })
            add({
                label: def.name,
                kind: 'def',
                section: 'Defined',
                detail: 'defined walk',
                snippet: snippet ?? previewText,
                previewText,
                opensSlot: false,
                applySpec,
                boost: 30,
            })
        }
    }

    if (context.kind === 'expression') {
        const before = docText.slice(offset - context.col, context.from)
        const call = /^\s*(?:let\s+[\w-]+\s*=\s*)?([A-Za-z_][\w-]*)\s+(?:[\w.-]+\s+)*$/.exec(before)
        if (!context.inInterpolation && call && scope.defs.some(def => def.name === call[1])) {
            for (const { name } of scope.defs) {
                if (scope.beings.includes(name) || parser.isConstant(name) || evaluator.namespace_check(name)) continue
                add({ label: name, kind: 'def', section: 'Defined', detail: 'pass drawing', snippet: name, boost: 30 })
            }
        }
        for (const entry of ambientEntriesFor) {
            const readout = ambientReadout(entry.readout, entry) ?? (entry.delegate ? `= ${entry.delegate} (delegate)`
                : entry.present === true ? `= ${ambientXY(entry)}` : '= false')
            add({
                label: entry.name,
                kind: 'local',
                section: 'Here now',
                detail: entry.detail ?? 'ambient',
                snippet: entry.name,
                readout,
                boost: 35,
            })
        }
        const inColorCommand = COLOR_COMMANDS.has(context.command)
        for (const local of scope.locals) {
            const vars = witnessVars(witness, context.line, local.name)
            const value = vars ? vars[local.name] : undefined
            const swatch = colorSwatchOf(value)
            add({
                label: local.name,
                kind: 'local',
                section: 'Here now',
                detail: local.source === 'param' ? 'parameter' : 'local',
                snippet: local.name,
                readout: value === undefined ? null : `= ${formatValue(value)}`,
                swatch,
                boost: swatch && inColorCommand ? 45 : 40,
            })
        }
        for (const [name, value] of Object.entries(liveVars)) {
            if (scope.locals.some((local) => local.name === name)) continue
            const swatch = colorSwatchOf(value)
            add({
                label: name,
                kind: 'local',
                section: 'Here now',
                detail: 'runtime',
                snippet: name,
                readout: `= ${formatValue(value)}`,
                swatch,
                boost: swatch && inColorCommand ? 45 : 40,
            })
        }

        if (context.command === 'fn' || context.command === 'func') {
            for (const param of inlineFnParams(docText, context.line, context.col)) {
                add({
                    label: param,
                    kind: 'local',
                    section: 'Here now',
                    detail: 'parameter',
                    snippet: param,
                    readout: null,
                    boost: 40,
                })
            }
        }

        if (inColorCommand) {
            for (const word of COLOR_WORDS) {
                add({ label: word, kind: 'color', section: 'Style', detail: 'ink color', snippet: word, swatch: colorSwatchOf(word), boost: 35 })
            }
        }

        const lineBefore = String(docText ?? '').slice(Math.max(0, offset - context.col), offset)
        const pointCommands = FORM_LIST.filter((form) =>
            form.role === 'command' && requiredSlotsOf(form).some((slot) => slot.kind === 'point'))
        if (!context.inInterpolation && /^[ \t]*let[ \t]+[A-Za-z_][\w-]*[ \t]*=[ \t]*[A-Za-z_]*$/.test(lineBefore)) {
            for (const form of pointCommands) {
                const target = pointTarget ?? 'world'
                const previewText = `${form.id} ${target}`
                const snippet = form.id + " ${1:" + escapeSnippet(target) + "}${}"
                add({
                    label: form.id,
                    kind: 'verb',
                    role: form.role,
                    section: form.section,
                    detail: form.detail ?? form.gloss,
                    snippet,
                    previewText,
                    icon: form.icon ?? null,
                    applySpec: Object.freeze({
                        text: previewText,
                        cursorOffset: previewText.length,
                        opensSlot: false,
                        snippet,
                    }),
                    boost: 30,
                })
            }
        }

        for (const builtin of SCALAR_BUILTINS) {
            const seed = MATH_SEEDS[builtin.name] ?? '1'
            const args = seed.split(',').map((part) => part.trim()).filter(Boolean)
            const preview = `${builtin.name}(${args.join(', ')})`
            const snippet = callSnippet(builtin.name, args)
            const applySpec = Object.freeze({
                text: preview,
                cursorOffset: preview.length,
                opensSlot: false,
                snippet,
            })
            const value = evaluate(preview)
            add({
                label: builtin.name,
                kind: 'function',
                section: 'Math',
                detail: 'math builtin',
                snippet,
                previewText: preview,
                applySpec,
                readout: value === undefined ? null : `→ ${formatNumber(value)}`,
                boost: 0,
            })
        }

        for (const name of COLOR_BUILTINS) {
            const seed = COLOR_FN_SEEDS[name] ?? ''
            const args = seed.split(',').map((part) => part.trim()).filter(Boolean)
            const preview = `${name}(${args.join(', ')})`
            const snippet = args.length > 0 ? callSnippet(name, args) : null
            const applySpec = Object.freeze({
                text: preview,
                cursorOffset: preview.length,
                opensSlot: false,
                snippet,
            })
            add({
                label: name,
                kind: 'function',
                section: 'Style',
                detail: 'color mix',
                snippet: snippet ?? preview,
                previewText: preview,
                applySpec,
                readout: null,
                swatch: colorSwatchOf(evaluateAny(preview)),
                boost: inColorCommand ? 32 : -2,
            })
        }

        for (const name of Object.keys(evaluator.constants)) {
            let readout = null
            if (name !== 'random') {
                try {
                    const value = evaluator.constants[name]()
                    if (Number.isFinite(value)) readout = `→ ${formatNumber(value)}`
                } catch {}
            }
            add({ label: name, kind: 'constant', section: 'Math', detail: 'constant', snippet: name, readout, boost: 0 })
        }

        for (const fn of scope.fns) {
            const hasParams = fn.params.length > 0
            const args = fn.params.map(() => '20')
            const preview = hasParams ? `${fn.name}(${args.join(', ')})` : fn.name
            const snippet = hasParams ? callSnippet(fn.name, args) : null
            const applySpec = Object.freeze({
                text: preview,
                cursorOffset: preview.length,
                opensSlot: false,
                snippet,
            })
            const value = evaluate(preview)
            add({
                label: fn.name,
                kind: 'function',
                section: 'Defined',
                detail: 'defined function',
                snippet: snippet ?? preview,
                previewText: preview,
                applySpec,
                readout: value === undefined ? null : `→ ${formatNumber(value)}`,
                boost: 30,
            })
        }
    }

    const byLabel = new Map()
    for (const item of items) {
        const held = byLabel.get(item.label)
        if (!held || item.boost > held.boost) byLabel.set(item.label, item)
    }
    const ordered = [...byLabel.values()].sort((a, b) => b.boost - a.boost || a.label.localeCompare(b.label))
    return Object.freeze(ordered)
}

export function spliceCompletionCandidate(docText, context, item) {
    const text = String(docText ?? '')
    const from = Math.max(0, Math.min(text.length, context.from))
    const to = Math.max(from, Math.min(text.length, context.to))
    const previewBase = String(item.previewText ?? stripSnippet(item.snippet ?? item.label ?? ''))
    const preview = indentLines(previewBase, context.indent)
    const spliced = text.slice(0, from) + preview + text.slice(to)
    const candidateDoc = balanceLine(spliced, from, context)
    const change = candidateDoc === spliced ? Object.freeze({ from, to, insert: preview }) : null
    const startLine = lineNumberAt(candidateDoc, from)
    const endOffset = Math.max(from, from + preview.length - 1)
    const endLine = lineNumberAt(candidateDoc, endOffset)
    const inline = previewBase.startsWith(context.prefix)
    const ghostAnchor = inline
        ? Object.freeze({ from: context.to, to: context.to })
        : Object.freeze({ from: context.from, to: context.to })
    const ghostText = inline ? previewBase.slice(context.prefix.length) : previewBase
    return Object.freeze({
        candidateDoc,
        change,
        focus: Object.freeze({ line: startLine, endLine }),
        ghostAnchor,
        ghostText,
        previewText: previewBase,
        mentionsRandom: /\brandom\b/.test(previewBase),
    })
}

const nextFreshBeing = (beings) => {
    const used = new Set(Array.isArray(beings) ? beings : [])
    for (let code = 65; code <= 90; code++) {
        const name = String.fromCharCode(code)
        if (!used.has(name)) return name
    }
    return 'A1'
}

export function buildBranchCompletions(docText, offset, { ambients = undefined } = {}) {
    const branch = branchSlotAt(docText, offset)
    if (!branch) return null
    const scope = scanScope(blankAt(docText, branch.line), branch.line)
    const items = []
    const add = (item) => items.push(makeItem(item))

    if (branch.command === 'loop') {
        const param = pickMatchingParam('count', scope.enclosingParams)
        if (param) {
            add({
                label: param,
                kind: 'local',
                section: 'Branch',
                detail: 'parameter',
                snippet: param,
                previewText: param,
                boost: 50,
            })
        }
        add({
            label: '5',
            kind: 'branch',
            section: 'Branch',
            detail: 'times',
            snippet: '5',
            previewText: '5',
            boost: 40,
        })
        add({
            label: 'forever',
            kind: 'keyword',
            role: 'control',
            section: 'Branch',
            detail: 'keep going',
            snippet: 'forever',
            previewText: 'forever',
            boost: 30,
        })
        add({
            label: 'until',
            kind: 'keyword',
            role: 'control',
            section: 'Branch',
            detail: 'stop when',
            snippet: 'until ${1:2 > 1}${}',
            previewText: 'until 2 > 1',
            opensSlot: false,
            applySpec: Object.freeze({ text: 'until 2 > 1', cursorOffset: 11, opensSlot: false, snippet: 'until ${1:2 > 1}${}' }),
            boost: 20,
        })
        add({
            label: 'when',
            kind: 'keyword',
            role: 'control',
            section: 'Branch',
            detail: 'while true',
            snippet: 'when ${1:2 > 1}${}',
            previewText: 'when 2 > 1',
            opensSlot: false,
            applySpec: Object.freeze({ text: 'when 2 > 1', cursorOffset: 10, opensSlot: false, snippet: 'when ${1:2 > 1}${}' }),
            boost: 10,
        })
    } else if (branch.command === 'let') {
        const known = pointNamesOf(scope)
        const fresh = nextFreshBeing(known)
        const first = scope.points?.at(-1)?.name ?? scope.beings[0] ?? fresh
        const second = scope.beings.find((name) => name !== first) ?? (first === 'A' ? 'B' : 'A')
        const lawText = `${first}.distance = 50`
        const lawSnippet = `${escapeSnippet(first)}.\${1:distance} = \${2:50}\${}`
        const relText = `distance(${first}, ${second}) = 50`
        const relSnippet = `distance(${escapeSnippet(first)}, ${escapeSnippet(second)}) = \${1:50}\${}`
        add({
            label: fresh,
            kind: 'local',
            section: 'Branch',
            detail: 'new being',
            snippet: fresh,
            previewText: fresh,
            boost: 40,
        })
        add({
            label: 'size =',
            kind: 'branch',
            section: 'Branch',
            detail: 'value',
            snippet: '${1:size} = ${2:50}${}',
            previewText: 'size = 50',
            applySpec: Object.freeze({ text: 'size = 50', cursorOffset: 9, opensSlot: false, snippet: '${1:size} = ${2:50}${}' }),
            boost: 30,
        })
        add({
            label: `${first}.distance =`,
            kind: 'branch',
            section: 'Branch',
            detail: 'being law',
            snippet: lawSnippet,
            previewText: lawText,
            applySpec: Object.freeze({ text: lawText, cursorOffset: lawText.length, opensSlot: false, snippet: lawSnippet }),
            boost: 20,
        })
        add({
            label: `${first}.position =`,
            kind: 'branch',
            section: 'Branch',
            detail: 'being place',
            snippet: `${escapeSnippet(first)}.\${1:position} = \${2:(10, 20)}\${}`,
            previewText: `${first}.position = (10, 20)`,
            applySpec: Object.freeze({
                text: `${first}.position = (10, 20)`,
                cursorOffset: `${first}.position = (10, 20)`.length,
                opensSlot: false,
                snippet: `${escapeSnippet(first)}.\${1:position} = \${2:(10, 20)}\${}`,
            }),
            boost: 15,
        })
        add({
            label: `distance(${first}, ${second}) =`,
            kind: 'branch',
            section: 'Branch',
            detail: 'relation',
            snippet: relSnippet,
            previewText: relText,
            applySpec: Object.freeze({ text: relText, cursorOffset: relText.length, opensSlot: false, snippet: relSnippet }),
            boost: 10,
        })
    } else if (branch.command === 'when') {
        add({
            label: '2 > 1',
            kind: 'branch',
            section: 'Branch',
            detail: 'if true',
            snippet: '2 > 1',
            previewText: '2 > 1',
            boost: 40,
        })
        add({
            label: "'hello'",
            kind: 'branch',
            section: 'Branch',
            detail: 'on shout',
            snippet: "'hello'",
            previewText: "'hello'",
            boost: 30,
        })
        if (scope.beings.length > 0) {
            const expr = `${scope.beings[0]}.distance < 50`
            add({
                label: expr,
                kind: 'local',
                section: 'Branch',
                detail: 'when near',
                snippet: expr,
                previewText: expr,
                boost: 25,
            })
        }
        if (ambientEntries(ambients).some((entry) => entry?.name === 'pointer')) {
            add({
                label: 'pointer.present',
                kind: 'local',
                section: 'Branch',
                detail: 'on canvas',
                snippet: 'pointer.present',
                previewText: 'pointer.present',
                boost: 20,
            })
        }
    } else if (branch.command === 'color') {
        for (const word of COLOR_WORDS) {
            add({
                label: word,
                kind: 'color',
                section: 'Style',
                detail: 'ink color',
                snippet: word,
                previewText: word,
                swatch: colorSwatchOf(word),
                boost: 35,
            })
        }
    }

    if (items.length === 0) return null
    return Object.freeze({
        ...branch,
        items: Object.freeze(items),
    })
}
