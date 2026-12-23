import { printTree } from '../mafs/print.js'
import { finiteScalar } from '../mafs/number.js'
import { exactLinearForm, exactToString, isExact, rational, exactAdd, exactMul, exactNeg } from './exact.js'

const normalize = text => String(text).replace(/\s+/g, '')

function* occurrences(use, node = use.tree, path = []) {
    if (!node) return
    yield { node, path, text: printTree(node) }
    if (use.kind === 'constant') return
    for (const [i, child] of node.children.entries()) yield* occurrences(use, child, [...path, i])
}

function locate(use, selector) {
    if (Array.isArray(selector)) {
        let node = use.tree
        for (const index of selector) {
            if (use.kind === 'constant' || !Number.isInteger(index)) return null
            node = node?.children[index]
        }
        return node ? { node, path: selector.slice(), text: printTree(node) } : null
    }
    const wanted = normalize(selector)
    let found = null
    for (const item of occurrences(use)) {
        if (normalize(item.text) !== wanted) continue
        if (found) return { ok: false, kind: 'ambiguous', text: selector }
        found = item
    }
    return found
}

function configuration(poseOf) {
    const poses = new Map()
    return frame => {
        if (!poses.has(frame)) poses.set(frame, poseOf(frame))
        return poses.get(frame)
    }
}

function inspection(use, poseOf) {
    const pose = configuration(poseOf), seen = new Map()
    return item => {
        const reading = use.readNodeAt(item.node, pose, seen)
        const exact = use.exactAt(pose, item.node, seen)
        const v = reading.value
        const magnitude = Array.isArray(v) && v.every(finiteScalar) ? Math.hypot(...v.map(Number)) : null
        return { ...item, ok: reading.ok, reading, exact, magnitude }
    }
}

export function lampOccurrences(use, poseOf) {
    return Array.from(occurrences(use), inspection(use, poseOf))
}

export function lampNode(use, selector) {
    return locate(use, selector)?.node ?? null
}

export function lampSelect(use, selector, poseOf) {
    const item = locate(use, selector) ?? { ok: false, kind: 'missing', text: selector }
    return item.node ? inspection(use, poseOf)(item) : item
}

export function lampExact(use, selector, poseOf) {
    const item = locate(use, selector) ?? { ok: false, kind: 'missing', text: selector }
    return item.node ? use.exactAt(configuration(poseOf), item.node) : item
}

export function lampFormatExact(reading) {
    return reading?.ok ? exactToString(reading.value) : `${reading?.kind ?? 'unsupported'}${reading?.reason ? `: ${reading.reason}` : ''}`
}

export function exactLawWeights(meta, readFactor = null) {
    if (!meta?.form) return null
    return exactLinearForm(meta.form, readFactor)
}

export function exactLawWeightsEqual(a, b, scale = null) {
    if (scale != null && (!isExact(scale) || scale.numerator === 0n)) return false
    const remainder = new Map()
    const add = (row, by) => {
        if (!row?.exact || row.subjects.length !== row.weights.length) return false
        for (const [i, subject] of row.subjects.entries()) {
            const weight = exactMul(row.weights[i], by)
            remainder.set(subject, exactAdd(remainder.get(subject) ?? rational(0n), weight))
        }
        return true
    }
    return add(a, rational(1n)) && add(b, exactNeg(scale ?? rational(1n))) &&
        [...remainder.values()].every(x => x?.numerator === 0n)
}
