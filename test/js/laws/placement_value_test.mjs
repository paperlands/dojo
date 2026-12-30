import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AUTHORED, withPayload } from '../../../assets/js/turtling/laws/authored.js'
import { bindDeclaration, bindLaw, createLawStore, fixedPosition, reviseLaw } from '../../../assets/js/turtling/laws/replacement.js'
import { lawViolation } from '../../../assets/js/turtling/laws/verdict.js'
import { walk } from './walk.mjs'

const pin = { feature: 'position', endpoints: [1], scope: 3, frame: 3, predicate: [1, 2, 3], sourceIds: [9] }
const rebuild = (law, value) => bindLaw({ ...law, expression: withPayload(law.expression, value) })

function checkRevision(before, after, value) {
    assert.deepEqual(after, rebuild(before, value))
    assert.notEqual(after, before)
    assert.notEqual(after.expression, before.expression)
    assert.equal(after.predicate, after.expression.value)
    assert.equal(after.expression.references, before.expression.references)
    for (const key of ['address', 'endpoints', 'sourceIds', 'owner', 'cue', 'guards', 'bounds', 'witnesses'])
        assert.equal(after[key], before[key], key)
    for (const part of [after, after.expression, after.expression.references, after.endpoints, after.sourceIds, after.predicate])
        assert.ok(Object.isFrozen(part))
}

for (const [binding, value] of [
    [pin, [4, 5, 6]],
    [{ ...pin, feature: 'coordinate', axis: 'y', op: '<=', predicate: 0 }, 5],
]) {
    test(binding.feature + ' changes value without changing declaration or historical incidence', () => {
        const store = createLawStore()
        const owner = { line: 3 }, cue = { name: 'pin' }
        const key = store.apply(bindDeclaration({ ...binding, owner, cue, witnesses: [12] }))
        const before = store.lawAt(key)
        const early = [store.endpointSnapshot(), store.incidentSnapshot()]
        const adjacent = bindLaw({ feature: 'distance', endpoints: [1, 2], predicate: 3 })
        const other = store.lawAt(store.apply(adjacent))
        const middle = store.incidentSnapshot()
        const proposed = reviseLaw(before, value)
        checkRevision(before, proposed, value)
        assert.equal(store.lawAt(key), before)
        store.apply(proposed)
        const after = store.lawAt(key)
        checkRevision(before, after, value)
        assert.deepEqual(before.predicate, binding.predicate)
        assert.equal(store.ownerOf(key), owner)
        assert.deepEqual(store.active(), [after, other])
        for (const snapshot of early) assert.deepEqual(snapshot.get(1), [before])
        assert.deepEqual(middle.get(1), [before, other])
        for (const snapshot of [store.endpointSnapshot(), store.incidentSnapshot()]) {
            assert.deepEqual(snapshot.get(1), [after, other])
            assert.equal(snapshot.get(1)[0], after)
        }
        store.applyAll([proposed])
        assert.notEqual(store.lawAt(key), after)
        assert.equal(store.replaceAll([[after, before]]), false)
        assert.equal(store.version, 4)
        store.retractIdentity(9)
        assert.deepEqual(store.active(), [other])
    })
}

test('a revised point owns its sample; a spread copy cannot inherit the binding proof', () => {
    const source = [4, 5, 6]
    const law = reviseLaw(bindDeclaration(pin), source)
    source[0] = 40
    assert.deepEqual(law.predicate, [4, 5, 6])
    assert.equal(fixedPosition(law), 1)
    const store = createLawStore()
    const fake = Object.freeze({ ...law, expression: { ...law.expression, references: [2] } })
    const stored = store.lawAt(store.apply(fake))
    fake.expression.references[0] = 7
    assert.equal(fixedPosition(stored), null)
    assert.equal(store.incidentSnapshot().get(2)[0], stored)
    assert.equal(store.endpointSnapshot().get(2), undefined)
    assert.equal(fixedPosition(reviseLaw(law, [1, 2, Infinity])), null)
})

test('binding samples each array once, without inheriting its accessors or map method', () => {
    let id = 1, reads = 0
    const refs = Object.assign([1], { id: 8, children: [], map() { return this } })
    Object.defineProperty(refs, '0', { get: () => id })
    const point = Object.assign([1, 2, 3], { id: 9, children: [] })
    const expression = { type: 'position', references: refs, get value() { return ++reads === 1 ? point : null } }
    const store = createLawStore()
    const law = store.lawAt(store.apply(bindDeclaration({ ...pin, expression })))
    id = null
    point[0] = null
    assert.equal(reads, 1)
    assert.equal(fixedPosition(law), 1)
    assert.deepEqual(law.expression.value, [1, 2, 3])
    assert.deepEqual(reviseLaw(law, [7, 8, 9]).expression.references, [1])
})

test('a method changed while copying the point forces rebinding without replaying the iterator', () => {
    const law = bindDeclaration(pin)
    let visits = 0
    const value = [4, 5, 6]
    value[Symbol.iterator] = function () {
        visits++
        AUTHORED.position.inputs = () => [2]
        return this.values()
    }
    try {
        const next = reviseLaw(law, value)
        assert.equal(visits, 1)
        assert.deepEqual(next.endpoints, [2])
        assert.equal(fixedPosition(next), null)
    } finally { delete AUTHORED.position.inputs }
})

test('the gate reuses the owned request, never an earlier world reading or an earlier term method', () => {
    const old = bindDeclaration(pin)
    const next = reviseLaw(old, [4, 5, 6])
    const registry = new Map([[1, { id: 1 }]])
    const gate = (law, position) => lawViolation([law], null, registry, { position })
    assert.equal(gate(old, () => [1, 2, 3]).status, 'valid')
    assert.equal(gate(next, () => [1, 2, 3]).status, 'violation')
    assert.equal(gate(next, () => [4, 5, 6]).status, 'valid')
    assert.equal(gate(next, () => null).status, 'cannot-measure')
    const forged = { ...next, expression: { ...next.expression, value: [NaN, 5, 6] } }
    assert.equal(gate(forged, () => [4, 5, 6]).status, 'cannot-measure')

    const { term } = AUTHORED.position
    const change = () => {
        AUTHORED.position.term = () => old.expression
        return [4, 5, 6]
    }
    try {
        const actual = gate(next, change)
        AUTHORED.position.term = term
        assert.deepEqual(actual, gate({ ...next }, change))
        assert.equal(actual.status, 'violation')
    } finally { AUTHORED.position.term = term }
})

test('a custom payload or a self-restoring binding method can change the target', () => {
    const row = AUTHORED.position
    const { replacePayload, address } = row
    const original = bindDeclaration(pin)
    const value = [7, 8, 9]
    try {
        row.replacePayload = (term, next) => ({ ...term, references: [2], value: next })
        const redirected = reviseLaw(original, value)
        assert.deepEqual(redirected, rebuild(original, value))
        assert.notEqual(redirected.address, original.address)
        assert.deepEqual(redirected.sourceIds, [2, 1, 9])
        row.replacePayload = replacePayload
        row.inputs = () => { delete row.inputs; return [2] }
        const shifted = bindDeclaration(pin)
        assert.equal(fixedPosition(shifted), null)
        assert.deepEqual(reviseLaw(shifted, value), rebuild(shifted, value))
        row.address = () => { row.address = address; return [99] }
        const aliased = bindDeclaration(pin)
        assert.notEqual(aliased.address, original.address)
        assert.equal(fixedPosition(aliased), null)
        assert.deepEqual(reviseLaw(aliased, value), rebuild(aliased, value))
    } finally {
        row.replacePayload = replacePayload
        row.address = address
        delete row.inputs
    }
})

test('live point and coordinate drivers preserve the declaration through a round trip', () => {
    const w = walk('let A\nlet B=(A.x+1,3,0)\nlet C\nlet C.x=A.x+3\nwait 2')
    w.advance(500)
    const initial = w.s.laws.active()
    assert.equal(initial.length, 2)
    for (const x of [4, -2, 0]) {
        w.move('A', x, 0)
        w.advance(500)
        for (const law of initial) {
            const next = w.s.laws.lawAt(law.address)
            checkRevision(law, next, law.feature === 'position' ? [x + 1, 3, 0] : x + 3)
        }
    }
})
