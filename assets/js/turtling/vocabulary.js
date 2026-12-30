import { classify, ROLE, blockDelta, splitLines } from './parse.js'
import { scopeAtSlot, scopeBefore } from './scope.js'
import { MATH_BUILTINS, COLOR_BUILTINS } from './mafs/tower.js'
import { Evaluator } from './mafs/evaluate.js'
import { compare as compareScalar, finiteScalar } from './mafs/number.js'
import { Multivector, tupleText, valueKey } from './mafs/value.js'
import { Parser } from './mafs/parse.js'
import { elevationOf, headingOf } from './laws/relations.js'
import { FORM_LIST, argumentNames, previewTextOf, insertionOf, branchSlotAt, pickMatchingParam, requiredSlotsOf } from './forms.js'
import { ALL_TRAY_INKS } from './color_ink.js'
import { colorSwatchOf } from './witness.js'

export { collectDocScope } from './scope.js'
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

const example = slots => Object.freeze({
    names: Object.freeze(Object.keys(slots)),
    args: Object.freeze(Object.values(slots)),
})

const CALL_EXAMPLES = Object.freeze({
    sin: example({ 'angle °': '30' }),
    cos: example({ 'angle °': '60' }),
    tan: example({ 'angle °': '45' }),
    asin: example({ ratio: '0.5' }),
    acos: example({ ratio: '0.5' }),
    atan: example({ ratio: '1' }),
    sqrt: example({ number: '16' }),
    log: example({ number: '1' }),
    exp: example({ power: '1' }),
    abs: example({ number: '-3' }),
    atan2: example({ y: '10', x: '10' }),
    dot: example({ u: '[3, 4]', v: '[3, 4]' }),
    cross: example({ u: '[1, 0, 0]', v: '[0, 1, 0]' }),
    act: example({ g: '[1, 0]', v: '[3, 4]' }),
    flip: example({ mirror: '(0, 0)', point: '(3, 4)' }),
    cast: example({ eye: '(0, 0, 10)', point: '(2, 1, 5)' }),
    inverse: example({ g: '[3, 4]' }),
    round: example({ number: '3.7' }),
    mod: example({ dividend: '10', divisor: '3' }),
    mix: example({ from: 'coral', to: 'indigo', amount: '0.5' }),
    rgb: example({ red: '249', green: '112', blue: '102' }),
    rgba: example({ red: '249', green: '112', blue: '102', alpha: '0.6' }),
    hsl: example({ hue: '12', saturation: '92', lightness: '68' }),
    hsla: example({ hue: '12', saturation: '92', lightness: '68', alpha: '0.6' }),
    oklch: example({ lightness: '0.71', chroma: '0.17', hue: '26' }),
    oklcha: example({ lightness: '0.71', chroma: '0.17', hue: '26', alpha: '0.6' }),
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
    let depth = 0
    for (let i = 0; i < at.line - 1; i++) {
        const row = rows[i]
        if (row?.role === ROLE.cellOpen || row?.role === ROLE.cellClose || row?.closesCell) depth = 0
        else if (row?.role === ROLE.code) depth = Math.max(0, depth + blockDelta(row.text))
    }
    return classifyLineCursor(lineText, at, role, depth)
}

export function classifyLineCursor(lineText, at, role, depthAbove) {
    const scanned = scanString(lineText, at.col)
    const indent = indentOf(lineText)
    const command = commandOf(lineText)
    const doTailDepth = role === ROLE.code && !scanned.comment && scanned.quote === null &&
        /\bdo\s+\S/.test(lineText.slice(0, at.col)) ? 1 : 0
    const delta = role === ROLE.code ? blockDelta(lineText.slice(0, at.col)) : 0
    const depth = Math.max(0, depthAbove + delta) + doTailDepth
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
    if (typeof value === 'number' || finiteScalar(value)) return formatNumber(value)
    if (typeof value === 'string') return `'${value}'`
    if (typeof value === 'boolean' || value == null) return String(value)
    if (Array.isArray(value)) return tupleText(value, formatValue)
    if (value instanceof Multivector) return String(value)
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

const witnessKey = value => JSON.stringify(value, valueKey)

const witnessVars = (witness, line, scope) => {
    if (!witness || witness.truncated) return null
    const sightings = Array.isArray(witness.sightings) ? witness.sightings : []
    let vars = null
    let keys = null
    for (const sighting of sightings) {
        if (sighting.line !== line) continue
        if (!sighting.vars || typeof sighting.vars !== 'object') continue
        if (vars === null) {
            vars = { ...sighting.vars }
            keys = new Map()
            for (const name of Object.keys(vars)) keys.set(name, witnessKey(vars[name]))
            continue
        }
        for (const name of Object.keys(vars)) {
            if (!Object.hasOwn(sighting.vars, name) || witnessKey(sighting.vars[name]) !== keys.get(name)) {
                delete vars[name]
            }
        }
    }
    if (!vars) return null
    for (const local of scope.locals) {
        if (local.kind !== 'local' && line <= local.line) delete vars[local.name]
    }
    return vars
}

const makeItem = (item) => Object.freeze({
    label: item.label,
    kind: item.kind,
    role: item.role ?? null,
    section: item.section,
    detail: item.detail ?? '',
    param: item.param ?? null,
    ...(item.arguments?.length ? { arguments: item.arguments } : {}),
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


const escapeSnippet = (value) => String(value).replace(/[\\$}]/g, '\\$&')

const callSnippet = (name, args) =>
    `${name}(${args.map((arg, i) => `\${${i + 1}:${escapeSnippet(arg)}}`).join(', ')})\${}`

const paramSeedOf = (name) => {
    if (pickMatchingParam('angle', [name])) return '30'
    if (pickMatchingParam('count', [name])) return '5'
    if (pickMatchingParam('duration', [name])) return '1'
    return '50'
}

export function previewReadout(item) {
    if (item.readout != null || item.kind !== 'function' || item.section !== 'Math') return item.readout ?? null
    try {
        const value = new Evaluator().run(new Parser().parse(item.previewText), {})
        return finiteScalar(value) ? '→ ' + formatNumber(value) : null
    } catch { return null }
}


export function buildCompletions(docText, offset, {
    witness = null, context = null, ambients, readouts = true, site = null,
} = {}) {
    context = context ?? classifyCursor(docText, offset)
    if (context.kind === 'inert' || context.kind === 'block-open') return Object.freeze([])

    const lineBefore = site ? site.line.lineText.slice(0, context.col) : docText.slice(offset - context.col, offset)
    const scope = scopeAtSlot(docText, context, lineBefore, site?.surroundings)
    const parser = new Parser()
    const evaluator = new Evaluator()
    const liveVars = witnessVars(witness, context.line, scope) ?? {}
    const items = []

    const evaluateAny = (expression) => {
        if (!readouts) return undefined
        try {
            return evaluator.run(parser.parse(expression), liveVars)
        } catch {
            return undefined
        }
    }

    const evaluate = (expression) => {
        const value = evaluateAny(expression)
        return finiteScalar(value) ? value : undefined
    }

    for (const fn of readouts ? scope.fnDefs : []) {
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
        const visit = scope.locals.some(row => row.name === context.subject && row.kind === 'visit')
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
            const pointAt = pointTarget ? required.findIndex(slot => slot.kind === 'point') : -1
            const param = !form.branching && required.length === 1
                ? pickMatchingParam(required[0].kind, scope.enclosingParams) : null
            const values = pointAt >= 0
                ? required.map((slot, i) => i === pointAt ? pointTarget : slot.seed)
                : param ? [param] : null
            const options = { values, prelude: pointAt < 0 }
            const applySpec = insertionOf(form, context.indent, options)
            const boost = form.id === 'end'
                ? (context.inBlock ? 35 : -30)
                : (form.core === true ? 15
                    : isStructural ? 10
                    : form.deck === true ? 5 : 0) + (SECTION_BOOST[form.section] ?? 0)
            add({
                label: form.id,
                arguments: form.prelude && pointAt < 0 ? null : argumentNames(form),
                kind: isStructural ? 'keyword' : 'verb',
                role: form.role ?? null,
                section: form.section,
                detail: form.detail ?? form.gloss,
                param,
                snippet: applySpec.snippet ?? applySpec.text,
                previewText: previewTextOf(form, values, options),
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
                arguments: def.params,
                kind: 'def',
                section: 'Defined',
                detail: 'your own command',
                snippet: snippet ?? previewText,
                previewText,
                opensSlot: false,
                applySpec,
                boost: 30,
            })
        }
    }

    if (context.kind === 'expression') {
        const before = lineBefore.slice(0, lineBefore.length - context.prefix.length)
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
            const value = Object.hasOwn(liveVars, local.name) ? liveVars[local.name] : undefined
            const swatch = colorSwatchOf(value)
            add({
                label: local.name,
                kind: 'local',
                section: 'Here now',
                detail: local.kind === 'parameter' ? 'parameter' : 'local',
                snippet: local.name,
                readout: value === undefined ? null : `= ${formatValue(value)}`,
                swatch,
                boost: swatch && inColorCommand ? 45 : 40,
            })
        }
        if (scope.inLoop && !scope.locals.some(local => local.name === 'count')) {
            add({ label: 'count', kind: 'local', section: 'Here now', detail: 'loop index · 0, 1, 2, …', snippet: 'count', boost: 35 })
        }
        for (const [name, value] of Object.entries(liveVars)) {
            if (name === 'count' && scope.inLoop) continue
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


        if (inColorCommand) {
            for (const word of COLOR_WORDS) {
                add({ label: word, kind: 'color', section: 'Style', detail: 'ink color', snippet: word, swatch: colorSwatchOf(word), boost: 35 })
            }
        }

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

        for (const builtin of MATH_BUILTINS) {
            const { args, names } = CALL_EXAMPLES[builtin.name]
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
                arguments: names,
                kind: 'function',
                section: 'Math',
                detail: 'math builtin',
                snippet,
                previewText: preview,
                applySpec,
                readout: value === undefined ? null : `→ ${formatValue(value)}`,
                boost: builtin.fn ? 0 : -1,
            })
        }

        for (const name of COLOR_BUILTINS) {
            const { args, names } = CALL_EXAMPLES[name]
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
                arguments: names,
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
            if (readouts && name !== 'random') {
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
                arguments: fn.params,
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

    for (const { name, type } of scope.inherited) {
        if (type === 'def' ? context.kind === 'statement' : context.kind === 'expression') {
            add({ label: name, kind: type, role: 'spelling', section: 'Defined', detail: 'from above', snippet: name, boost: 5 })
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

const isPredicate = source => {
    if (!/[<>=!&|]/.test(source)) return false
    try {
        const expr = new Parser().parse(source)
        return expr.type === 'operator' && /^(?:[<>]=?|[!=]=|[&|])$/.test(expr.value)
    } catch { return false }
}

const liveNames = getBeings => (getBeings?.() ?? [])
    .map(being => being.name ?? being)
    .filter(name => typeof name === 'string' && /^[A-Za-z_][\w-]*$/.test(name))

const addConditions = (add, scope, { ambients, getBeings, readVars }) => {
    let rank = 50
    const offer = (label, detail, extra) => add({
        label, detail, kind: 'branch', section: 'Branch', snippet: label, boost: rank--, ...extra,
    })
    const truth = value => value == null ? null : `= ${Boolean(value)}`
    const compare = (left, threshold, readout) => {
        const text = left + threshold
        offer(text, 'if true', { readout, applySpec: { text, cursorOffset: text.length, selectFrom: left.length } })
    }
    const pointer = ambients.find(entry => entry?.name === 'pointer')
    if (pointer) offer('pointer.present', 'on canvas', { readout: truth(pointer.present) })
    const nearby = new Set([...scope.points.map(point => point.name).reverse(), ...liveNames(getBeings)])
    nearby.delete(scope.self)
    for (const name of [...nearby].slice(0, 2)) compare(`${name}.distance < `, 50)

    const vars = scope.locals.length ? readVars() : null
    let comparisons = 0
    for (const { name, source, kind } of [...scope.locals].reverse()) {
        if (!source || !/^[A-Za-z_][\w-]*$/.test(name)) continue
        const value = vars?.[name]
        if (typeof value === 'boolean' || isPredicate(source)) {
            offer(name, 'if true', { readout: truth(value) })
        } else if (finiteScalar(value) || Number.isFinite(Number(source)) || kind === 'parameter') {
            compare(`${name} > `, 10, finiteScalar(value) ? truth(compareScalar(value, 10) > 0) : null)
        } else continue
        if (++comparisons === 2) break
    }
    if (!pointer && !nearby.size && !comparisons && !scope.shouts.length) compare('2 > ', 1)
    for (const topic of scope.shouts.length ? scope.shouts : ["'hello'"]) {
        offer(topic, 'on shout', { branching: true })
    }
}

export function propertyChoices({ slot, filled, prefix }) {
    const used = new Set(filled.slice(1))
    const query = prefix.toLowerCase()
    return slot.variadic.filter(name => !used.has(name) && name.toLowerCase().startsWith(query))
}

const slotChoices = (branch, scope, getBeings) => {
    const { slot, filled } = branch
    if (slot.variadic) return propertyChoices(branch)
    const used = new Set(filled.slice(1))
    if (slot.kind === 'target') {
        const names = new Set([...scope.beings, ...liveNames(getBeings), 'world'])
        names.delete(filled[0])
        for (const name of used) names.delete(name)
        return [...names].filter(name => /^[A-Za-z_][\w-]*$/.test(name))
    }
    return [slot.seed].filter(name => !used.has(name))
}

export function buildBranchCompletions(docText, offset, {
    branch = branchSlotAt(docText, offset), ambients, getBeings, getWitness, site = null,
} = {}) {
    if (!branch || branch.needsLeadingSpace) return null
    const condition = branch.command === 'when' && !branch.optional
    const local = branch.optional && branch.slot.kind !== 'target'
    const scope = local ? null : scopeBefore(docText, branch.line, site?.surroundings)
    const items = []
    const prefix = branch.prefix.toLowerCase()
    const add = item => {
        if (item.label.toLowerCase().startsWith(prefix)) items.push(makeItem(item))
    }

    if (branch.optional) {
        for (const label of slotChoices(branch, scope, getBeings)) {
            add({ label, kind: 'local', previewText: label })
        }
    } else if (branch.command === 'loop') {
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
        const other = scope.beings.find(name => name !== first)
        const second = other ?? (first === 'A' ? 'B' : 'A')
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
        if (other) {
            const text = `${first}.facing = ${other}`
            const snippet = `${escapeSnippet(first)}.facing = \${1:${escapeSnippet(other)}}\${}`
            add({
                label: `${first}.facing =`, kind: 'branch', section: 'Branch',
                detail: 'keep facing a place', previewText: text, snippet,
                applySpec: Object.freeze({ text, cursorOffset: text.length, opensSlot: false, snippet }),
                boost: 12,
            })
            const tilt = `tilt(${first}, ${other})`
            const angle = `${tilt} = 60`
            const edit = `tilt(${escapeSnippet(first)}, ${escapeSnippet(other)}) = \${1:60}\${}`
            add({
                label: `${tilt} =`, kind: 'branch', section: 'Branch',
                detail: 'angle to a moving axis', previewText: angle, snippet: edit,
                applySpec: Object.freeze({ text: angle, cursorOffset: angle.length, opensSlot: false, snippet: edit }),
                boost: 11,
            })
        }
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
    } else if (condition) {
        addConditions(add, scope, {
            ambients: ambientEntries(ambients), getBeings,
            readVars: () => {
                if (!getWitness) return null
                const text = docText.toString()
                const trial = text.slice(0, branch.from) + '0' + text.slice(branch.to)
                return witnessVars(getWitness(trial), branch.line, scope)
            },
        })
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
