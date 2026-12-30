import { frameExtent } from './frame.js'
import { metaRootFrame, worldTransform } from './frame_tree.js'
import { paperPassage } from './paper_passage.js'
import { unavailable } from './trace_passage.js'
import { SE3 } from './se3.js'
import { flowPassage } from './flow.js'
import { recordPlace } from './geometry.js'
import { argumentRange } from './parse.js'
import { tracePoints, recordAcceptedSegment } from './trace_builder.js'
import { createProvenanceTable } from './provenance.js'

function worldWalk(target, passage, state) {
    const { flow, tEnd: t } = passage
    const { continuous, fromWorld } = flow.trace
    const projection = continuous && paperPassage(flow, { target, paper: metaRootFrame(target) }, t)
    let runs
    if (projection === unavailable) return { runs: [], continuous: false, start: true }
    if (projection) {
        const { path } = projection
        runs = path.events.filter(e => e.kind === 'stroke').map(e => e.points)
        if (!runs.length) runs.push([path.from])
    } else {
        const wt = worldTransform(target, t)
        const points = passage.points.map(p => SE3.apply(wt, p))
        if (fromWorld) points[0] = fromWorld
        runs = [points]
    }
    const last = state.traceBuilder.lastPoint
    const start = state.rebased || !last || runs[0][0].some((x, i) => Math.abs(x - last[i]) > 1e-9)
    return { runs, continuous, start }
}

export function recordFlowTrace(state, target, passage) {
    if (!passage.flow.trace || !state?.traceBuilder) return null
    const first = state.traceBuilder.pointCount
    const { runs, continuous, start } = worldWalk(target, passage, state)
    if (start) state.rebased = true
    for (const [i, points] of runs.entries()) {
        if (i) state.rebased = true
        for (let j = 1; j < points.length; j++) recordAcceptedSegment(state, points[j - 1], points[j], continuous)
    }
    return state.traceBuilder.coverage(first)
}

export function walkRunsAt(frame, state, t) {
    const builder = state.traceBuilder
    const runs = builder.materializeRuns()
    const flow = frame.awaitingFlow ?? frame.inFlight
    if (!flow?.trace || !(t > flow.t0)) return runs
    const walk = worldWalk(flow.target ?? frame, flowPassage(flow, t), state)
    const result = runs.slice()
    for (const [i, points] of walk.runs.entries()) {
        if (walk.continuous && (i || walk.start)) recordPlace(result, points[0], false)
        else if (walk.continuous) result[result.length - 1] = result.at(-1).slice()
        for (let j = 1; j < points.length; j++) recordPlace(result, points[j], walk.continuous)
    }
    return result
}

export function sourceAdmission(ast, basis) {
    if (typeof basis?.docId !== 'string' || !(typeof basis.sourceRev === 'string' || Number.isSafeInteger(basis.sourceRev))) return null
    const source = Object.freeze({ docId: basis.docId, sourceRev: basis.sourceRev })
    const spanTable = new WeakMap(), sites = new WeakMap(), pending = [...ast].reverse()
    let nextSite = 0
    while (pending.length) {
        const node = pending.pop()
        if (!node || typeof node !== 'object' || spanTable.has(node)) continue
        const statementSite = nextSite++
        const s = node.span
        spanTable.set(node, s ? Object.freeze({ line: s.line, endLine: s.endLine }) : null)
        const children = node.children ?? []
        if (node.type === 'Call' || node.type === 'Define')
            sites.set(node, { statementSite, children: node.type === 'Define' ? node.meta.args : children, args: null })
        else if (node.type === 'Declaration' || node.type === 'Law' || (node.type === 'When' && !node.meta?.event) ||
            (node.type === 'Loop' && node.value))
            sites.set(node, { statementSite, children: [node], args: null })
        for (let i = children.length - 1; i >= 0; i--) pending.push(children[i])
    }
    return {
        source, spanTable,
        provenance: createProvenanceTable(),
        labelCount: 0,
        argumentSite: (node, index) => {
            if (!Number.isSafeInteger(index)) return null
            const site = sites.get(node)
            if (!site) return null
            site.args ??= site.children.map((_, slot) => {
                const range = argumentRange(ast, node, slot)
                return range ? Object.freeze({ source, statementSite: site.statementSite, slot: Object.freeze(['argument', slot]), range }) : null
            })
            return site.args[index] ?? null
        },
    }
}

const occurrences = new WeakMap()

export const readAcceptedOccurrences = traceRoot => occurrences.get(traceRoot) ?? null

export function resolveOccurrenceSegment(traceRoot, reading, seq) {
    if (!reading || readAcceptedOccurrences(traceRoot) !== reading || !Number.isSafeInteger(seq)) return null
    const entry = reading.entries[seq]
    if (!entry || entry.endpointIndex < 1 || entry.endpointIndex >= traceRoot.pointCount) return null
    const points = tracePoints(traceRoot, entry.endpointIndex - 1)
    const from = points.next().value, to = points.next().value
    return from && to?.cont === 1 ? Object.freeze({ from: from.pt, to: to.pt }) : null
}

function bindEvidence(root, snapshot) {
    if (snapshot) occurrences.set(root, Object.freeze({ ...snapshot }))
    return root
}

const deliver = (fn, value) => { try { fn?.(value) } catch {} }

export function traceEvidence(onCut, onBatch) {
    const installed = new Map(), staged = new Map(), subscribers = new Map()
    let cuts = [], seq = 0, depth = 0, delivering = false
    function flush() {
        if (depth || delivering) return
        delivering = true
        try {
            while (staged.size || cuts.length) {
                const changes = [...staged], diagnostics = cuts
                staged.clear()
                cuts = []
                const listeners = []
                if (changes.length) {
                    seq++
                    for (const [key, data] of changes) {
                        const value = data ? bindEvidence(Object.freeze({ ...data, commitSeq: seq }), occurrences.get(data)) : null
                        if (value) installed.set(key, value)
                        else installed.delete(key)
                        const list = subscribers.get(key)
                        if (list) listeners.push({ list, value, callbacks: [...list] })
                    }
                }
                for (const cut of diagnostics) deliver(onCut, cut)
                if (changes.length) deliver(onBatch, { commitSeq: seq, subjectsVisited: changes.length })
                for (const { list, value, callbacks } of listeners) {
                    for (const fn of callbacks) if (list.has(fn)) deliver(fn, value)
                }
            }
        } finally { delivering = false }
    }
    return {
        cut(frame) {
            const key = frame._traceKey
            const state = frame.batch ?? frame.actorState
            if (!state?.traceBuilder || (key == null && !onCut)) return
            const data = state.traceBuilder.seal(frameExtent(frame))
            const executionTruncated = Boolean(state.truncated || frame.executionTruncated)
            if (data === frame._stagedRoot && executionTruncated === frame._stagedTruncated) return
            frame._stagedRoot = data
            frame._stagedTruncated = executionTruncated
            const value = bindEvidence(Object.freeze({
                ...data, executionTruncated, basis: 'scheduler-embedding', frameId: frame.id,
                runIncarnation: frame.runIncarnation, source: state.sourceAdmission?.source ?? null,
            }), state.fwOccurrences?.seal())
            if (key != null) staged.set(key, value)
            if (onCut) cuts.push(value)
            flush()
        },
        retire(frame) {
            const key = frame._traceKey
            if (key == null) return
            const current = staged.has(key) ? staged.get(key) : installed.get(key)
            if (!current || current.frameId !== frame.id || current.runIncarnation !== frame.runIncarnation) return
            if (installed.has(key)) staged.set(key, null)
            else staged.delete(key)
            flush()
        },
        batch(fn) {
            depth++
            try { return fn() } finally { depth--; flush() }
        },
        read(path) { return installed.get(JSON.stringify(path)) ?? null },
        subscribe(path, fn) {
            const key = JSON.stringify(path)
            let list = subscribers.get(key)
            if (!list) subscribers.set(key, list = new Set())
            list.add(fn)
            deliver(fn, installed.get(key) ?? null)
            return () => { list.delete(fn); if (!list.size && subscribers.get(key) === list) subscribers.delete(key) }
        },
    }
}
