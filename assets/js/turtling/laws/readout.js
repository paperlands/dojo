import { sameValue as same } from '../mafs/tower.js'
export { same }

const exposeQuestion = (q) => (q && q.deferredQuestion ? q[0] : q)

const isKeyed = (spec) => typeof spec === "function" ? false : (spec != null && typeof spec === "object" && typeof spec.capture === "function" && typeof spec.build === "function")
const projectable = node => !node.build && !node.capture
const isCaptured = spec => typeof spec === 'object' && spec != null &&
    typeof spec.capture === 'function' && typeof spec.compute === 'function'

const cycleError = () => {
    const error = new Error("a definition stands on itself — its answer depends on its own value")
    error.cycle = true
    return error
}

export function createReadouts({ permits = () => true } = {}) {
    const nodes = new Map()
    const bySource = new Map()
    const watchers = new Set()

    const releaseWatchers = new Set()

    const producers = new Map()
    let seq = 0
    let recomputes = 0
    let drains = 0
    let builds = 0

    let epoch = 0
    let active = null
    let anyRefused = false
    let structureGen = 0
    let prevStructureGen = -1
    let prevSize = -1
    let cachedCycle = null
    let cachedInvalid = null

    const work = (node, permitsScope = permits) => node.build && node.pending && !node.cycled &&
        (node.scope == null || permitsScope(node.scope))

    const announce = (change) => {
        const drives = nodes.get(change.id)?.drives
        const event = drives ? { ...change, drives } : change
        const failures = []
        for (const fn of [...watchers]) {
            try { fn(event) } catch (error) { failures.push(error) }
        }
        return failures
    }

    const raise = (failures) => {
        if (failures.length === 1) throw failures[0]
        if (failures.length > 1) throw new AggregateError(failures, 'readout subscribers failed')
    }

    const stateOf = node => {
        if (!active?.overlay || (!active.force && node.attemptedEpoch === epoch)) return node
        let state = active.overlay.get(node)
        if (!state) {
            state = { attemptedEpoch: -1, answer: node.answer }
            active.overlay.set(node, state)
        }
        return state
    }

    const reading = () => {
        if (!active) return null
        if (!active.path.length) return active.probe
        const node = nodes.get(active.path[active.path.length - 1])
        return node && active.overlay ? active.overlay.get(node) ?? node : node
    }
    const evaluation = () => ({ snapshot: undefined, changed: [], path: [], stack: new Set(), cycle: new Set(), collect: false })

    const coherent = state => {
        const check = active.snapshot?.coherentPose
        if (check) for (const frame of state.frames.keys()) if (!check(frame)) return false
        return true
    }

    const ensureScalar = (node) => {
        const state = stateOf(node)
        if (state.attemptedEpoch === epoch) return

        state.deps = new Set()
        state.frames = new Map()
        active.path.push(node.id)
        active.stack.add(node.id)

        let value, blocked = null
        try {
            if (node.capture) {
                const renewal = active.collect && !active.probe && node.projection?.current?.() === false ? {} : null
                const question = node.capture(active.snapshot, renewal)
                const ready = !active.probe && coherent(state)
                if (!ready || (state.hasRequested && same(state.requested, question))) {
                    value = state.answer
                } else {

                    state.deps = new Set()
                    state.frames = new Map()
                    const answer = node.compute(active.snapshot)

                    if (answer.error && (answer.error.blocked || !active.collect)) throw answer.error
                    state.requested = answer.question
                    state.hasRequested = true
                    state.answer = answer.value
                    value = state.answer
                }
                if (ready && renewal?.projection !== undefined) state.projection = renewal.projection
            } else {
                value = (active.probe ? (node.compute.capture ?? node.compute) : node.compute)(active.snapshot)
                if (!coherent(state)) value = state.value
            }
        }
        catch (error) {

            if (!active.collect) throw error
            if (error?.blocked) blocked = error
        }
        finally { active.path.pop(); active.stack.delete(node.id) }

        const previous = state.value
        state.attemptedEpoch = epoch
        state.blockedCause = blocked
        state.value = blocked ? undefined : value
        if (!same(previous, state.value)) active.changed.push({ id: node.id, source: node.source, value: state.value })
    }

    const empty = new Set()
    const done = { done: true, value: undefined }
    const nextEdge = (frame) => {
        while (true) {
            if (frame.it === null) {
                if (frame.phase === 0) { frame.it = frame.s0.values(); frame.phase = 1 }
                else if (frame.phase === 1 && frame.s1 !== null) { frame.it = frame.s1.keys(); frame.phase = 2 }
                else return done
            }
            const step = frame.it.next()
            if (!step.done) return step
            frame.it = null
        }
    }

    const findCycles = (ctx) => {
        const index = new Map(), low = new Map(), onStack = new Set(), scc = []
        let counter = 0

        const open = (v, call) => {
            index.set(v, counter); low.set(v, counter); counter++
            scc.push(v); onStack.add(v)
            const node = nodes.get(v)
            call.push({ v, self: false, phase: 0, it: null,
                s0: node ? node.deps : (producers.get(v) ?? empty), s1: node ? node.frames : null })
        }
        for (const id of nodes.keys()) {
            if (index.has(id)) continue
            const call = []
            open(id, call)
            while (call.length) {
                const frame = call[call.length - 1]
                const { value: w, done } = nextEdge(frame)
                if (!done) {
                    if (w === frame.v) frame.self = true
                    if (!index.has(w)) open(w, call)
                    else if (onStack.has(w)) low.set(frame.v, Math.min(low.get(frame.v), index.get(w)))
                    continue
                }
                call.pop()
                if (low.get(frame.v) === index.get(frame.v)) {
                    const component = []
                    let x
                    do { x = scc.pop(); onStack.delete(x); component.push(x) } while (x !== frame.v)
                    if (component.length > 1 || frame.self) {
                        for (const entity of component) ctx.cycle.add(entity)
                    }
                }
                if (call.length) {
                    const parent = call[call.length - 1]
                    low.set(parent.v, Math.min(low.get(parent.v), low.get(frame.v)))
                }
            }
        }
    }

    const closureOf = (ctx) => {
        const invalid = new Set()
        if (ctx.cycle.size === 0) return invalid
        const readers = new Map()
        for (const node of nodes.values()) {
            for (const dep of node.deps ?? []) {
                let set = readers.get(dep)
                if (!set) { set = new Set(); readers.set(dep, set) }
                set.add(node.id)
            }
        }
        const queue = []
        for (const entity of ctx.cycle) if (typeof entity === "number") { invalid.add(entity); queue.push(entity) }
        while (queue.length) {
            for (const reader of readers.get(queue.pop()) ?? []) {
                if (!invalid.has(reader)) { invalid.add(reader); queue.push(reader) }
            }
        }
        return invalid
    }

    const topologyMoved = () => {
        if (nodes.size !== prevSize || structureGen !== prevStructureGen) return true
        for (const node of nodes.values()) {
            const pd = node.prevDeps, pf = node.prevFrames
            if (pd === null || pd.size !== node.deps.size || pf.size !== node.frames.size) return true
            for (const dep of node.deps) if (!pd.has(dep)) return true
            for (const dep of node.frames.keys()) if (!pf.has(dep)) return true
        }
        return false
    }

    const recover = (node) => {
        if (node.cycled) node.cycled = false
        if (!node.invalid) return
        node.invalid = false
        if (node.build && node.hasRequested && !node.pending && node.value === undefined) node.pending = true
    }

    const settleValidity = (ctx, invalid) => {

        if (ctx.cycle.size === 0) {
            if (anyRefused) {
                for (const node of nodes.values()) recover(node)
                anyRefused = false
            }
            return
        }

        ctx.changed = ctx.changed.filter((change) => !invalid.has(change.id))
        for (const node of nodes.values()) {
            if (!invalid.has(node.id)) { recover(node); continue }
            node.invalid = true
            anyRefused = true
            const had = node.value !== undefined
            node.value = undefined
            node.blockedCause = null
            if (node.build) node.pending = false
            const cyclic = ctx.cycle.has(node.id)
            if (cyclic && !node.cycled) {
                ctx.changed.push({ id: node.id, source: node.source, value: undefined, cycle: true })
            } else if (!cyclic && had) {
                ctx.changed.push({ id: node.id, source: node.source, value: undefined })
            }
            node.cycled = cyclic
        }
    }

    const clearProduces = (node) => {
        if (node.produces?.size || node.projection) structureGen++
        for (const frame of node.produces ?? []) {
            const set = producers.get(frame)
            if (set) { set.delete(node.id); if (set.size === 0) producers.delete(frame) }
        }
        node.produces = new Set()
    }
    const dropNode = (id) => {
        const node = nodes.get(id)
        if (node) clearProduces(node)
        nodes.delete(id)
    }

    function inputsOf(node, work, read) {
        for (const dep of node.deps) work.push(dep)
        for (const [frame, mask] of node.frames) {
            if (!read || read(frame, mask, work)) work.push(frame)
        }
        return work
    }

    function reaches(work, matches, { related, overlay, read } = {}) {
        const seen = new Set()
        while (work.length) {
            const entity = work.pop()
            if (matches(entity)) return true
            if (seen.has(entity)) continue
            seen.add(entity)
            const node = nodes.get(entity)
            if (node) {
                inputsOf(overlay?.get(node) ?? node, work, read)
            } else {
                for (const dep of producers.get(entity) ?? empty) work.push(dep)
                if (related || read) {
                    if (related) for (const frame of related(entity)) work.push(frame)
                    const figure = bySource.get(entity.parent?.id)?.get(entity.name)
                    if (nodes.get(figure)?.scope === entity) work.push(figure)
                }
            }
        }
        return false
    }
    const frameMasks = (ids, overlay = null, frames = new Map()) => {
        const pending = [...ids], seen = new Set()
        while (pending.length) {
            const node = nodes.get(pending.pop())
            if (!node || seen.has(node)) continue
            seen.add(node)
            const state = overlay?.get(node) ?? node
            for (const [frame, mask] of state.frames) frames.set(frame, (frames.get(frame) ?? 0) | mask)
            for (const dep of state.deps) pending.push(dep)
        }
        return frames
    }

    const preflight = (compute, frame) => {
        const probe = { snapshot: undefined, changed: [], path: [], stack: new Set(), cycle: new Set(), collect: true,
            probe: { deps: new Set(), frames: new Map() }, overlay: new Map() }
        const outer = active
        active = probe
        try {
            try {
                const capture = typeof compute === 'function' ? (compute.capture ?? compute) : compute.capture
                capture()
            } catch (error) {
                if (!error?.blocked) throw error
            }
            const { deps } = probe.probe
            const masks = frameMasks(deps, probe.overlay, probe.probe.frames)
            const frames = new Set(masks.keys())
            const depends = reaches([...deps, ...frames], entity => entity === frame, { overlay: probe.overlay })
            return { depends, frames }
        } finally {
            active = outer
        }
    }

    return {

        register(source, key, spec, drives = null) {
            let keys = bySource.get(source)
            if (!keys) { keys = new Map(); bySource.set(source, keys) }
            const owned = keys.get(key)
            if (owned !== undefined) {
                const node = nodes.get(owned)

                if (node) { clearProduces(node); nodes.set(owned, makeNode(owned, source, key, spec, drives)) }
                return owned
            }
            const id = ++seq
            nodes.set(id, makeNode(id, source, key, spec, drives))
            keys.set(key, id)
            return id
        },

        readsink(frame, mask = 7) {
            const frames = reading()?.frames
            if (frames) frames.set(frame, (frames.get(frame) ?? 0) | mask)
        },

        framesOf(id) {
            return [...frameMasks([id]).keys()]
        },

        produces(id, frame) {
            const node = nodes.get(id)
            if (!node) return
            node.produces.add(frame)
            let set = producers.get(frame)
            if (!set) { set = new Set(); producers.set(frame, set) }
            set.add(id)
            structureGen++
        },

        preflight,
        dependsOnFrame(compute, frame) {
            return preflight(compute, frame).depends
        },
        readsAny(id, frames, related, axis) {
            const read = axis == null ? null : (frame, mask, work) => {
                if (!frames.has(frame) || (mask & (1 << axis))) return true
                for (const id of producers.get(frame) ?? empty) work.push(id)
                return false
            }
            return reaches([id], entity => frames.has(entity), { related, read })
        },

        revisionOrder(pending, responses, due) {
            const writers = (frame, mask, work) => {
                for (const [id, axes] of responses.get(frame) ?? empty) {
                    if (mask & axes) work.push(id)
                }
                return true
            }
            return ids => {
                let order = 'ready'
                for (const id of ids) {
                    const node = nodes.get(id)
                    const cyclic = reaches(inputsOf(node, [], writers), dep => {
                        if (dep === id) return true
                        const scope = nodes.get(dep)?.scope
                        if (pending.has(dep) || (scope && due(scope))) order = 'wait'
                        return false
                    }, { read: writers })
                    if (cyclic) return 'cycle'
                }
                return order
            }
        },

        release(source) {
            const keys = bySource.get(source)
            if (!keys) return false
            for (const id of keys.values()) dropNode(id)
            bySource.delete(source)
            const failures = []
            for (const fn of [...releaseWatchers]) {
                try { fn(source) } catch (error) { failures.push(error) }
            }
            raise(failures)
            return true
        },

        retire(source, key) {
            const keys = bySource.get(source)
            if (!keys) return false
            const id = keys.get(key)
            if (id === undefined) return false
            keys.delete(key)
            dropNode(id)
            return true
        },

        drivesOf(source, key) {
            const id = bySource.get(source)?.get(key)
            return id === undefined ? undefined : nodes.get(id)?.drives
        },

        producedFrames() { return producers.keys() },
        hasDriven() { return producers.size > 0 },
        isDriven(frame) { return (producers.get(frame)?.size ?? 0) > 0 },
        drivenSources(frame, out = new Set()) {
            const start = producers.get(frame)
            if (!start?.size) return out
            const work = [...start]
            const seen = new Set()
            const visitFrame = f => {
                if (!f || typeof f !== 'object' || f.id == null) return
                out.add(f)
                for (const id of producers.get(f) ?? empty) {
                    if (!seen.has(id)) work.push(id)
                }
            }
            while (work.length) {
                const id = work.pop()
                if (seen.has(id)) continue
                seen.add(id)
                const node = nodes.get(id)
                if (!node) continue
                for (const dep of node.deps ?? []) if (!seen.has(dep)) work.push(dep)
                for (const f of node.frames?.keys() ?? []) visitFrame(f)
                const proj = node.compute?.projection ?? node.projection
                for (const inp of proj?.inputs ?? []) {
                    if (typeof inp === 'number') { if (!seen.has(inp)) work.push(inp) }
                    else visitFrame(inp)
                }
                const obs = node.drives?.spec?.observer
                if (obs) {
                    for (let up = obs; up; up = up.parent) {
                        if (up.profile !== 'derived') continue
                        for (const arg of up.seed?.ast?.[0]?.children ?? []) {
                            for (const f of arg?.use?.frames ?? []) visitFrame(f)
                        }
                        for (const entry of up.consumed?.values() ?? []) visitFrame(entry?.target)
                    }
                }
            }
            return out
        },
        get generation() { return structureGen },
        projectionOf(id) {
            const node = nodes.get(id)
            const projection = node?.compute?.projection ?? node?.projection
            if (!projection || node.cycled) return null
            const { inputs, project, current } = projection
            return {
                inputs: [...inputs],
                project,
                current: (seen) => nodes.get(id) === node &&
                    (node.compute?.projection ?? node.projection) === projection &&
                    !node.cycled && (!current || current(seen)),
            }
        },
        *producerKeys(frame) {
            for (const id of producers.get(frame) ?? empty) {
                yield nodes.get(id).key
            }
        },
        drivenAnswer(source, key) {
            const node = nodes.get(bySource.get(source)?.get(key))
            if (!node?.drives) return null
            if (node.drives.kind === 'place' && !node.produces.has(node.drives.spec.target)) return null
            const value = node.attemptedEpoch === epoch && !node.pending ? node.value : undefined
            return { id: node.id, drives: node.drives, value }
        },

        releaseProducing(frame) {
            const doomed = producers.get(frame)
            if (!doomed) return false
            for (const id of doomed) {
                const node = nodes.get(id)
                bySource.get(node.source).delete(node.key)
                dropNode(id)
            }
            return true
        },
        drivesForSource(source) {
            const keys = bySource.get(source)
            if (!keys) return []
            const out = []
            for (const id of keys.values()) {
                const drives = nodes.get(id)?.drives
                if (drives) out.push(drives)
            }
            return out
        },

        releaseAll() {
            const sources = [...bySource.keys()]
            if (producers.size) structureGen++
            nodes.clear()
            producers.clear()
            bySource.clear()
            const failures = []
            for (const source of sources) {
                for (const fn of [...releaseWatchers]) {
                    try { fn(source) } catch (error) { failures.push(error) }
                }
            }
            raise(failures)
        },

        recompute(snapshot) {
            recomputes++
            epoch++
            const ctx = { snapshot, changed: [], path: [], stack: new Set(), cycle: new Set(), collect: true }
            const outer = active
            active = ctx
            try {
                for (const node of nodes.values()) {
                    if (!node.build) continue
                    node.deps = new Set()
                    node.frames = new Map()
                    ctx.path.push(node.id)
                    ctx.stack.add(node.id)
                    captureQuestion(node, snapshot, ctx.changed)
                    ctx.path.pop()
                    ctx.stack.delete(node.id)
                }
                for (const node of nodes.values()) {
                    if (node.build) continue
                    ensureScalar(node)
                }
                let invalid
                if (topologyMoved()) {
                    findCycles(ctx)
                    invalid = closureOf(ctx)
                    cachedCycle = ctx.cycle
                    cachedInvalid = invalid
                } else {
                    ctx.cycle = cachedCycle
                    invalid = cachedInvalid
                }
                settleValidity(ctx, invalid)
                prevSize = nodes.size
                prevStructureGen = structureGen
                for (const node of nodes.values()) { node.prevDeps = node.deps; node.prevFrames = node.frames }
            } finally {
                active = outer
            }
            const failures = []
            for (const change of ctx.changed) failures.push(...announce(change))
            raise(failures)
            return ctx.changed
        },

        drain() {
            drains++
            if (nodes.size === 0) return []
            const changed = []
            for (const node of [...nodes.values()]) {
                if (nodes.get(node.id) !== node || !work(node)) continue
                const question = node.requested
                let value, refused = false
                try {
                    value = node.build(question)
                    builds++
                    node.failure = undefined
                    if (value === undefined) refused = true
                } catch (error) {
                    if (error?.blocked) continue
                    builds++
                    refused = true
                    value = undefined
                    node.failure = error
                }

                if (nodes.get(node.id) !== node || !node.pending || !same(node.requested, question)) continue
                settle(node, question, value, refused, changed)
            }
            const failures = []
            for (const change of changed) failures.push(...announce(change))
            raise(failures)
            return changed
        },

        value(id) {
            const node = nodes.get(id)
            if (!node) return undefined

            reading()?.deps.add(node.id)

            if (active && active.stack.has(node.id)) {
                active.cycle.add(node.id)
                if (!active.collect) throw cycleError()
                return undefined
            }
            if (node.build) {
                if (node.pending) return undefined
                return node.value
            }
            if (active?.force && node.invalid) return undefined
            if (active?.force && node.capture) return node.value
            const state = stateOf(node)
            if (state.attemptedEpoch !== epoch) {
                const outer = active
                if (!outer) active = evaluation()
                try { ensureScalar(node) } finally { if (!outer) active = null }
            }

            if (state.blockedCause && state.attemptedEpoch === epoch) throw state.blockedCause
            return state.value
        },

        sample(id) {
            const node = nodes.get(id)
            if (!node) return undefined
            if (active) return this.value(id)
            if (node.invalid || node.pending) return undefined
            if (!projectable(node)) return node.value

            const outer = active
            const ctx = { snapshot: undefined, changed: [], path: [], stack: new Set(), cycle: new Set(),
                collect: false, probe: null, force: true, overlay: new Map() }
            active = ctx
            try {
                ensureScalar(node)
                return ctx.overlay.get(node).value
            } finally {
                active = outer
            }
        },

        displayMarks(moving) {
            const out = []
            for (const node of nodes.values()) {
                if (!node.drives) continue
                const { kind, spec } = node.drives
                if (kind === 'vector' || (kind === 'path' && spec.trace?.onPaper &&
                    projectable(node) && this.framesOf(node.id).some(moving))) {
                    out.push({ id: node.id, kind, spec })
                }
            }
            return out
        },

        accepts(source, key, question) {
            const node = nodes.get(bySource.get(source)?.get(key))
            return !node?.hasRequested || same(node.requested, question)
        },

        stats() { return { size: nodes.size, recomputes, drains, builds } },

        hasPending() { for (const node of nodes.values()) if (node.pending) return true; return false },
        hasWork(permitsScope) { for (const node of nodes.values()) if (work(node, permitsScope)) return true; return false },
        list() {
            return [...nodes.values()].map((n) => ({
                id: n.id, keyed: !!n.build, hasValue: n.value !== undefined,
                pending: !!n.pending, hasRequested: !!n.hasRequested,
                question: exposeQuestion(n.requested) ?? null,
                failure: n.failure ? String(n.failure.message ?? n.failure) : null,
            }))
        },

        watch(fn) {
            watchers.add(fn)
            return () => watchers.delete(fn)
        },

        onRelease(fn) {
            releaseWatchers.add(fn)
            return () => releaseWatchers.delete(fn)
        },

        get size() {
            return nodes.size
        },
    }
}

function makeNode(id, source, key, spec, drives = null) {
    return resetNode({ id, source, key, drives, produces: new Set() }, spec)
}

function resetNode(node, spec) {
    node.scope = spec?.scope
    node.projection = spec?.projection
    if (isKeyed(spec)) {
        node.compute = undefined
        node.capture = spec.capture
        node.build = spec.build

        node.hasRequested = false
        node.requested = undefined

        if (spec.seed !== undefined) { node.hasRequested = true; node.requested = spec.seed }
        node.pending = false
        node.refused = false
        node.failure = undefined
    } else {
        node.compute = isCaptured(spec) ? spec.compute : spec
        node.capture = isCaptured(spec) ? spec.capture : undefined
        node.hasRequested = isCaptured(spec) && spec.initial !== undefined
        node.requested = node.hasRequested ? spec.initial.question : undefined
        node.answer = node.hasRequested ? spec.initial.value : undefined
        node.build = undefined
        node.pending = false
    }
    node.value = node.answer

    node.deps = new Set()
    node.frames = new Map()
    node.prevDeps = null
    node.prevFrames = null
    node.attemptedEpoch = -1
    node.blockedCause = null
    node.cycled = false
    node.invalid = false
    return node
}

function captureQuestion(node, snapshot, changed) {
    let question, captured = true
    try {
        question = node.capture(snapshot)
    } catch (error) {

        if (error?.blocked) return
        captured = false
    }

    if (captured && node.hasRequested && same(node.requested, question)) return
    node.hasRequested = true
    node.requested = captured ? question : undefined
    node.pending = true

    changed.push({
        id: node.id, source: node.source,
        question: exposeQuestion(node.requested), pending: true, refused: node.refused,
        value: node.value, previous: node.value,
    })
}

function settle(node, question, value, refused, changed) {
    const previous = node.value
    const wasRefused = node.refused
    node.pending = false
    node.refused = refused

    node.value = refused ? undefined : value

    if (wasRefused === refused && same(previous, value)) return

    changed.push({
        id: node.id,
        source: node.source,
        question: exposeQuestion(question),
        pending: false,
        refused,
        value: refused ? undefined : value,
        previous,
        wasRefused,
        failure: refused ? node.failure : undefined,
    })
}
