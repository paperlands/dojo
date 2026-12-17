import { contractOf } from './commands.js'
import { formOf } from './forms.js'
import { Evaluator } from './mafs/evaluate.js'
import { isNumericLiteral } from './mafs/number.js'
import { Parser } from './mafs/parse.js'
import { argumentRange, parseProgram } from './parse.js'
import { SE3 } from './se3.js'
import { compileStroke } from './stroke_plan.js'
import { findRootLoopNodeAtLine } from './trial_reading.js'
import { sightingsAtLine } from './witness.js'

const isTurn = name => formOf(name)?.slots?.[0]?.kind === 'angle' && contractOf(name)?.strokeSpace === 'local'

function localTurn(source, line) {
    const body = parseProgram(source)
    const deps = { mathParser: new Parser(), mathEvaluator: new Evaluator() }
    const plan = compileStroke(body, { deps, functions: Object.create(null) }, {})
    if (!plan || plan.world || plan.time) return null
    const target = findRootLoopNodeAtLine(body, line)?.node
    if (target?.type !== 'Call' || !isTurn(target.value) || target.children.length > 1) return null
    if (target.children.length && !isNumericLiteral(target.children[0].value)) return null
    return { action: contractOf(target.value).fn, range: argumentRange(body, target, 0) }
}

export function turnResponse(trial, line) {
    const { witness, terminalPose } = trial
    if (!complete(trial) || !witness || witness.truncated || witness.filtered) return null
    const turns = sightingsAtLine(witness, line).filter(s => s.nodeType === 'Call')
    if (!turns.length || turns.length > 16 || turns.some(s => !s.rotation || !s.endPosition || !s.endRotation ||
        s.frameName !== 'detached' || s.callDepth || !isTurn(s.nodeValue))) return null
    const turn = localTurn(witness.experiment.source, line)
    if (!turn) return null
    const { action, range } = turn
    const spans = turns.map((turn, i) => {
        const exit = { position: turn.endPosition, rotation: turn.endRotation }
        return SE3.compose(SE3.invert(exit), turns[i + 1] ?? terminalPose)
    })
    const origin = SE3.clone(turns[0])
    const at = degrees => {
        let pose = origin
        for (const span of spans) pose = SE3.compose(action({ transform: pose }, degrees).transform, span)
        return pose
    }
    return { at, range, occurrences: turns.length }
}

function complete({ status, extent, cue, basis }) {
    return status === 'ready' && extent === 'finished' && !cue?.segmentsOverflow &&
        basis.kind === 'full-source' && basis.seedPolicy === 'deterministic' && !basis.focus && !basis.allowSideEffects
}

