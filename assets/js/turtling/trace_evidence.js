import { frameExtent } from './frame.js'
import { worldTransform } from './frame_tree.js'
import { SE3 } from './se3.js'
import { flowPolyline } from './flow.js'
import { recordPlace } from './geometry.js'
import { argumentRange } from './parse.js'
import { tracePoints } from './trace_builder.js'
import { createProvenanceTable } from './provenance.js'

export function walkRunsAt(frame, state, t) {
    const builder = state.traceBuilder
    const runs = builder.materializeRuns()
    const flow = frame.awaitingFlow ?? frame.inFlight
    if (!flow?.trace || !(t > flow.t0)) return runs
    const wt = worldTransform(flow.target ?? frame, t)
    const result = runs.slice()
    const { continuous, fromWorld } = flow.trace
    if (continuous && (state.rebased || !builder.pointCount)) {
        recordPlace(result, fromWorld ?? SE3.apply(wt, flow.q0), false)
    } else if (continuous) {
        result[result.length - 1] = result.at(-1).slice()
    }
    const points = flowPolyline(flow, t)
    for (let i = 1; i < points.length; i++) recordPlace(result, SE3.apply(wt, points[i]), continuous)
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
        if (node.type === 'Call') sites.set(node, { statementSite, children, args: null })
        for (let i = children.length - 1; i >= 0; i--) pending.push(children[i])
    }
    return {
        source, spanTable,
        provenance: createProvenanceTable(),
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
