import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { relationship } from '../../../assets/js/turtling/laws/section.js'
import { rational as r } from '../../../assets/js/turtling/mafs/rational.js'
import { captureProgram, pullback } from './pullback.mjs'
import { reciprocalCharts } from './charts.mjs'

const definitions = readFileSync(new URL('../../../scripts/play/charts.plang', import.meta.url), 'utf8')
const chart = expr => captureProgram(`${definitions}\nfn flight(t) ${expr}`, 'flight', 3)
const glue = (u, v) => reciprocalCharts(chart(u), chart(v))
const gate = equation => relationship(`def gate p do\n  let ${equation}\nend`)
const horizontal = gate('p.y = 0')
const addresses = hit => hit.visits.map(({ chart, input }) => `${chart}:${input}`)

test('a second chart can supply the missing pole; simplifying a partial rule cannot', () => {
    const whole = glue('q(t)', 'alt(t)').pullback(horizontal, [null])
    assert.deepEqual(addresses(whole), ['u:0', 'v:0'])
    assert.deepEqual(whole.visits.map(v => v.place[0]), [r(4n), r(1n)])
    const hole = glue('q(t)', 'q(1/t)').pullback(horizontal, [null])
    assert.deepEqual(addresses(hole), ['u:0'])
    const otherHole = glue('keep(q(t),1/t)', 'alt(t)').pullback(horizontal, [null])
    assert.deepEqual(addresses(otherHole), ['v:0'])
})

test('a cut must agree on the entire overlap, not merely on the gate', () => {
    const cut = 'keep(q(t),1/(t-2))'
    const wrong = glue(cut, 'alt(t)')
    assert.equal(wrong.kind, 'incompatible')
    assert.deepEqual(wrong.witness, r(2n))
    const valid = glue(cut, 'keep(alt(t),1/(2*t-1))')
    assert.deepEqual(addresses(valid.pullback(gate('5*p.x = 8'), [null])), ['u:-2'])
    assert.deepEqual(addresses(valid.pullback(horizontal, [null])), ['u:0', 'v:0'])
})

test('Sturm compares unnamed cuts; neither an unnamed disagreement nor unknown is agreement', () => {
    const cut = 'keep(q(t),1/(t^2-2))'
    assert.equal(glue(cut, 'keep(alt(t),1/(2*t^2-1))').kind, 'charts')
    const mismatch = glue(cut, 'keep(alt(t),1/(3*t^2-1))')
    assert.equal(mismatch.kind, 'incompatible')
    assert.equal(mismatch.witness, undefined)
    assert.equal(glue('keep(q(t),1/sin(t))', 'alt(t)').kind, 'unresolved')
    assert.equal(glue('(sin(t),0)', '(sin(1/t),0)').kind, 'unresolved')
})

test('matching horizontal hits cannot certify either the sign of y or the depth', () => {
    assert.equal(glue('q(t)', 'alt(-t)').axis, 'y')
    assert.equal(glue('(t,0)', '(1/t,0,1)').axis, 'z')
    assert.equal(glue('(t,0)', '(1/t,0,0)').kind, 'charts')
})

test('four local names, two visits, one place; the two origins are never identified', () => {
    const folded = glue('fold(t)', 'fold(t)')
    const seam = folded.pullback(gate('p.x = 0'), [null])
    assert.deepEqual(addresses(seam), ['u:0', 'v:0'])
    assert.deepEqual(seam.visits[0].place, seam.visits[1].place)
    const overlap = gate('5*p.x = 2')
    const pair = folded.pullback(overlap, [null])
    assert.deepEqual(addresses(pair), ['u:1/2', 'u:2'])
    assert.deepEqual(pair.visits[0].place, pair.visits[1].place)
    const one = glue('keep(fold(t),1/(t-2))', 'keep(fold(t),1/(2*t-1))')
    assert.deepEqual(addresses(one.pullback(overlap, [null])), ['u:1/2'])
})

test('an exact seam survives beside two unnamed overlap roots without counting them twice', () => {
    const u = chart('q(t^2)'), v = chart('alt(t^2)')
    const oblique = gate('2*p.y = p.x-1')
    assert.equal(pullback(oblique, [null], u).count, 2)
    assert.equal(pullback(oblique, [null], v).count, 3)
    for (const pair of [[u,v], [v,u]]) {
        const hit = reciprocalCharts(...pair).pullback(oblique, [null])
        assert.equal(hit.count, 3)
        assert.equal(hit.visits, undefined)
    }
    const hit = reciprocalCharts(u,v).pullback(oblique, [null])
    assert.deepEqual(hit.seam, { chart: 'v', input: r(0n), place: [r(1n), r(0n), r(0n)] })
    assert.equal(hit.affine.rank(r(0n)), 1)
})

test('a whole family reports seam membership separately, respecting the gate’s own guard', () => {
    const world = glue('q(t)', 'alt(t)')
    const circle = world.pullback(gate('(p.x-2.5)^2+p.y^2 = 2.25'), [null])
    assert.equal(circle.kind, 'family')
    assert.deepEqual(circle.affine.except, [])
    assert.equal(circle.seam.chart, 'v')
    const guarded = world.pullback(gate('p.y/p.y = 1'), [null])
    assert.deepEqual(guarded.affine.except, [r(0n)])
    assert.equal(guarded.seam, null)
})

test('the same world answers new held inputs without lending out its cached origin', () => {
    const world = glue('q(t)', 'alt(t)')
    const level = relationship(`def level p h do
  let p.x = h
end`)
    const first = world.pullback(level, [null, 1])
    assert.deepEqual(addresses(first), ['v:0'])
    first.visits[0].place[0] = r(4n)
    assert.deepEqual(addresses(world.pullback(level, [null, 4])), ['u:0'])
    assert.deepEqual(addresses(world.pullback(level, [null, 1])), ['v:0'])
    assert.equal(world.pullback(level, [null, 1], { nonzero: ['y'] }).count, 0)
})

test('invalid chart inputs cannot manufacture a domain disagreement', () => {
    assert.equal(reciprocalCharts(null, null).kind, 'unresolved')
    assert.equal(reciprocalCharts(chart('q(t)'), null).kind, 'unresolved')
    assert.equal(glue('keep(t,1/(t-2))', '(1/t,0)').kind, 'unresolved')
    assert.equal(glue('(1/t,0)', 'keep(t,1/(t-2))').kind, 'unresolved')
})

test('a chart swap does not hide an exact origin behind a cubic', () => {
    const one = gate('p.x^2+p.x = 2')
    assert.deepEqual(addresses(glue('q(t)', 'alt(t)').pullback(one, [null])), ['v:0'])
    assert.deepEqual(addresses(glue('alt(t)', 'q(t)').pullback(one, [null])), ['u:0'])
    const u = '((t^4+t^2-3)/(t^4+1),0)', v = '((1+t^2-3*t^4)/(1+t^4),0)'
    const three = gate('p.x = 1')
    assert.deepEqual(addresses(glue(u,v).pullback(three, [null])), ['u:-2', 'u:2', 'v:0'])
    assert.deepEqual(addresses(glue(v,u).pullback(three, [null])), ['u:-1/2', 'u:0', 'u:1/2'])
})
