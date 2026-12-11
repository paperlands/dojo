// probe-status: active
//
// The trial instrument: one detached native run of the parked modal's specimen
// (a `speed` / `fw` literal pair) sampled at a declared age. It answers with tip
// and finish geometry only — no live lease, no drafts, no side effects. Shared by
// probe/pause-trial (its live lease) and probe/cut-instant (its identity-start
// control); the fence is test/js/runtime/straight_walk_trial_test.mjs.
import { createScheduler, metaRoot } from '../assets/js/turtling/scheduler.js'
import { parseProgram } from '../assets/js/turtling/parse.js'
import { Parser } from '../assets/js/turtling/mafs/parse.js'
import { Evaluator } from '../assets/js/turtling/mafs/evaluate.js'

const MAX_AGE_MS = 300_000
const ORIGIN = Object.freeze([0, 0, 0])
const DECIMAL = /^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/
const unavailable = reason => Object.freeze({ status: 'unavailable', reason })

function literalCall(node, name, max) {
    if (node?.type !== 'Call' || node.value !== name || node.children.length !== 1) return false
    const [arg] = node.children
    return arg.type === 'Argument' && DECIMAL.test(arg.value) && +arg.value >= 1 && +arg.value <= max
}

export function trialStraightWalk(text, ageMs) {
    if (!Number.isFinite(ageMs) || ageMs < 0 || ageMs > MAX_AGE_MS) return unavailable('age-outside-trial')
    const age = ageMs === 0 ? 0 : ageMs
    if (typeof text !== 'string' || text.length > 160) return unavailable('unsupported-source')
    const ast = parseProgram(text).filter(node => node.type !== 'Empty' || node.meta.meadow || node.meta.cellFence)
    if (ast.length !== 2 || !literalCall(ast[0], 'speed', 600) || !literalCall(ast[1], 'fw', 300)) {
        return unavailable('unsupported-source')
    }

    const scheduler = createScheduler(metaRoot(), {
        createDeps: () => ({ mathParser: new Parser(), mathEvaluator: new Evaluator() }),
        clock: () => 0,
        channelCapacity: 64,
        execOpts: { breathEvery: 0, maxCommands: 2, strokeMax: 0 },
    })
    const frame = scheduler.hotSwapChild('trial', { name: 'trial', code: { ast } }, { fresh: true, deferStart: true })
    for (let i = 0; i < 8; i++) {
        scheduler.tick(age)
        frame.channel.drain()
        if (frame.error || frame.unresolved) return Object.freeze({ status: 'refused', reason: 'walk-did-not-run' })
        if (!scheduler.isSettledThrough(age) || (!frame.done && !frame.inFlight)) continue
        const positionAt = time => Object.freeze([...scheduler.poseAt(frame, time).position])
        return Object.freeze({ status: 'ready', ageMs: age, basis: 'identity-start',
            extent: frame.done ? 'finished' : 'in-flight', from: ORIGIN,
            head: positionAt(age), goal: positionAt(frame.inFlight?.t1 ?? age) })
    }
    return unavailable('unsettled-trial')
}
