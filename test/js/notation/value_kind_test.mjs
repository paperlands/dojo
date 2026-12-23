import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Evaluator } from '../../../assets/js/turtling/mafs/evaluate.js'
import { Parser, heldValue } from '../../../assets/js/turtling/mafs/parse.js'
import { valueKey } from '../../../assets/js/turtling/mafs/value.js'
import { kindOf, sameValue, TowerRefusal } from '../../../assets/js/turtling/mafs/tower.js'
import { printTree } from '../../../assets/js/turtling/mafs/print.js'
import { format } from '../../../assets/js/turtling/numerics.js'
import { snapshotFact } from '../../../assets/js/turtling/observation.js'
import { evaluateCandidate } from '../../../assets/js/turtling/detached_eval.js'
import { formatSightingLabel } from '../../../assets/js/turtling/witness.js'
import { formatReading } from '../../../assets/js/editor/series-reading.js'

function algebra() {
    const parser = new Parser(), evaluator = new Evaluator()
    evaluator.userFunctions = parser.userspace
    return { parser, evaluator, ev: source => evaluator.run(parser.parse(source), {}) }
}

test('a captured point admits translation and refuses scaling just as the supplied point does', () => {
    const { parser, ev } = algebra()
    const p = ev('(1/3, 1/2)')
    parser.defineFunction('origin', 'p', { p })
    parser.defineFunction('move(v)', 'origin+v')
    parser.defineFunction('difference(q)', 'p-q', { p })
    p[0] = 99
    assert.equal(kindOf(ev('origin')), 'point')
    assert.ok(sameValue(ev('move([2/3, 1/2])'), ev('(1,1)')))
    assert.ok(sameValue(ev('difference((1/3,1/2))'), ev('[0,0]')))
    for (const expr of ['origin*2', 'origin+(1,2)']) assert.throws(() => ev(expr), TowerRefusal)
})

test('replay separates equal coordinates of different kinds, even under nesting', () => {
    const { ev } = algebra()
    const read = p => evaluateCandidate('label p', { env: { vars: { p } }, witness: { terms: true } })
    const p = ev('[(1/3, 1/2),]'), v = ev('[[1/3, 1/2],]')
    const point = read(p), vector = read(v)
    assert.equal(point.status, 'ready')
    assert.equal(vector.status, 'ready')
    assert.notEqual(point.basis.digest, vector.basis.digest)
    assert.equal(point.basis.digest, read(ev('[(2/6, 2/4),]')).basis.digest)
    assert.equal(vector.basis.digest, read([[ev('1/3'), ev('1/2')]]).basis.digest)
    assert.ok(sameValue(point.basis.vars.p, p))
    assert.ok(sameValue(point.witness.sightings[0].vars.p, p))
    assert.ok(Object.isFrozen(point.basis.vars.p[0]))
    assert.match(formatSightingLabel(point.witness.sightings[0]), /p = \[\(1\/3, 1\/2\),\]/)
    const scale = p => evaluateCandidate('label p*2', { env: { vars: { p } } })
    assert.equal(scale(v[0]).status, 'ready')
    assert.equal(scale(p[0]).status, 'refused')
})

test('a detached input cannot supply its kind through a getter', () => {
    let reads = 0
    const p = Object.defineProperty([1,2], 'kind', { get() { reads++; return 'point' } })
    assert.equal(kindOf(heldValue(p)), 'vector')
    assert.equal(kindOf(snapshotFact(p)), 'vector')
    assert.equal(JSON.stringify(p, valueKey), '[1,2]')
    const result = evaluateCandidate('label p', { env: { vars: { p } } })
    assert.equal(reads, 0)
    assert.equal(result.status, 'unavailable')
    assert.equal(result.reason, 'invalid-vars')
})

test('a frozen observation retains exact components and the enclosing kind', () => {
    const { ev } = algebra()
    const p = ev('(1/3, 1/2)')
    const fact = snapshotFact({ p })
    assert.ok(Object.isFrozen(fact.p))
    assert.ok(sameValue(fact.p, p))
    p[0] = 99
    assert.equal(format(fact.p), '(1/3, 1/2)')
})

test('tuple notation communicates the same structure at each reading', () => {
    for (const text of ['(1/3, 2)', '[1/3, 2]', '(1/3,)', '[1/3,]', '[(2,), [1/3,]]']) {
        const { ev, parser, evaluator } = algebra()
        const p = ev(text)
        parser.defineFunction('held', 'p', { p })
        assert.equal(format(p), text)
        assert.equal(formatReading(p), text)
        assert.equal(evaluator.interpolate('[p]', { p }), text)
        for (const tree of [parser.parse(text), parser.parse('held')]) {
            assert.ok(sameValue(ev(printTree(tree)), p), printTree(tree))
        }
    }
})

test('each source slot is evaluated once; the result is data, not a second slot', () => {
    const { evaluator } = algebra()
    let reads = 0
    const context = { v: '[other]', get other() { reads++; return 7 } }
    assert.equal(evaluator.interpolate('v=[v], other=[other]', context), 'v=[other], other=7')
    assert.equal(reads, 1)
    assert.equal(evaluator.interpolate('kept [v]', { v: '[2+3]' }), 'kept [2+3]')
    assert.equal(evaluator.interpolate('[[1/3, 1/2]] [(2,)]', {}), '[1/3, 1/2] (2,)')
    assert.equal(evaluator.interpolate('[abs[abs[-5]]]', {}), '5')
})
