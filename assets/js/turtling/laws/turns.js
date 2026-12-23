
import { exactAdd, exactMul, exactEquals, rational, rationalOfValue } from './exact.js'
import { ratioNumber } from '../mafs/rational.js'

function weight(value) {
    const number = ratioNumber(value)
    return exactEquals(value, rationalOfValue(number)) ? number : value
}

const zero = rational(0n)
export function linkTurns(scope, [target, ...drivers], weights) {
    const local = frame => frame?.parent === scope && scope.children.get(frame.name) === frame &&
        !frame.installation && !frame.isAmbient && (!frame.isPlace || frame.runIncarnation > 0)
    if (!local(target) || drivers.some(f => f !== scope && !local(f)))
        return 'a turn equation needs a local drawing and inputs from its siblings or immediate parent'
    if (drivers.length !== weights.length) return 'a turn ratio must be finite'
    const row = new Map()
    for (const [i, frame] of drivers.entries()) {
        const sum = exactAdd(row.get(frame) ?? zero, rationalOfValue(weights[i]))
        if (!sum || !Number.isFinite(ratioNumber(sum))) return 'a turn ratio must be finite'
        row.set(frame, sum)
    }
    for (const [frame, value] of row) row.set(frame, weight(value))
    const rows = new Map(scope.turnLinks).set(target, row)
    const ordered = new Map(), pending = new Set()
    function visit(f) {
        if (!rows.has(f) || ordered.has(f)) return true
        if (pending.has(f)) return false
        pending.add(f)
        for (const input of rows.get(f).keys()) if (!visit(input)) return false
        pending.delete(f)
        ordered.set(f, rows.get(f))
        return true
    }
    for (const f of rows.keys()) if (!visit(f)) return 'turn equations form a cycle; leave one input free to drive it'
    scope.turnLinks = ordered
    return null
}

export function hasTurns(frame) {
    if (!frame.turnLinks && !frame.parent?.turnLinks) return false
    if (frame.parent?.turnLinks?.has(frame)) return true
    for (const scope of [frame, frame.parent]) {
        if (scope?.turnLinks) for (const row of scope.turnLinks.values()) if (row.has(frame)) return true
    }
    return false
}

export function turnRatios(driver) {
    const ratios = new Map([[driver, rational(1n)]])
    function propagate(scope) {
        if (!scope?.turnLinks) return
        for (const [f, row] of scope.turnLinks) {
            let ratio = zero
            for (const [input, k] of row) {
                if (ratios.has(input)) ratio = exactAdd(ratio, exactMul(rationalOfValue(k), ratios.get(input)))
            }
            if (ratio.numerator !== 0n) ratios.set(f, ratio)
        }
    }
    propagate(driver.parent)
    for (const frame of ratios.keys()) propagate(frame)
    ratios.delete(driver)
    for (const [frame, value] of ratios) ratios.set(frame, weight(value))
    return ratios
}
