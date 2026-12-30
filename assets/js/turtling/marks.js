import { committedLocal, metaRootFrame, placementHeads, placementInputs } from './frame_tree.js'
import { liveIn } from './frame.js'
import { isPath, snapshotPath } from './geometry.js'
import { cloneQuat } from './se3.js'
import { toSpace } from './space.js'

export const pathMarkKey = spec => `mark:${spec.source}:${spec.name}`
export const markKey = event => event.key ?? `vector:${event.name}`

function vector(spec, value) {
    const { name, from, rotation, color, thickness, textSize, tag, tagSpace } = spec
    const d = toSpace(value)
    if (!d) return { type: 'vector', name, removed: true }
    const [x, y, z] = rotation.rotateVec(d[0], d[1], d[2])
    const to = [from[0] + x, from[1] + y, from[2] + z]
    return { type: 'vector', name, from, rotation, color, thickness, textSize, tag, tagSpace, to }
}

function path(spec, value) {
    const { name, color, thickness, tag, tagSpace } = spec
    const key = pathMarkKey(spec)
    if (!isPath(value)) return { type: 'pathmark', key, name, removed: true }
    const geometry = spec.trace?.onPaper ? spec.trace.onPaper(value) : value
    return { type: 'pathmark', key, name, get runs() { return geometry.runs }, color, thickness, tag, tagSpace }
}

export function markOf({ kind, spec }, value) {
    if (kind === 'vector') return vector(spec, value)
    if (kind === 'path') return path(spec, value)
    return null
}

function snapshot(event) {
    if (event.removed) return Object.freeze(event)
    if (event.type === 'vector') return Object.freeze({
        ...event,
        from: Object.freeze([...event.from]),
        to: Object.freeze(event.to),
        rotation: Object.freeze(cloneQuat(event.rotation)),
    })
    const { runs: source, ...mark } = event
    const { runs } = snapshotPath(source)
    return Object.freeze({ ...mark, runs })
}

function moving(frame) {
    if (!frame) return false
    if (frame.inFlight) return true
    for (const head of placementHeads(frame)) if (head.inFlight) return true
    return false
}

const drawable = ({ kind, spec }) => kind === 'vector' || kind === 'path' && spec.trace?.onPaper

const membership = new WeakMap()

export function planMarks(readouts, { _flightGen: flight }) {
    const { topology } = readouts
    const prior = membership.get(topology)
    if (prior && prior.flight === flight) return prior.plan
    const plan = readouts.varyingDrives(drawable, moving)
    membership.set(topology, { flight, plan })
    return plan
}

const evidence = new WeakMap()

function inputsOf({ support, frames }) {
    if (!support) return null
    const inputs = support
    for (const frame of frames) {
        if (!frame || frame.isAmbient || frame.midInstant || frame.suspension) return null
        const root = metaRootFrame(frame)
        if (!liveIn(root._registry, frame) || root._ambients?.isObserved(frame.name)) return null
        inputs.push(frame, frame.run, frame.inFlight ?? committedLocal(frame), ...placementInputs(frame))
    }
    return inputs
}

function sampleMark(readouts, term, at, previous) {
    const { drive, id } = term
    const inputs = inputsOf(term)
    const { frame, name } = drive.spec
    const key = drive.kind === 'path' ? pathMarkKey(drive.spec) : `vector:${name}`
    const markBefore = previous?.get(frame)?.get(key)
    const last = evidence.get(markBefore)
    if (inputs && last?.drive === drive && last.at === at && inputs.length === last.inputs.length &&
        inputs.every((value, i) => value === last.inputs[i])) return markBefore
    const mark = snapshot(markOf(drive, readouts.sample(id)))
    if (inputs) evidence.set(mark, { at, drive, inputs })
    return mark
}
export function projectMarks(readouts, plan, at, previous) {
    const marks = new Map()
    for (const term of plan) {
        const { drive } = term
        const { frame, generation, name } = drive.spec
        if (frame.sheet.generation !== generation) continue
        let mark
        try { mark = sampleMark(readouts, term, at, previous) }
        catch (error) {
            if (!error?.blocked) console.error('Display sample failed:', name, error)
            mark = snapshot(markOf(drive, undefined))
        }
        if (!marks.has(frame)) marks.set(frame, new Map())
        marks.get(frame).set(markKey(mark), mark)
    }
    return marks
}
