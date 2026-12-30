import { add, cross, dot, finite3, len, planeCast, scale, sub, unit } from './laws/vec3.js'
import { planeOf } from './laws/relationships.js'
import { snapshotVec3 } from './vec3.js'
import { cloneQuat, SE3 } from './se3.js'

function owned(value) {
    if (Number.isFinite(value)) return value
    return finite3(value) ? snapshotVec3(value) : null
}

function reading({ time, side }, value, rate) {
    if (!Number.isFinite(time) || (side !== 'at' && side !== 'left' && side !== 'right')) return null
    value = owned(value)
    return value == null ? null : Object.freeze({ time, side, value, rate: owned(rate) })
}

export function position(state) {
    return state ? reading(state, state.position, state.velocity) : null
}

const sameCut = (a, b) => a && b && a.time === b.time && a.side === b.side

function turning(frame, offset) {
    return finite3(frame.velocity) && finite3(frame.angularVelocity) ? cross(frame.angularVelocity, offset) : null
}

export function velocityAt(point, frame) {
    if (!sameCut(point, frame) || !finite3(point.value) || !finite3(frame.position)) return null
    const turn = turning(frame, sub(point.value, frame.position))
    return turn && reading(point, add(frame.velocity, turn), null)
}

export function inFrame(point, frame) {
    if (!sameCut(point, frame) || !finite3(point.value) || !SE3.isValid(frame)) return null
    const basis = cloneQuat(frame.rotation)
    const offset = sub(point.value, frame.position)
    const turn = finite3(point.rate) && turning(frame, offset)
    const rate = turn ? basis.unrotateVec(...sub(sub(point.rate, frame.velocity), turn)) : null
    return reading(point, basis.unrotateVec(...offset), rate)
}

function planeDirection(state, normalized) {
    const plane = planeOf(state)
    if (!plane) return null
    const axis = normalized ? unit(plane.normal, 0) : plane.normal
    return axis && reading(state, axis, state.angularVelocity && cross(state.angularVelocity, axis))
}

export function normal(state) {
    return planeDirection(state, true)
}

function binary(value, change, right = Array.isArray, left = Array.isArray) {
    return (a, b) => {
        if (!sameCut(a, b)) return null
        if (!left(a.value) || !right(b.value)) return null
        const result = value(a.value, b.value)
        const rate = a.rate == null || b.rate == null ? null : change(a.rate, b.rate, a.value, b.value, result)
        return reading(a, result, rate)
    }
}

function product(multiply, sum, right) {
    return binary(multiply, (da, db, a, b) => sum(multiply(da, b), multiply(a, db)), right)
}

export const sum = binary(add, add)
export const difference = binary(sub, sub)
export const inner = product(dot, (a, b) => a + b)
export const scaled = product(scale, add, Number.isFinite)
export const quotient = binary((x, y) => x / y,
    (dx, dy, x, y, ratio) => (dx - ratio * dy) / y, Number.isFinite, Number.isFinite)

export function positive(scalar) {
    if (!Number.isFinite(scalar?.value)) return null
    const { value, rate, side } = scalar
    if (value > 0) return scalar
    if (rate == null) return reading(scalar, 0, null)
    if (value < 0 || rate === 0) return reading(scalar, 0, 0)
    if (side === 'at') return reading(scalar, 0, null)
    return reading(scalar, 0, side === 'left' ? Math.min(0, rate) : Math.max(0, rate))
}

export function magnitude(vector) {
    if (!Array.isArray(vector?.value)) return null
    const { value, rate, side } = vector
    const length = len(value)
    let speed = null
    if (rate) {
        if (length > 0) speed = dot(unit(value, 0), rate)
        else if (len(rate) === 0) speed = 0
        else if (side !== 'at') speed = side === 'left' ? -len(rate) : len(rate)
    }
    return reading(vector, length, speed)
}

export function distanceReading(a, b) {
    return magnitude(difference(position(a), position(b)))
}

function ordinate(point, plane, n) {
    return inner(difference(point, position(plane)), n)
}

export function signedHeight(point, plane) {
    return ordinate(point, plane, normal(plane))
}

export function reflected(point, plane) {
    const n = normal(plane)
    return difference(point, scaled(sum(n, n), ordinate(point, plane, n)))
}

const arithmetic = { difference, inner, scaled, quotient, valueOf: x => x?.value }

export function cast(light, point, surface) {
    const project = planeCast(light, position(surface), planeDirection(surface, false), false, arithmetic)
    return project && project(point)
}

export function irradiance(light, surface) {
    const ray = difference(light, position(surface))
    const range = magnitude(ray)
    const cosine = quotient(inner(ray, normal(surface)), range)
    return quotient(quotient(positive(cosine), range), range)
}

const equal = (a, b) => a === b || Array.isArray(a) && Array.isArray(b) && a.every((x, i) => x === b[i])

const evaluate = Symbol('evaluate')

function observeAt(source, time, side) {
    const seen = new Map()
    function read(node) {
        if (seen.has(node)) return seen.get(node)
        const state = node?.[evaluate] ? node[evaluate](read) : node?.observe?.(time, side)
        const result = state && state.time === time && state.side === side ? state : null
        seen.set(node, result)
        return result
    }
    return read(source)
}

function rateEvidence(at, left, right) {
    const answer = (status, result = at) => Object.freeze({ status, left, at: result, right })
    if (at?.rate != null) return answer('known')
    if (!at) return answer('insufficient')
    if ((left && !equal(at.value, left.value)) || (right && !equal(at.value, right.value))) return answer('jump')
    if (left?.rate == null || right?.rate == null) return answer('insufficient')
    if (!equal(left.rate, right.rate)) return answer('corner')
    return answer('known', reading(at, at.value, left.rate))
}
export function overTime(measure, ...sources) {
    function apply(read) {
        const inputs = sources.map(read)
        return inputs.includes(null) ? null : measure(...inputs)
    }
    function withSides(time, at) {
        return rateEvidence(at, observeAt(history, time, 'left'), observeAt(history, time, 'right'))
    }
    function rateAt(time) {
        return withSides(time, observeAt(history, time, 'at'))
    }
    function observe(time, side = 'at') {
        const result = observeAt(history, time, side)
        if (!result || side !== 'at' || result.rate != null) return result
        return withSides(time, result).at
    }
    const history = Object.freeze({ observe, rateAt, [evaluate]: apply })
    return history
}
