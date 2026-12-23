import test from 'node:test'
import assert from 'node:assert/strict'
import { at, buildWorld, drive, fork, worldOf } from './harness.mjs'
import { near } from './walk.mjs'
import { parseProgram } from '../../../assets/js/turtling/parse.js'
import {
    lampOccurrences, lampSelect, lampExact, lampFormatExact,
    exactLawWeights, exactLawWeightsEqual,
} from '../../../assets/js/turtling/laws/use_lamp.js'
import {
    rational, exactToString, exactEquals, exactScale,
} from '../../../assets/js/turtling/laws/exact.js'

function mounted(source) {
    const s = buildWorld({ trace: true, clock: () => 0 })
    const h = s.hotSwapChild('host', fork('host', source))
    drive(s)
    assert.deepEqual(s.errors, [])
    const point = name => h.children.get(name)
    const poseOfFor = overrides => target => {
        const frame = target && typeof target === 'object' ? target : s.registry.get(target)
        const name = frame?.name
        if (name && Object.hasOwn(overrides, name)) return { position: [...overrides[name], 0, 0] }
        const position = frame ? worldOf(frame) : null
        return position ? { position } : null
    }
    const factorUse = () => s.laws.active().find(l => l.feature === 'affine')?.expression?.live?.factors?.[0] ?? null
    return { s, h, point, poseOfFor, factorUse }
}

test('Lamp: the cubic bound occurrence reads under hypothetical configurations without moving paper', () => {
    const w = mounted(`def rig a m b q do
  let k=q*(b.x/30)
  let m.position-a.position=k*(b.position-a.position)
end
let A=(0,0)
jmp 30
let B
jmpto 10 0
let M
let fig = rig A M B (B.x/90)
let trail = trace B`)
    const B = w.point('B'), M = w.point('M')
    const use = w.factorUse()
    assert.ok(use?.tree, 'the bound use retains its expression tree')
    assert.equal(use.print(), 'q*(b.x/30)')
    const run = w.point('fig').runIncarnation
    const readings = []
    for (const b of [30, 45, 60]) {
        const poseOf = w.poseOfFor({ B: [b] })
        const q = lampSelect(use, 'q', poseOf)
        const part = lampSelect(use, 'b.x/30', poseOf)
        const whole = lampSelect(use, 'q*(b.x/30)', poseOf)
        readings.push({ b, q: q.reading.value, part: part.reading.value, whole: whole.reading.value,
            qExact: lampFormatExact(q.exact), partExact: lampFormatExact(part.exact), wholeExact: lampFormatExact(whole.exact) })
    }
    assert.deepEqual(readings.map(r => [r.b, r.q, r.part, r.whole]), [
        [30, rational(1n,3n), 1, rational(1n,3n)],
        [45, rational(1n,2n), rational(3n,2n), rational(3n,4n)],
        [60, rational(2n,3n), 2, rational(4n,3n)],
    ])
    assert.deepEqual(readings.map(r => [r.qExact, r.partExact, r.wholeExact]), [
        ['1/3', '1', '1/3'],
        ['1/2', '3/2', '3/4'],
        ['2/3', '2', '4/3'],
    ])
    assert.equal(worldOf(B)[0], 30)
    assert.equal(worldOf(M)[0], 10)
    assert.deepEqual(w.s.readScalar('trail').value.runs, [])
    assert.equal(w.point('fig').runIncarnation, run)
})

test('Lamp: the retained tree reads after every parser epoch is invalidated and parsing is forbidden', () => {
    const w = mounted(`def rig a m b q do
  let k=q*(b.x/30)
  let m.position-a.position=k*(b.position-a.position)
end
let A=(0,0)
jmp 30
let B
jmpto 10 0
let M
let fig = rig A M B (B.x/90)`)
    const use = w.factorUse()
    const parsers = new Set()
    for (const frame of w.s.registry.values()) if (frame.deps?.mathParser) parsers.add(frame.deps.mathParser)
    for (const parser of parsers) {
        parser.epoch = (parser.epoch ?? 0) + 1
        parser.parse = () => { throw new Error('parser called during bound reading') }
    }
    const poseOf = w.poseOfFor({ B: [60] })
    assert.deepEqual(lampSelect(use, 'q', poseOf).reading.value, rational(2n, 3n))
    assert.equal(lampSelect(use, 'b.x/30', poseOf).reading.value, 2)
    assert.deepEqual(lampSelect(use, 'q*(b.x/30)', poseOf).reading.value, rational(4n, 3n))
    assert.equal(lampFormatExact(lampExact(use, 'q*(b.x/30)', poseOf)), '4/3')
    assert.ok(lampOccurrences(use, poseOf).some(entry => entry.text === 'b.x/30'))
})

test('Lamp: nested linear occurrences read 30, 90, 180 from the same bound tree', () => {
    const w = mounted(`def rig a m b q do
  let k=2*(3*(b.x-a.x))/180
  let m.position-a.position=k*(b.position-a.position)
end
let A=(0,0)
jmp 30
let B
jmpto 10 0
let M
let fig = rig A M B (B.x/90)`)
    const use = w.factorUse()
    assert.equal(use.tree.type, 'operator')
    const poseOf = w.poseOfFor({ A: [0], B: [30] })
    const difference = lampSelect(use, 'b.x-a.x', poseOf)
    const triple = lampSelect(use, '3*(b.x-a.x)', poseOf)
    const whole = lampSelect(use, '2*(3*(b.x-a.x))', poseOf)
    assert.equal(difference.reading.value, 30)
    assert.equal(triple.reading.value, 90)
    assert.equal(whole.reading.value, 180)
    assert.equal(difference.magnitude, null)
    assert.equal(lampFormatExact(difference.exact), '30')
    assert.equal(lampFormatExact(triple.exact), '90')
    assert.equal(lampFormatExact(whole.exact), '180')
    const moving = w.poseOfFor({ A: [0], B: [60] })
    assert.equal(lampSelect(use, '2*(3*(b.x-a.x))', moving).reading.value, 360)
    assert.equal(worldOf(w.point('B'))[0], 30)
})

test('exact interpretation: retained use and affine law forms keep rationals and exact poles', () => {
    const w = mounted(`def rig a m b q do
  let k=(b.x-30)/(b.x-60)
  let m.position-a.position=k*(b.position-a.position)
end
let A=(0,0)
jmp 90
let B
jmpto 10 0
let M
let fig = rig A M B (B.x/90)`)
    const use = w.factorUse()
    const at90 = w.poseOfFor({ B: [90] })
    const at60 = w.poseOfFor({ B: [60] })
    const at30 = w.poseOfFor({ B: [30] })
    assert.equal(lampFormatExact(use.exactAt(at90)), '2')
    assert.equal(use.exactAt(at60).ok, false)
    assert.equal(use.exactAt(at60).kind, 'undefined')
    assert.equal(lampFormatExact(use.exactAt(at30)), '0')

    for (let d = 2; d <= 64; d++) {
        const product = parseProgram(`let ${d}*(M.position-A.position)=B.position-A.position`)[0]
        const division = parseProgram(`let M.position-A.position=(B.position-A.position)/${d}`)[0]
        const a = exactLawWeights(product.meta)
        const b = exactLawWeights(division.meta)
        assert.ok(a && b, `d=${d}`)
        assert.equal(a.weights.length, 4)
        assert.ok(exactLawWeightsEqual(a, b, rational(BigInt(d))), `d=${d} exact rational equivalence`)
        assert.ok(exactEquals(b.weights[2], rational(-1n, BigInt(d))), `d=${d} keeps 1/${d} exact`)
        assert.equal(exactToString(b.weights[3]), `1/${d}`)
    }
    const third = exactLawWeights(parseProgram('let M.position-A.position=k*(B.position-A.position)')[0].meta,
        () => rational(1n, 3n))
    assert.deepEqual(third.weights.map(exactToString), ['1', '-1', '-1/3', '1/3'])
})

test('construction isolation: a relationship absent from an untaken branch cannot be activated by a hand', () => {
    const w = mounted(`def rig a m b q do
  when q > 45 do
    let k = q/90
    let m.position-a.position = k*(b.position-a.position)
  end
end
let A=(0,0)
jmp 30
let B
jmpto 10 0
let M
let fig = rig A M B B.x
let trail = trace B`)
    assert.equal(w.s.laws.active().filter(l => l.feature === 'affine').length, 0)
    assert.equal(w.point('fig').error, null)
    const answer = w.s.requestMotion(w.point('B'), at(60, 0), w.s.motionRevision, 'world')
    assert.equal(answer.kind, 'unresolved')
    assert.equal(worldOf(w.point('B'))[0], 30)
    assert.equal(worldOf(w.point('M'))[0], 10)
    assert.deepEqual(w.s.readScalar('trail').value.runs, [])
    for (let i = 1; i <= 4; i++) w.s.tick(i)
    assert.equal(worldOf(w.point('B'))[0], 30)
    assert.equal(worldOf(w.point('M'))[0], 10)
    assert.equal(w.s.laws.active().filter(l => l.feature === 'affine').length, 0)
    assert.deepEqual(w.s.readScalar('trail').value.runs, [])

    const fresh = mounted(`def rig a m b q do
  when q > 45 do
    let k = q/90
    let m.position-a.position = k*(b.position-a.position)
  end
end
let A=(0,0)
jmp 50
let B
jmpto 10 0
let M
let fig = rig A M B B.x`)
    assert.equal(fresh.s.laws.active().filter(l => l.feature === 'affine').length, 1)
    near(worldOf(fresh.point('M')), [50 * 50 / 90, 0, 0])
})

test('direct function-call binding: a user function reads hypothetical configuration without reparse or recipe execution', () => {
    const w = mounted(`fn f[t] t*B.x/90
def rig a m b do
  let k=f[1]
  let m.position-a.position=k*(b.position-a.position)
end
let A=(0,0)
jmp 30
let B
jmpto 10 0
let M
let fig=rig A M B
let trail=trace B`)
    const use = w.factorUse()
    assert.ok(use?.tree)
    assert.equal(use.print(), 'f[1]')
    assert.deepEqual(use.facetTargets, [w.point('B')], 'the function body leaf was bound at resolution, not reconstructed')
    const parsers = new Set()
    for (const frame of w.s.registry.values()) if (frame.deps?.mathParser) parsers.add(frame.deps.mathParser)
    for (const parser of parsers) {
        parser.epoch = (parser.epoch ?? 0) + 1
        parser.parse = () => { throw new Error('parser called') }
    }
    const b60 = w.poseOfFor({ B: [60] })
    assert.deepEqual(use.evaluate(b60).value, rational(2n, 3n))
    assert.equal(lampFormatExact(use.exactAt(b60)), '2/3')
    assert.equal(w.s.requestMotion(w.point('B'), at(60, 0), w.s.motionRevision, 'world').kind, 'accept')
    assert.equal(worldOf(w.point('M'))[0], 40)
    w.s.tick(1)
    assert.equal(worldOf(w.point('M'))[0], 40)
})
