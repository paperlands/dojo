import { instant } from './instruments.js'
import { inkPath } from './stroke.js'
import { Versor } from './mafs/versors.js'
import { compileStroke, matchesPlan, strokeInputs } from './stroke_plan.js'
import { tracePoints } from './trace_builder.js'

function copyPose({ rotation: q, position }) {
    return { rotation: Versor.raw(q.w, q.x, q.y, q.z), position: [...position] }
}

export function strokeSite(body, state, opts) {
    if (state.motionProtocol || state.trialBudget || state.witnessObserver || state.fwOccurrences ||
        (state.breakOwner ?? state).breakLine != null || state.rebase !== undefined || opts.transform || state.strict || state.rehearsal ||
        !state.pen.down || !instant(state.pace)) return null

    const scope = opts.scope ?? {}
    let plan = state.previousStroke?.plan
    if (!matchesPlan(plan, body, state, scope)) {
        plan = compileStroke(body, state, scope)
        if (!matchesPlan(plan, body, state, scope)) return null
    }
    const inputs = strokeInputs(plan, state, scope)
    return inputs && { plan, inputs }
}

export function* recordStrokeWalk(walk, state, site) {
    const basis = site.plan.world && state.deps.space.sample()
    try {
        let step = walk.next()
        while (!step.done) {
            const input = yield step.value
            if (step.value.type !== 'breath' || state.motionProtocol || (basis && basis !== state.deps.space.sample())) {
                state.reuseStroke = false
            }
            step = walk.next(input)
        }
    } finally {
        walk.return()
    }
}

export function saveStroke(state, site, path) {
    const trace = state.traceBuilder
    if (!path || state.motionProtocol || state.truncated || trace?.truncatedAtTail || path.points.length > 4096 ||
        (trace && trace.pointCount !== path.points.length) ||
        (state.cueLedger && state.cueLedger.segmentCount !== path.points.length - 1)) return
    state.localStroke = {
        ...site, admission: state.sourceAdmission, tag: state.callTag,
        commands: state.commandCount, reductions: state.reductions, recurses: state.recurseCount,
        walkSteps: state.walkSteps,
        transform: copyPose(state.transform), lines: [...state.beatLines],
        points: Object.freeze(path.points.map(point => Object.freeze([...point]))),
        tags: path.tags && Object.freeze(path.tags.slice()),
        spans: trace && Object.freeze(Array.from(tracePoints(trace.seal()), point => point.span)),
        traceSpan: state.traceSpan, stmtTag: state.stmtTag,
        ledger: state.cueLedger, version: state.cueLedger?.version, cueStep: state.cueStep,
    }
}

export function replayStroke(state, site, stroke) {
    const saved = state.previousStroke
    if (saved?.plan !== site.plan || !site.inputs.every((value, i) => Object.is(value, saved.inputs[i])) ||
        saved.admission !== state.sourceAdmission || saved.tag !== state.callTag ||
        saved.commands > state.maxCommands || (state.maxReductions && saved.reductions > state.maxReductions) ||
        saved.ledger?.version !== saved.version || Boolean(saved.ledger) !== Boolean(state.cueLedger)) return false

    const points = saved.points
    if (state.strokeMax && points.length >= state.strokeMax) return false
    if (state.traceBuilder && (!saved.spans || !state.traceBuilder.seedLocalStroke(
        points, state.deps.space.sample().toWorldPoint, saved.spans))) return false
    state.transform = copyPose(saved.transform)
    state.commandCount = saved.commands
    state.walkSteps = saved.walkSteps
    if (state.breakOwner) state.breakOwner.walkSteps += saved.walkSteps
    state.reductions = saved.reductions
    state.recurseCount = saved.recurses
    state.traceSpan = saved.traceSpan
    state.stmtTag = saved.stmtTag
    state.beatLines = new Set(saved.lines)
    state.localStroke = saved
    stroke.path = inkPath(state.pen, points)
    if (saved.tags) stroke.path.tags = saved.tags
    return true
}
