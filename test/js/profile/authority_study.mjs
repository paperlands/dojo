import assert from 'node:assert/strict'
import { startObservatory } from '../../../assets/js/turtling/profile/observatory.js'
import { inventory } from '../../../assets/js/turtling/profile/observatory_model.js'
import { walk } from '../laws/walk.mjs'
import { complete, cross } from './inquiry.mjs'

export const experiments = () => cross({ origin: ['relative', 'world'], coefficient: ['inside', 'passed'] })

function score({ coefficient, origin }) {
    const passed = coefficient === 'passed'
    return `let A
let B
let bias=10
as gate do
  fn read(p${passed ? ',k' : ''}) p.x${origin === 'relative' ? '-my.x' : ''}+${passed ? 'k' : 'bias'}
  wait 1
  let bias=10
  wait 1
  let bias=91
  wait 1
  jmp 3
end
let moved=A.x
let answer=gate.read(B${passed ? ',bias' : ''})`
}

function observe(program, record) {
    const { s, host, point, move, advance } = walk(program)
    const id = s.bindings.readoutId(host, 'answer')
    const names = {
        ['r' + s.bindings.readoutId(host, 'bias')]: 'host.bias',
        ['f' + point('gate').id]: 'gate',
        ['f' + point('B').id]: 'B',
    }
    const observer = record && startObservatory({ scheduler: s })
    const values = [], cuts = []
    const sample = () => {
        values.push(s.readouts.value(id))
        if (observer) cuts.push(observer.read().total)
    }
    try {
        move('B', 7, 0)
        sample()
        for (const x of [1, 2, 3]) {
            move('A', x, 0)
            sample()
        }
        for (const time of [1000, 2000, 3000]) {
            advance(time)
            sample()
        }
        const capture = observer && { ...observer.read(), world: inventory({ scheduler: s }) }
        return { values, cuts, id, names, capture }
    } finally {
        if (observer) observer.stop()
    }
}

export function check({ spec, values, cuts, id, names, capture }) {
    const events = complete(capture)
    assert.equal(cuts.length, 7)
    assert.equal(values.length, cuts.length)
    assert.equal(cuts.at(-1), events.length)
    const turns = cuts.map((end, i) => {
        const start = i ? cuts[i - 1] : 0
        assert.ok(start < end)
        const window = events.slice(start, end)
        if (i < 4) assert.deepEqual(window.filter(e => e.stage === 'reply').map(e => e.status), ['accept'])
        return window.filter(e => e.stage === 'readout' && e.node === id)
    })
    const first = turns[0].at(-1)
    const equal = turns[4].at(-1)
    assert.ok(first && equal, 'missing supplier observation')
    assert.equal(first.definition, equal.definition)
    assert.deepEqual(first.dependencies.map(key => names[key]), ['host.bias'])
    assert.equal(equal.dependencies.length, 1)
    assert.equal(equal.changed, false)
    const suppliers = [...first.dependencies, ...first.roles.from.frames].map(key => names[key]).sort()
    assert.deepEqual(suppliers, ['B', 'gate', 'host.bias'])
    const work = turns.slice(1, 4).map(turn => turn.filter(e => e.work === 'evaluate').length)
    const switched = first.dependencies[0] !== equal.dependencies[0]
    return [{
        label: spec.coefficient + '/' + spec.origin,
        seen: { values: values.slice(0, 5), suppliers, work, switched },
        answers: { next: values[5], step: values[6] - values[5] },
        note: 'answer #' + first.seq + ' → #' + equal.seq + ' · ' + first.dependencies[0] + ' → ' + equal.dependencies[0],
    }]
}

export function compare(spec) {
    const program = score(spec)
    const history = { spec, program, ...observe(program, true) }
    assert.deepEqual(history.values, observe(program, false).values)
    return { history, trials: check(history) }
}
