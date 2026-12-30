import { classifyLine, END, feedsVocabulary, HEADLINE, PLACE, ROLE, splitLines, statementHeads } from './parse.js'
import { Parser } from './mafs/parse.js'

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
    return { name, params: Object.freeze(params), signature, body: String(body) }
}

const isPointSource = (source) => {
    if (typeof source !== 'string') return false
    const text = source.trim()
    return text === 'origin' || text.startsWith('(') || text.startsWith('[') || /\.position\b/.test(text)
}

const authoredCalls = new Set(['fn', 'func', 'shout'])
const fragments = new WeakMap()
const documents = new WeakMap()
const surroundings = new WeakMap()

function fragment(doc, place) {
    const variants = fragments.get(doc) ?? []
    if (variants[place]) return variants[place]
    let next = place
    let program = false
    const rows = []
    if (doc.children) {
        let offset = 0
        for (const child of doc.children) {
            const part = fragment(child, next)
            for (const { line, head } of part.rows) rows.push({ line: offset + line, head })
            offset += child.lines
            next = part.next
            program ||= part.program
        }
    } else {
        for (let line = 1; line <= doc.lines; line++) {
            const { text } = doc.line(line)
            const step = classifyLine(next, text)
            if (step.role === ROLE.code) {
                const { hasCode, heads } = statementHeads(text, authoredCalls)
                if (next === PLACE.out && hasCode) program = true
                for (const head of heads) rows.push({ line, head })
            } else if (step.role === ROLE.cellOpen) {
                rows.push({ line, head: 'cell' })
            } else if (step.role === ROLE.cellClose || next === PLACE.cell && step.role === ROLE.meadowClose) {
                rows.push({ line, head: 'resume' })
            } else if (step.role === ROLE.headline) {
                rows.push({ line, head: { depth: HEADLINE.exec(text)[1].length } })
            }
            next = step.next
        }
    }
    const result = { next, rows, program }
    variants[place] = result
    fragments.set(doc, variants)
    return result
}

const region = (path, start = 1) => ({ path, start, frame: null, bindings: null, topics: [], exports: [] })

function index(doc) {
    const known = documents.get(doc)
    if (known) return known
    const { rows, program } = fragment(doc, PLACE.out)
    const bare = region(null)
    const cells = [], path = [], cuts = []
    let here = bare
    const save = (line, closing = false) => cuts.push({ line, here, bindings: here.bindings, closing })
    save(0)
    const parser = new Parser()
    for (const { line, head } of rows) {
        if (head.depth) {
            while (path.length && path.at(-1).depth >= head.depth) path.pop()
            path.push({ depth: head.depth })
            continue
        }
        if (head === 'cell' || head === 'resume') {
            if (here.frame) {
                here.bindings = here.frame.checkpoint
                here.frame = null
            }
            here = head === 'cell' ? region(path.slice(), line + 1) : bare
            if (here !== bare) cells.push(here)
        } else if (head === END) {
            if (!here.frame) continue
            const { parent, saved, definition } = here.frame
            here.frame = parent
            here.bindings = saved
            if (definition && !parent) here.exports.push(definition)
        } else if (head.type === 'Call' && head.value === 'shout') {
            const topic = head.children?.[0]?.value
            if (typeof topic === 'string' && /^(['"])[^\[\]\\]+\1$/.test(topic)) here.topics.push({ line, topic })
            continue
        } else {
            const bind = fact => { here.bindings = { fact, line, previous: here.bindings } }
            if (head.type === 'Call') {
                const fn = scopeFunction(head, parser)
                if (!fn) continue
                const fact = { type: 'function', ...fn }
                bind(fact)
                if (!here.frame) here.exports.push(fact)
            } else if (['Define', 'When', 'Loop', 'Ambient'].includes(head.type)) {
                const params = head.type === 'Define' ? Object.freeze(paramsOfDefine(head)) : null
                const definition = params && { type: 'def', name: head.value, params }
                const checkpoint = here.frame ? here.frame.checkpoint : here.bindings
                if (definition) bind(definition)
                here.frame = { parent: here.frame, saved: here.bindings, definition, checkpoint }
                if (head.type === 'Loop' || definition) bind({ type: 'iteration', active: !definition })
                if (params?.length) bind({ type: 'params', params })
                if (head.type === 'Ambient') bind({ type: 'being', name: head.value })
                if (head.meta?.visit) bind({ type: 'local', name: head.meta.visit, source: 'visit', kind: 'visit' })
                if (head.meta?.binding) bind({ type: 'local', name: head.meta.binding, source: 'message', kind: 'message' })
            } else {
                const name = head.meta?.target ?? head.value
                const source = head.meta?.expr ?? null
                const being = head.type === 'Existence' && /^[A-Za-z_][\w-]*$/.test(name)
                const point = being || head.type === 'Declaration' && isPointSource(source)
                if (name) bind({ type: 'local', name, source, being, point })
            }
        }
        save(line, head === END)
    }
    const result = { cuts, cells, program, bare }
    documents.set(doc, result)
    return result
}

function readScope(doc, line, inclusive) {
    const { cuts, cells, program, bare } = index(doc)
    let lo = 0, hi = cuts.length
    const limit = inclusive ? line : line - 1
    while (lo + 1 < hi) {
        const mid = (lo + hi) >>> 1
        if (cuts[mid].line <= limit) lo = mid
        else hi = mid
    }
    while (lo && inclusive && cuts[lo].line === line && cuts[lo].closing) lo--
    const { here, bindings } = cuts[lo]
    const defs = [], fns = [], fnDefs = [], locals = [], points = []
    const beings = new Set(), params = new Set(), topics = new Map()
    let self = null
    let inLoop = false
    const chain = []
    for (let at = bindings; at; at = at.previous) {
        if (at.fact.type === 'params') for (const name of at.fact.params) params.add(name)
        chain.push(at)
    }
    const visible = new Map()
    const local = (name, at, source, kind) => {
        const row = { name, line: at, source }
        if (inclusive) locals.push(row)
        else visible.set(name, { ...row, kind })
    }
    for (const { fact, line: at } of chain.reverse()) {
        const { type, name, params, source } = fact
        if (type === 'iteration') inLoop = fact.active
        if (type === 'def') defs.push({ name, params, line: at })
        if (type === 'function') {
            fns.push({ name, params, line: at })
            fnDefs.push({ ...fact, line: at })
        }
        if (type === 'params') {
            for (const name of params) local(name, at, 'param', 'parameter')
        }
        if (type === 'being') self = name
        if (type === 'being' || fact.being) beings.add(name)
        if (fact.point) points.push({ name, line: at })
        if (type === 'local' && (fact.kind !== 'message' || at < line)) local(name, at, source, fact.kind ?? 'local')
    }
    if (!inclusive) for (const row of visible.values()) locals.push(row)
    for (const row of here.topics) {
        if (row.line !== line || inclusive) topics.set(row.topic.slice(1, -1), row.topic)
    }
    const inherited = []
    if (here !== bare) {
        for (const source of program ? [bare] : cells) {
            if (source === here) break
            if (program || feedsVocabulary(source.path, here.path)) {
                for (const { name, type } of source.exports) inherited.push({ name, type })
            }
        }
    }
    const freeze = rows => Object.freeze(rows.map(Object.freeze))
    return Object.freeze({
        defs: freeze(defs), fns: freeze(fns), fnDefs: freeze(fnDefs),
        start: here.start, locals: freeze(locals), points: freeze(points), self, inherited: freeze(inherited),
        beings: Object.freeze([...beings]), shouts: Object.freeze([...topics.values()]),
        inLoop, enclosingParams: Object.freeze([...params]),
    })
}

export function scopeAtSlot(doc, context, before, key) {
    const scope = scopeBefore(doc, context.line, key)
    if (context.kind !== 'expression' || !['fn', 'func'].includes(context.command)) return scope
    const signature = /^[ \t]*(?:fn|func)[ \t]+([A-Za-z_][\w-]*(?:\([^)]*\)|\[[^\]]*\]))[ \t]+/.exec(before)
    if (!signature) return scope
    const parser = new Parser()
    let params
    try {
        params = parser.extractSignature(parser.parseSignature(signature[1])).params
    } catch { return scope }
    const locals = new Map(scope.locals.map(row => [row.name, row]))
    for (const name of params) {
        locals.set(name, Object.freeze({ name, line: context.line, source: 'param', kind: 'parameter' }))
    }
    return Object.freeze({ ...scope, locals: Object.freeze([...locals.values()]) })
}

export function scopeBefore(doc, line, key) {
    const known = key && surroundings.get(key)
    if (known) return known
    const scope = readScope(asDocument(doc), line, false)
    if (key) surroundings.set(key, scope)
    return scope
}

function asDocument(source) {
    if (typeof source?.line === 'function') return source
    const lines = splitLines(source)
    return { lines: lines.length, line: n => ({ text: lines[n - 1] }) }
}

export function collectDocScope(doc, line) {
    const { defs, fns, locals, beings, enclosingParams } = readScope(asDocument(doc), line, true)
    return Object.freeze({ defs, fns, locals, beings, enclosingParams })
}
