import { createInterface } from 'node:readline/promises'
import { pathToFileURL } from 'node:url'
import { fork } from '../laws/harness.mjs'
import { walk } from '../laws/walk.mjs'
import { createObservation } from '../../../assets/js/turtling/optics.js'
import { distanceReading, overTime, position, sum } from '../../../assets/js/turtling/quantity.js'

const invitation = `let A = when "first" d do
  speed abs(d)
  fw d
end
jmp 3
let B = when "second" d do
  speed abs(d)
  fw d
end
shout "first" 10
shout "second" 12`

function rates(q, component = x => x) {
    const { left, at, right, status } = q.rateAt(1)
    function read(answer) {
        if (!answer) return 'not observed'
        return answer.rate == null ? 'unknown' : component(answer.rate)
    }
    return [read(left), status === 'known' ? read(at) : status, read(right)]
}

export function atTurn([a, b]) {
    const A = overTime(position, a), B = overTime(position, b)
    return {
        A: rates(A, v => v[0]),
        B: rates(B, v => v[0]),
        gap: rates(overTime(distanceReading, a, b)),
        midpoint: rates(overTime(sum, A, B), v => v[0] / 2),
    }
}

export function openTurn() {
    const w = walk(invitation)
    const frames = ['A', 'B'].map(w.point)
    function histories(ms) {
        w.advance(ms)
        return createObservation(w.s, ms).histories(frames)
    }
    const before = histories(1000)
    let chosen = false
    function choose(a, b, pause = false) {
        if (chosen) throw new Error('This turn has been taken.')
        if (![a, b].every(n => Number.isInteger(n) && n !== 0 && Math.abs(n) <= 100)) {
            throw new Error('Give two nonzero whole steps from -100 to 100.')
        }
        chosen = true
        const guest = `${pause ? 'wait 0.001\n' : ''}shout "first" ${a}
shout "second" ${b}`
        w.s.hotSwapChild('guest', fork('guest', guest))
        return histories(1500)
    }
    return { before, choose }
}

function show(histories) {
    console.table(Object.fromEntries(Object.entries(atTurn(histories)).map(([name, [left, at, right]]) =>
        [name, { incoming: left, 'at 1 s': at, outgoing: right }])))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const { before, choose } = openTurn()
    console.log('At one second A is at 10 and B at 15. The next walk is yours to choose.')
    console.log('Which rate can you keep while changing both velocities?')
    show(before)
    const lines = createInterface({ input: process.stdin, output: process.stdout })
    try {
        const answer = await lines.question('Give A and B a signed step each for the next second (two nonzero integers, -100 to 100): ')
        const steps = answer.trim().split(/\s+/).map(Number)
        if (steps.length !== 2) throw new Error('Expected two steps.')
        console.log(process.argv.includes('--pause') ? 'After 1 ms of rest:' : 'After your choice:')
        show(choose(...steps, process.argv.includes('--pause')))
    } catch (error) {
        console.error(error.message)
        process.exitCode = 1
    } finally {
        lines.close()
    }
}
