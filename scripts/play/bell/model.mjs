import { parseProgram } from '../../../assets/js/turtling/parse.js'
import { relationship } from '../../../assets/js/turtling/laws/section.js'
import { rational as r, ratioCompare, ratioEqual, rationalOfValue } from '../../../assets/js/turtling/mafs/rational.js'
import { captureProgram, openFlight } from '../../../test/js/laws/pullback.mjs'

export const CLOCK_MIN = r(1n, 4n)
export const CLOCK_MAX = r(4n)
export const STOPS = Object.freeze([2, 3, 4, 5, 6, 7, 8])

const MIN_LOG = -2
const MAX_LOG = 2

const bellGate = relationship(`def bell p target do
  let p.x = target.x
  let p.y = target.y
end`)

export function clockPosition(value) {
    const t = typeof value === 'number' ? value : Number(value)
    return (Math.log2(t) - MIN_LOG) / (MAX_LOG - MIN_LOG)
}

export function timeAtPosition(u) {
    const clamped = Math.max(0, Math.min(1, u))
    if (clamped === 0) return Number(CLOCK_MIN)
    if (clamped === 1) return Number(CLOCK_MAX)
    return 2 ** (MIN_LOG + clamped * (MAX_LOG - MIN_LOG))
}

export function extractFunctions(source) {
    const defs = []
    for (const node of parseProgram(source)) {
        if (node.type === 'Call' && node.value === 'fn' && node.children.length === 2) {
            defs.push(`fn ${node.children[0].value} ${node.children[1].value}`)
        }
    }
    return defs.join('\n')
}

function cutExpression(baseExpr, cuts) {
    let expr = baseExpr
    for (const cut of cuts) {
        const factor = cut.denominator === 1n
            ? `(t-(${cut.numerator}))`
            : `(${cut.denominator}*t-(${cut.numerator}))`
        expr = `keep(${expr}, 1/${factor})`
    }
    return expr
}

function normalizeCuts(cuts) {
    const out = []
    for (const raw of cuts) {
        const q = rationalOfValue(raw)
        if (!q) continue
        if (ratioCompare(q, CLOCK_MIN) < 0 || ratioCompare(q, CLOCK_MAX) > 0) continue
        if (!out.some(existing => ratioEqual(existing, q))) out.push(q)
    }
    return out.sort(ratioCompare)
}

function inClockRange(q) {
    return ratioCompare(q, CLOCK_MIN) >= 0 && ratioCompare(q, CLOCK_MAX) <= 0
}

export function strikesBetween(fromU, toU, visits, { includeStart = false } = {}) {
    if (!Number.isFinite(fromU) || !Number.isFinite(toU) || fromU === toU || !visits.length) return []
    if (toU > fromU) {
        return visits
            .filter(v => (includeStart ? v.u >= fromU : v.u > fromU) && v.u <= toU)
            .sort((a, b) => a.u - b.u)
    }
    return visits
        .filter(v => v.u >= toU && (includeStart ? v.u <= fromU : v.u < fromU))
        .sort((a, b) => b.u - a.u)
}

export function createBellWorld(rungSource) {
    const defs = extractFunctions(rungSource)
    const baseCapture = captureProgram(`${defs}\nfn flight(t) fold(t)`, 'flight', 3)
    const base = openFlight(baseCapture)

    function stopInput(k) {
        if (!Number.isInteger(k) || k < 2 || k > 8) throw new RangeError(`Expected stop k in 2..8, got ${k}`)
        return r(BigInt(k), 8n)
    }

    function stopPlace(k) {
        return base.at(stopInput(k))
    }

    function placeAt(t) {
        const out = baseCapture.apply(t)
        if (!out.ok || !Array.isArray(out.value) || out.value.length < 2) return null
        return [Number(out.value[0]), Number(out.value[1])]
    }

    function observe({ k = 4, cuts = [] } = {}) {
        const bellStop = stopInput(k)
        const bellPlace = base.at(bellStop)
        const activeCuts = normalizeCuts(cuts)
        const flightCapture = activeCuts.length
            ? captureProgram(`${defs}\nfn flight(t) ${cutExpression('fold(t)', activeCuts)}`, 'flight', 3)
            : baseCapture
        const flight = openFlight(flightCapture)
        const hit = flight.pullback(bellGate, [null, bellPlace])
        const uncut = activeCuts.length ? base.pullback(bellGate, [null, bellPlace]) : hit
        if (hit.kind !== 'finite' || !hit.visits || uncut.kind !== 'finite' || !uncut.visits) {
            throw new Error('Expected exact rational visits on fold(t) for k in 2..8')
        }
        const visits = hit.visits
            .filter(v => inClockRange(v.input))
            .map(v => ({
                input: v.input,
                place: v.place,
                t: Number(v.input),
                u: clockPosition(v.input),
                label: String(v.input),
            }))
        const uncutVisits = uncut.visits.filter(v => inClockRange(v.input))
        const excluded = (flight.restriction.names() ?? [])
            .filter(inClockRange)
            .map(input => ({
                input,
                place: base.at(input),
                t: Number(input),
                u: clockPosition(input),
                label: String(input),
                silencesBell: uncutVisits.some(v => ratioEqual(v.input, input)),
            }))
        return {
            k,
            bellStop,
            bellPlace,
            bellPoint: [Number(bellPlace[0]), Number(bellPlace[1])],
            visits,
            excluded,
            cuts: activeCuts,
        }
    }

    function walkStrikes(options, { steps = 64, reverse = false } = {}) {
        const state = observe(options)
        const strikes = []
        let prevU = reverse ? 1 : 0
        for (let i = 1; i <= steps; i++) {
            const nextU = reverse ? (steps - i) / steps : i / steps
            const hit = strikesBetween(prevU, nextU, state.visits, { includeStart: i === 1 })
            strikes.push(...hit)
            prevU = nextU
        }
        return { state, strikes }
    }

    return {
        stops: STOPS.map(k => {
            const place = stopPlace(k)
            return { k, input: stopInput(k), place, point: [Number(place[0]), Number(place[1])] }
        }),
        stopPlace,
        placeAt,
        observe,
        walkStrikes,
    }
}
