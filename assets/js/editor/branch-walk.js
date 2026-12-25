import { canonicalCommandName, LINEAR_COMMANDS } from '../turtling/command_words.js'
import { measureOf } from './movement-reading.js'
import { sameVec3 } from '../turtling/vec3.js'
import { hasMovement } from '../turtling/witness.js'

const command = move => canonicalCommandName(move.nodeValue)
const argument = move => move.terms?.find(t => t.argument && t.slot === 0)

function retrace(call, member) {
    const path = call.moves.filter(hasMovement)
    const [out, back] = path
    if (path.length !== 2 || !out.drew || back.drew || out.sweep || back.sweep ||
        !LINEAR_COMMANDS.has(command(out)) || !LINEAR_COMMANDS.has(command(back)) ||
        !sameVec3(out.position, back.endPosition) || !sameVec3(out.endPosition, back.position)) return null
    if (member.moves.some(move => move.drew && move !== out)) return null
    return { out, back }
}

function supports(parent, call) {
    return parent?.back && call.moves.length && call.moves[0].seq > parent.out.seq &&
        call.moves.at(-1).seq < parent.back.seq && sameVec3(parent.out.endPosition, call.moves[0].position)
}

export function branchWalk(witness, members, { calls, steps: recorded }) {
    if (!recorded.length || !calls.some(call => call.parent != null) ||
        calls.some(call => !call.row.returnPose || call.row.displaced)) return null
    const branches = new Map(), outward = Object.create(null), resumes = new Map()
    let retracing = true
    for (const call of calls) {
        const { row, index, parent, resume, start, end } = call
        const pair = retrace(call, members[index])
        if (!pair || (parent != null && !supports(branches.get(parent), call))) retracing = false
        const caller = parent == null ? null : Object.freeze({
            line: row.line, value: members[parent].term.value, child: members[index].term.value,
            target: resume, nextLine: call.continueAt ?? recorded[resume]?.move.line,
        })
        if (resume != null) resumes.set(resume, { caller, row, parent, start })
        branches.set(index, { ...pair, parent, caller, start, end, moves: call.moves })
        outward[index] = start
    }
    const steps = recorded.map(({ index, move }, i) => {
        const { out, back } = branches.get(index)
        const kind = move.sweep ? 'turn' : move === back ? 'back' : move.drew ? 'draw' : 'glide'
        if (retracing && move === out) outward[index] = i
        return Object.freeze({ index, move, kind, word: command(move), value: argument(move)?.value })
    })

    function at(index, cursor) {
        const member = members[index], branch = branches.get(index)
        const { caller, start, end } = branch
        const trail = []
        if (retracing) {
            for (let i = branch.parent; i != null; i = branches.get(i).parent) trail.push(branches.get(i).out)
            trail.reverse()
        }
        const step = steps[cursor]
        if (step?.index === index) {
            const { move, kind, value } = step
            if (retracing && move.seq > branch.out.seq && move.seq < branch.back.seq) trail.push(branch.out)
            const previous = resumes.get(cursor), leaving = resumes.get(cursor + 1)
            const waiting = leaving?.caller ?? caller
            const flow = previous?.parent === index ? { line: previous.caller.line, phase: 'down' }
                : waiting ? { line: waiting.line, phase: cursor === (leaving?.start ?? start) ? 'in' : 'wait' } : null
            const resume = leaving?.caller.value ?? null
            const compass = !retracing && cursor + 1 === end ? leaving?.row ?? member.row : null
            const measure = kind === 'glide' || (!move.sweep && !LINEAR_COMMANDS.has(step.word))
                ? null : measureOf(step, member, witness)
            return {
                action: { line: move.line, kind, value, resume, flow }, caller: waiting, move,
                cue: { trail, returning: kind === 'back', measure, compass },
            }
        }
        if (!retracing) {
            if (start === end) return null
            const lit = new Set(member.moves)
            for (let i = start; i < end; i++) {
                const { move } = steps[i]
                if (move.drew && !lit.has(move)) trail.push(move)
            }
            return { cue: { trail, compass: member.row } }
        }
        const move = branch.out
        const path = [...trail, move]
        const route = path.every(r => r.line === move.line && argument(r))
            ? { line: move.line, lengths: path.map(r => argument(r).value) } : null
        return { move, route, cue: { branch: move, trail, measure: measureOf(steps[outward[index]], member, witness) } }
    }

    return Object.freeze({
        retracing, steps: Object.freeze(steps), outward: Object.freeze(outward), at,
        values: Object.freeze(steps.map(step => members[step.index].term.value)),
        stroke: index => branches.get(index).out,
        strokes: index => branches.get(index).moves.filter(move => move.drew),
        retrace: index => branches.get(index).back,
    })
}
