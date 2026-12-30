import { sameValue as same } from '../mafs/tower.js'
import { createReaders, stillBound } from './readers.js'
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

export function createReadouts({ permits = () => true, onChange, onPlacementChange } = {}) {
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
    let scalarCut = null
    let active = null
    let recomputing = 0
    let anyRefused = false
    let structureGen = 0
    const readers = createReaders()
    let topology = {}
    let settled = null
    const revised = new Map()
    const waiting = new Set()
    let watch = null
    let continuation = null

    function pause(node) {
        if (!watch || active.resume === node) return false
        const site = watch.sites.get(node.owner)
        if (!watch.stopped && site && watch.stop(node.source, site)) watch.stopped = node
        return !!watch.stopped
    }

    function remember(node) {
        if (watch.sites.has(node.owner) && node.compute?.question && !watch.inputs.has(node))
            watch.inputs.set(node, node.compute.question())
    }

    const work = (node, permitsScope = permits) => waiting.has(node) && !node.cycled &&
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

    const reading = () => active?.inputs ?? active?.probe

    function begin(node) {
        const parent = active.inputs
        active.inputs = { deps: new Set(), frames: new Map() }
        active.stack.add(node.id)
        return parent
    }

    function finish(node, parent) {
        const inputs = active.inputs
        active.inputs = parent
        active.stack.delete(node.id)
        return inputs
    }

    function install(node, inputs, certified) {
        const { deps, frames, basis } = node
        node.deps = inputs.deps
        node.frames = inputs.frames
        node.basis = certified ? basisOf(node) : null
        if (readers.connect(node, deps, frames, basis)) topology = {}
    }
    const evaluation = () => ({ snapshot: undefined, changed: [], stack: new Set(), cycle: new Set(), collect: false })

    const coherent = state => {
        const check = active.snapshot?.coherentPose
        if (check) for (const frame of state.frames.keys()) if (!check(frame)) return false
        return true
    }

    const selectionOf = node => active.selection ? active.selection.get(node.id) ?? 'demand' : 'full'
    const ensureScalar = (node) => {
        const state = stateOf(node)
        if (state.attemptedEpoch === epoch) return
        if (state === node && active.collect && node.basis && unchanged(node)) {
            node.attemptedEpoch = epoch
            active.trace?.scalar(node, 'reuse', false, selectionOf(node))
            return
        }

        const projection = node.compute?.projection ?? node.projection
        const parent = begin(node)
        const inputs = active.inputs

        let value, blocked = null, work = 'evaluate'
        try {
            if (node.capture) {
                const renewal = active.collect && !active.probe && node.projection?.current?.() === false ? {} : null
                const question = node.capture(active.snapshot, renewal)
                const ready = !active.probe && coherent(inputs)
                if (!ready || (state.hasRequested && same(state.requested, question))) {
                    value = state.answer
                    work = ready ? 'same-question' : 'deferred'
                } else {
                    if (active.collect && pause(node)) return

                    inputs.deps.clear()
                    inputs.frames.clear()
                    const answer = node.compute(active.snapshot)

                    if (answer.error && (answer.error.blocked || !active.collect)) throw answer.error
                    state.requested = answer.question
                    state.hasRequested = true
                    state.answer = answer.value
                    value = state.answer
                }
                if (ready && renewal?.projection !== undefined) state.projection = renewal.projection
            } else {
                if (active.collect && watch?.inputs.has(node)) {
                    const question = node.compute.question()
                    if (active.resume === node) watch.inputs.set(node, question)
                    else if (coherent(inputs) && !same(question, watch.inputs.get(node)) && pause(node)) return
                }
                value = (active.probe ? (node.compute.capture ?? node.compute) : node.compute)(active.snapshot)
                if (!coherent(inputs)) value = state.value
                else if (node.compute.projection?.held) {
                    inputs.deps.clear()
                    inputs.frames.clear()
                }
            }
        }
        catch (error) {
            if (!active.collect) throw error
            if (error?.blocked) blocked = error
        }
        finally { finish(node, parent) }

        if (nodes.get(node.id) !== node || (active.collect && watch?.stopped)) return

        const previous = state.value
        state.attemptedEpoch = epoch
        state.blockedCause = blocked
        state.value = blocked ? undefined : value
        if (state === node) {
            if (projection && projection !== (node.compute?.projection ?? node.projection)) replaced(node)
            install(node, inputs, active.collect && value !== undefined && !blocked && work !== 'deferred')
        }
        else Object.assign(state, inputs)
        const changed = !same(previous, state.value)
        active.trace?.scalar(node, blocked ? 'blocked' : work, changed, selectionOf(node))
        if (changed) active.changed.push({ id: node.id, source: node.source, value: state.value })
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


    const recover = (node) => {
        if (node.cycled) node.cycled = false
        if (!node.invalid) return
        node.invalid = false
        if (node.build && node.hasRequested && node.value === undefined) waiting.add(node)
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
            waiting.delete(node)
            const cyclic = ctx.cycle.has(node.id)
            if (cyclic && !node.cycled) {
                ctx.changed.push({ id: node.id, source: node.source, value: undefined, cycle: true })
            } else if (!cyclic && had) {
                ctx.changed.push({ id: node.id, source: node.source, value: undefined })
            }
            node.cycled = cyclic
        }
    }

    function replaced(node) {
        if (!onPlacementChange || !producers.size) return
        for (const id of readers.dependentsOf(node.id)) {
            for (const frame of nodes.get(id)?.produces ?? empty) onPlacementChange(frame)
        }
    }

    const detach = node => {
        if (continuation?.node === node) continuation = null
        scalarCut = null
        replaced(node)
        waiting.delete(node)
        readers.forget(node)
        if (node.produces?.size || node.projection) structureGen++
        for (const frame of node.produces ?? []) {
            const set = producers.get(frame)
            if (set) { set.delete(node.id); if (set.size === 0) producers.delete(frame) }
        }
        node.produces = new Set()
    }
    const dropNode = (id) => {
        const node = nodes.get(id)
        if (node) {
            detach(node)
            topology = {}
        }
        if (nodes.delete(id)) onChange?.()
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
    const frameMasks = (ids, overlay = null, frames = new Map(), seen = new Set()) => {
        const pending = [...ids]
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

    function localRule(node) {
        const rule = node.compute?.projection ?? node.projection
        if (!rule?.local || node.invalid || waiting.has(node) || node.blockedCause || node.build) return null
        if (!stillBound(node, rule)) return null
        if (rule.inputs.size !== node.deps.size + node.frames.size) return null
        for (const input of rule.inputs) if (!node.deps.has(input) && !node.frames.has(input)) return null
        return rule
    }

    function basisOf(node) {
        if (!active.snapshot?.committedInputs) return null
        const rule = localRule(node)
        if (!rule) return null
        const inputs = [rule]
        for (const id of node.deps) {
            const dep = nodes.get(id)
            if (!dep?.basis || dep.attemptedEpoch !== epoch) return null
            inputs.push(dep.basis)
        }
        return active.snapshot.committedInputs(node.source, rule.local, inputs) ? inputs : null
    }

    function unchanged(node) {
        if (node.basis[0].selectOnly) return false
        const before = node.basis, after = basisOf(node)
        return after && before.length === after.length && before.every((input, i) => input === after[i])
    }
    function supportOf(terms) {
        const support = []
        for (const node of terms) {
            const rule = projectable(node) && localRule(node)
            if (!rule || rule.selectOnly) return null
            support.push(rule)
        }
        return support
    }
    const preflight = (compute, frame) => {
        const probe = { snapshot: undefined, changed: [], stack: new Set(), cycle: new Set(), collect: true,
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

        watchResolution(sites, stop) {
            const current = watch = { sites, stop, inputs: continuation?.inputs ?? new WeakMap(), stopped: null }
            this.withSample(() => { for (const node of nodes.values()) remember(node) })
            return () => {
                if (watch !== current) return
                if (watch.stopped && nodes.get(watch.stopped.id) === watch.stopped)
                    continuation = { node: watch.stopped, inputs: watch.inputs }
                watch = null
            }
        },
        get interrupted() { return !!watch?.stopped },
        get resuming() { return continuation != null },
        register(source, key, spec, drives = null, initial) {
            let keys = bySource.get(source)
            if (!keys) { keys = new Map(); bySource.set(source, keys) }
            const owned = keys.get(key)
            const id = owned ?? ++seq
            const node = nodes.get(id)
            if (node) detach(node)
            topology = {}
            const next = makeNode(id, source, key, spec, drives)
            if (initial !== undefined) next.value = initial
            if (watch?.sites.has(next.owner)) this.withSample(() => remember(next))
            nodes.set(id, next)
            if (owned == null) keys.set(key, id)
            onChange?.()
            return id
        },

        readsink(frame, mask = 7) {
            const frames = reading()?.frames
            if (frames) frames.set(frame, (frames.get(frame) ?? 0) | mask)
        },

        observesName: readers.observesName,
        framesOf(id) {
            const node = nodes.get(id)
            return node && !node.deps.size ? [...node.frames.keys()] : [...frameMasks([id]).keys()]
        },

        produces(id, frame) {
            const node = nodes.get(id)
            if (!node) return
            if (!node.produces.has(frame)) onPlacementChange?.(frame)
            node.produces.add(frame)
            let set = producers.get(frame)
            if (!set) { set = new Set(); producers.set(frame, set) }
            set.add(id)
            structureGen++
            topology = {}
            onChange?.()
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
        drivenSources(frame, out = new Set(), seen = new Set()) {
            const start = producers.get(frame)
            if (!start?.size) return out
            const work = [...start]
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
        revise(frame) {
            if (!frame) return
            const callers = readers.ofFrame(frame)
            if (callers || bySource.has(frame.id)) revised.set(frame.id, callers)
        },
        get topology() { return topology },
        get generation() { return structureGen },
        get scalarCut() { return active ? null : (scalarCut ??= {}) },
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
            const value = node.attemptedEpoch === epoch && !waiting.has(node) ? node.value : undefined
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
            continuation = null
            scalarCut = null
            const sources = [...bySource.keys()]
            if (producers.size) structureGen++
            if (onPlacementChange) for (const frame of producers.keys()) onPlacementChange(frame)
            if (nodes.size) onChange?.()
            nodes.clear()
            waiting.clear()
            readers.clear()
            revised.clear()
            topology = {}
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

        recompute(snapshot, change, trace) {
            if (watch?.stopped) return []
            recomputes++
            scalarCut = null
            const local = change && topology.cycle && !anyRefused && settled?.(change)
            const selection = trace && local ? new Map() : null
            let affected = null
            if (local) {
                const dirty = new Set()
                for (const [source, callers] of revised) {
                    for (const id of callers ?? empty) dirty.add(id)
                    for (const id of bySource.get(source)?.values() ?? empty) dirty.add(id)
                }
                affected = readers.affected(change, dirty, selection)
                if (selection) for (const id of affected) if (!selection.has(id)) selection.set(id, 'fallback')
            }
            revised.clear()
            trace?.emit('invalidate', { total: nodes.size, affected: affected?.size ?? nodes.size, local: !!affected })
            if (affected?.size === 0) {
                settled = snapshot.current
                return []
            }
            if (nodes.size) onChange?.()
            settled = null
            const batch = affected ? [...affected].sort((a, b) => a - b).map(id => nodes.get(id)) : null
            if (batch) for (const node of batch) node.attemptedEpoch = -1
            else epoch++
            const ctx = { snapshot, changed: [], stack: new Set(), cycle: new Set(), collect: true, trace, selection }
            if (continuation) {
                ctx.resume = continuation.node
                continuation = null
            }
            const outer = active
            recomputing++
            active = ctx
            try {
                for (const node of batch ?? nodes.values()) {
                    if (watch?.stopped) break
                    if (!node.build || nodes.get(node.id) !== node) continue
                    const parent = begin(node)
                    if (captureQuestion(node, snapshot, ctx.changed, pause) && nodes.get(node.id) === node) waiting.add(node)
                    const inputs = finish(node, parent)
                    if (nodes.get(node.id) === node) install(node, inputs, false)
                }
                for (const node of batch ?? nodes.values()) {
                    if (watch?.stopped) break
                    if (node.build || node.compute == null || nodes.get(node.id) !== node) continue
                    ensureScalar(node)
                }
                if (!topology.cycle) {
                    findCycles(ctx)
                    topology.cycle = ctx.cycle
                    topology.invalid = readers.invalid(ctx.cycle)
                }
                ctx.cycle = topology.cycle
                settleValidity(ctx, topology.invalid)
                if (!watch?.stopped) settled = snapshot?.current
            } finally {
                active = outer
                recomputing--
            }
            const failures = []
            for (const change of ctx.changed) failures.push(...announce(change))
            raise(failures)
            return ctx.changed
        },

        drain() {
            if (watch?.stopped) return []
            drains++
            if (!waiting.size) return []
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

                if (!waiting.has(node) || !same(node.requested, question)) continue
                onChange?.()
                waiting.delete(node)
                scalarCut = null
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
                if (waiting.has(node)) return undefined
                return node.value
            }
            if (active?.force && node.invalid) return undefined
            if (active?.force && node.capture) return node.value
            if (active?.force && node.compute.constantScalar !== undefined) return node.compute.constantScalar
            if (watch?.stopped && !active?.overlay) return node.value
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
            if (node.invalid || waiting.has(node)) return undefined
            if (!projectable(node)) return node.value
            if (node.compute.constantScalar !== undefined) return node.compute.constantScalar

            return this.withSample(() => this.value(id))
        },
        withSample(read) {
            if (active) return read()
            active = evaluation()
            active.force = true
            active.overlay = new Map()
            try { return read() }
            finally { active = null }
        },

        varyingDrives(accept, moving) {
            const out = []
            for (const id of [...readers.varying(moving)].sort((a, b) => a - b)) {
                const node = nodes.get(id)
                const drive = node.drives
                if (!drive || !accept(drive) || !projectable(node)) continue
                const terms = new Set()
                const frames = [...frameMasks([node.id], null, new Map(), terms).keys()]
                out.push({ id, drive, frames, get support() { return supportOf(terms) } })
            }
            return out
        },

        accepts(source, key, question) {
            const node = nodes.get(bySource.get(source)?.get(key))
            return !node?.hasRequested || same(node.requested, question)
        },

        stats() { return { size: nodes.size, recomputes, drains, builds } },

        hasPending() { return waiting.size > 0 },
        *deferredScopes() {
            for (const node of waiting) if (node.scope && !node.cycled && !permits(node.scope)) yield node.scope
        },
        hasWork(permitsScope) {
            if (watch?.stopped || continuation) return true
            if (recomputing) return true
            for (const node of waiting) if (work(node, permitsScope)) return true
            return false
        },
        connections(limit = 256, registry) {
            if (!Number.isSafeInteger(limit) || limit < 0) throw new RangeError('invalid connection limit')
            const rows = []
            const frameId = frame => {
                const id = frame && Object.getOwnPropertyDescriptor(frame, 'id')?.value
                if (Number.isSafeInteger(id) && (!registry || registry.get(id) === frame)) return id
            }
            function take(values, project) {
                const result = []
                let count = 0
                for (const value of values) {
                    if (count++ === 32) break
                    const edge = project(value)
                    if (edge !== undefined) result.push(edge)
                }
                return result
            }
            for (const n of nodes.values()) {
                if (rows.length >= Math.min(limit, 1024)) break
                const deps = take(n.deps, id => id)
                const frames = take(n.frames, ([frame, mask]) => {
                    const id = frameId(frame)
                    if (id !== undefined) return { id, mask }
                })
                const targets = take(n.produces, frameId)
                const omitted = n.deps.size + n.frames.size + n.produces.size - deps.length - frames.length - targets.length
                rows.push({
                    id: n.id, source: Number.isSafeInteger(n.source) ? n.source : null,
                    key: typeof n.key === 'string' && /^[\p{L}_][\p{L}\p{N}_]{0,79}$/u.test(n.key) ? n.key : null,
                    deps, frames, targets, omitted, keyed: !!n.build, pending: waiting.has(n),
                    invalid: n.invalid, cycled: n.cycled, blocked: !!n.blockedCause, refused: !!n.refused,
                    hasValue: n.value !== undefined,
                })
            }
            return { total: nodes.size, rows }
        },
        list() {
            return [...nodes.values()].map((n) => ({
                id: n.id, keyed: !!n.build, hasValue: n.value !== undefined,
                pending: waiting.has(n), hasRequested: !!n.hasRequested,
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
    node.owner = spec?.owner ?? node.drives?.spec?.owner
    node.scope = spec?.scope
    node.projection = spec?.projection
    node.bound = spec?.bound
    if (isKeyed(spec)) {
        node.compute = undefined
        node.capture = spec.capture
        node.build = spec.build

        node.hasRequested = false
        node.requested = undefined

        if (spec.seed !== undefined) { node.hasRequested = true; node.requested = spec.seed }
        node.refused = false
        node.failure = undefined
    } else {
        node.compute = isCaptured(spec) ? spec.compute : spec
        node.capture = isCaptured(spec) ? spec.capture : undefined
        node.hasRequested = isCaptured(spec) && spec.initial !== undefined
        node.requested = node.hasRequested ? spec.initial.question : undefined
        node.answer = node.hasRequested ? spec.initial.value : undefined
        node.build = undefined
    }
    node.value = node.answer

    node.deps = new Set()
    node.frames = new Map()
    node.basis = null
    node.attemptedEpoch = -1
    node.blockedCause = null
    node.cycled = false
    node.invalid = false
    return node
}

function captureQuestion(node, snapshot, changed, pause) {
    let question, captured = true
    try {
        question = node.capture(snapshot)
    } catch (error) {

        if (error?.blocked) return
        captured = false
    }

    if (captured && node.hasRequested && same(node.requested, question)) return
    if (pause(node)) return
    node.hasRequested = true
    node.requested = captured ? question : undefined

    changed.push({
        id: node.id, source: node.source,
        question: exposeQuestion(node.requested), pending: true, refused: node.refused,
        value: node.value, previous: node.value,
    })
    return true
}

function settle(node, question, value, refused, changed) {
    const previous = node.value
    const wasRefused = node.refused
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
