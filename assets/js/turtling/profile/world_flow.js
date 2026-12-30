import { causalTime } from '../play_time.js'

const active = new WeakMap()
const MAX_INPUTS = 32

export const worldFlow = root => active.get(root)
export const experience = scheduler => worldFlow(scheduler?.root)?.experience

function inputs(values, label) {
    const result = []
    for (const value of values) {
        if (result.length === MAX_INPUTS) {
            result.push('…')
            break
        }
        result.push(label(value))
    }
    return Object.freeze(result)
}

const frame = id => Number.isFinite(id) ? 'f' + id : null
const ref = target => typeof target === 'number' ? 'r' + target : frame(target?.id)
const request = seq => 'w' + seq

function names(prefix) {
    const known = new WeakMap()
    let next = 0
    return value => {
        if (!value) return null
        if (!known.has(value)) known.set(value, prefix + ++next)
        return known.get(value)
    }
}
export function startWorldFlow({ root }, capacity = 512, publish, experience) {
    if (!Number.isSafeInteger(capacity) || capacity < 1 || capacity > 65536) throw new RangeError('invalid flow capacity')
    const ring = new Array(capacity)
    const definitions = new WeakMap()
    const obligation = names('q'), pose = names('l'), mark = names('m'), entry = names('e')
    const passage = names('t'), cuts = new WeakMap()
    const waiting = names('wait')
    let generation = 0
    let total = 0
    function emit(stage, fields, roles) {
        if (active.get(root) !== trace) return
        const seq = ++total
        const event = Object.freeze({ seq, stage, ...fields })
        ring[(seq - 1) % capacity] = event
        publish?.(event, roles?.(event))
        return seq
    }
    const trace = {
        emit, experience,
        dataflow(reader, status) {
            const { on } = reader.suspension
            emit('dataflow', {
                frame: reader.id, target: on?.id ?? null, wait: waiting(reader.suspension), status,
                at: causalTime(root),
            }, e => ({
                about: { reader: frame(e.frame), target: frame(e.target) },
                [status === 'blocked' ? 'to' : 'from']: { wait: e.wait },
            }))
        },
        request(revision) {
            return emit('request', { revision }, e => ({ to: { request: request(e.seq) } }))
        },
        duringRequest(id, act) {
            return experience ? experience.within({ request: request(id) }, act) : act()
        },
        duringRevision(move, act) {
            return experience ? experience.within({ obligation: obligation(move) }, act) : act()
        },
        reply(id, status, revision) {
            emit('reply', { request: id, status, revision }, e => ({ from: { request: request(e.request) } }))
        },
        gate(frameId, path, status) {
            emit('gate', { frame: frameId, path, status }, e => ({ about: { frame: frame(e.frame) } }))
        },
        write(frameId, at, moved) {
            emit('write', { frame: frameId, at, moved }, e => ({ state: { frame: frame(e.frame) } }))
        },
        pose(owner, event, status = 'publish') {
            emit('pose', { frame: owner.id, kind: event.type, pose: pose(event), status }, e => {
                const about = { frame: frame(e.frame) }
                return status === 'publish' ? { to: { pose: e.pose }, about } : { from: { pose: e.pose }, about }
            })
        },
        queue(move) {
            emit('queue', { node: move.node, target: move.spec.target?.id, at: move.at, obligation: obligation(move) },
                e => ({ from: { readout: ref(e.node) }, to: { obligation: e.obligation }, about: { target: frame(e.target) } }))
        },
        decision(move, stage, status, target = move.spec.target?.id) {
            emit(stage, { target, status, obligation: obligation(move) },
                e => ({ from: { obligation: e.obligation }, about: { target: frame(e.target) } }))
        },
        passagePlan(source, readings) {
            for (const row of readings) {
                if (!row.target?.plots?.size) continue
                const status = row.unsupported ? 'unsupported' : row.moving ? 'moving' : 'stationary'
                emit('passage-plan', { status, source: ref(source), target: ref(row.target),
                    inputs: inputs(row.projection?.inputs ?? [], ref) }, e => ({
                    from: { inputs: e.inputs }, about: { source: e.source, target: e.target },
                }))
            }
        },
        passage(plot, path, status) {
            emit('passage', { passage: passage(path), status, steps: path.steps, separated: path.separated },
                e => ({ to: { passage: e.passage }, about: { target: frame(plot.target?.id) } }))
        },
        deposit(plot, path, value, count) {
            const id = passage(path)
            if (value) cuts.set(value, id)
            emit('deposit', { passage: id, count, status: value ? 'sealed' : 'truncated' },
                e => ({ from: { passage: e.passage }, about: { target: frame(plot.target?.id) } }))
        },
        mark(owner, event, previous, node, value) {
            const origin = cuts.get(value)
            emit('mark', { frame: owner.id, kind: event.type, status: event.removed ? 'withdraw' : 'publish',
                mark: mark(event), previous: mark(previous), node }, e => ({
                from: origin ? { passage: origin } : node == null ? null : { readout: ref(node) }, to: { mark: e.mark },
                about: { frame: frame(e.frame), previous: e.previous },
            }))
        },
        retained(id, count) {
            emit('retain-sheet', { frame: id, count }, e => ({ about: { frame: frame(e.frame) } }))
        },
        reconcile(id, event, item, status) {
            emit('reconcile', { frame: id, kind: event.type, mark: mark(event), entry: entry(item), status },
                e => {
                    const about = { frame: frame(e.frame) }
                    if (status === 'remove') return { from: { mark: e.mark, entry: e.entry }, about }
                    if (status === 'absent') return { from: { mark: e.mark }, about: { ...about, entry: e.entry } }
                    return { from: { mark: e.mark }, state: { entry: e.entry }, about }
                })
        },
        scalar(node, work, changed, selection) {
            if (!definitions.has(node)) definitions.set(node, ++generation)
            const frames = publish ? [] : null
            emit('readout', {
                node: node.id, definition: definitions.get(node), work, changed, selection,
                dependencies: inputs(node.deps, ref),
                frames: inputs(node.frames, ([source, mask]) => {
                    const id = ref(source)
                    frames?.push(id)
                    return id + ':' + mask
                }),
                targets: inputs(node.produces, ref),
            }, e => ({
                from: { dependencies: e.dependencies, frames: Object.freeze(frames) },
                state: { readout: ref(e.node) }, about: { definition: 'd' + e.definition, targets: e.targets },
            }))
        },
        isolate(source, status) {
            emit('isolate', { source: ref(source), status }, e => ({ about: { source: e.source } }))
        },
        supply(members, time) {
            emit('supply', { time, count: members.length, frames: inputs(members, ref) },
                e => ({ from: { frames: e.frames } }))
        },
        project(reading, failedGuard) {
            if (failedGuard) return emit('deny', { target: ref(reading.target),
                feature: failedGuard.feature, line: failedGuard.owner?.line }, e => ({ from: { target: e.target } }))
            emit('project', { target: ref(reading.target), inputs: inputs(reading.projection.inputs, ref) },
                e => ({ from: { inputs: e.inputs }, state: { target: e.target } }))
        },
        plan(targets, members, plan, required) {
            emit('plan', { targets: inputs(targets, ref), sources: inputs(members, ref), steps: plan.length, required,
                unsupported: inputs(plan.filter(r => r.unsupported), r => ref(r.target)) },
                e => ({ from: { sources: e.sources }, state: { targets: e.targets }, about: { unsupported: e.unsupported } }))
        },
        support(being, heads) {
            emit('support', { frame: being.id, heads: inputs(heads, ref) },
                e => ({ from: { heads: e.heads }, state: { frame: frame(e.frame) } }))
        },
        ask(subjects, time, kind) {
            return emit('ask', { kind, time, count: subjects.length, distinct: new Set(subjects).size,
                subjects: inputs(subjects, subject => frame(subject?.id)) },
                e => ({ from: { subjects: e.subjects }, to: { request: request(e.seq) } }))
        },
        observe(subjects, time, kind, read) {
            const id = trace.ask(subjects, time, kind)
            const completion = { observation: 'u' + id }
            let status = 'ready', failed
            const run = () => read((outcome, frame) => { status = outcome; failed = frame })
            const result = experience ? experience.within({ request: request(id) }, run, completion) : run()
            trace.answer(id, status, failed, completion)
            return result
        },
        answer(id, status, failed, scope) {
            emit('answer', { request: id, status, ...(failed != null && { frame: failed }) },
                e => ({ from: { request: request(id) }, scope, about: { frame: frame(e.frame) } }))
        },
    }
    active.set(root, trace)
    return {
        get active() { return active.get(root) === trace },
        read() {
            const dropped = Math.max(0, total - capacity)
            const events = []
            for (let i = dropped; i < total; i++) events.push(ring[i % capacity])
            return { total, dropped, events }
        },
        stop() {
            if (active.get(root) === trace) active.delete(root)
            root = null
        },
    }
}
