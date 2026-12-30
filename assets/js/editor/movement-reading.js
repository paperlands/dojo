import { canonicalCommandName, LINEAR_COMMANDS, TURN_COMMANDS } from '../turtling/command_words.js'
import { finiteScalar } from '../turtling/mafs/number.js'
import { hasMovement, originOf } from '../turtling/witness.js'

const argument = (move, slot = 0) => move.terms?.find(t => t.argument && t.slot === slot)

export function singleMovement(witness, moves, member) {
    let move
    for (const row of moves) {
        if (!row.sweep && !hasMovement(row)) continue
        if (move) return null
        move = row
    }
    return move ? movementReading(move, member, witness) : null
}

export function movementReading(move, member = null, witness = null) {
    const word = canonicalCommandName(move.nodeValue)
    if (!move.sweep && !LINEAR_COMMANDS.has(word)) return null
    const kind = move.sweep ? 'turn' : move.drew ? 'draw' : 'back'
    const step = { move, kind, word, value: argument(move)?.value }
    return { measured: move, measure: measureOf(step, member, witness) }
}

function carries(witness, move, binding) {
    let write = argument(move)?.write
    while (write && write !== binding) {
        const source = originOf(witness, write)
        if (!source?.invocation) return false
        write = argument(source, write.slot)?.write
    }
    return write === binding
}

function measureOf(step, member, witness) {
    const { move, kind, value, word } = step
    if (member && kind === 'draw' && (member.application || !carries(witness, move, member.write))) {
        if (!member.application && !member.moves.includes(move) && !member.moves.some(r => r.condition != null)) return null
        if (!finiteScalar(member.term.value)) return null
        const name = member.write?.name ?? member.term.name ?? member.application?.rule.name
        return { name, value: member.term.value, back: false }
    }
    if (!finiteScalar(value)) return null
    if (kind === 'turn' && !TURN_COMMANDS.has(word) && word !== 'dive' && word !== 'roll') return null
    return { value, back: kind === 'back' }
}

export { measureOf }
