import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AUTHORED, boundTerm, measureBound, nativePin, nativePlacement } from '../../../assets/js/turtling/laws/authored.js'
import { methodEpoch } from '../../../assets/js/turtling/laws/authority.js'
import { lawWorld } from '../../../assets/js/turtling/scheduler.js'
import { startObservatory } from '../../../assets/js/turtling/profile/observatory.js'
import { walk } from './walk.mjs'
import { at, worldOf } from './harness.mjs'

const score = `let X=(1,0,0)
let U=(7,0,0)
let A
let B=(A.x+1,3,0)
let C=(A.x+2,3,0)
let D=(A.x+3,3,0)
wait 2`

function interrupt(hook, wide) {
    const w = walk(score)
    w.advance(500)
    const { s, point } = w
    const x = point('X'), u = point('U')
    w.move('A', 4, 0)
    u.transform.swap(() => at(9, 0))
    const row = AUTHORED.position, { measure, propose } = row, { position } = lawWorld
    if (wide) row.propose = (env, candidates) => propose(env, candidates)
    let armed = true, uses = 0
    Object.defineProperty(x, '_cycleLocal', { configurable: true, get() {
        if (!s.root._derivedMove || !armed) return
        armed = false
        if (hook === 'reader') {
            lawWorld.position = (f, edits) => {
                lawWorld.position = position
                if (f !== u) return position(f, edits)
                uses++
                return [7, 0, 0]
            }
        } else {
            const once = (law, ctx) => {
                if (hook === 'catalog') AUTHORED.position = row
                else row.measure = measure
                if (law.endpoints[0] !== u.id) return measure(law, ctx)
                uses++
                return { status: 'valid' }
            }
            if (hook === 'catalog') AUTHORED.position = { ...row, measure: once }
            else row.measure = once
        }
    } })
    const trace = startObservatory({ scheduler: s })
    try {
        w.advance(500)
        const { events, gaps } = trace.read()
        assert.deepEqual(gaps, [])
        assert.equal(uses, 1)
        return { poses: ['U', 'B', 'C', 'D'].map(name => worldOf(point(name))[0]),
            decisions: events.filter(e => e.stage === 'propose').map(e => e.status) }
    } finally {
        trace.stop()
        AUTHORED.position = row
        row.measure = measure
        row.propose = propose
        lawWorld.position = position
    }
}

for (const hook of ['measure', 'reader', 'catalog']) {
    test(`a self-restoring ${hook} cannot lend its answer to the next proposal`, () => {
        const actual = interrupt(hook, false)
        assert.deepEqual(actual, interrupt(hook, true))
        assert.deepEqual(actual, { poses: [9, 5, 2, 3], decisions: ['commit', 'obstructed', 'obstructed'] })
    })
}

test('fast reads keep the public receiver even when an accessor changes its own method', () => {
    const row = AUTHORED.position
    const term = Object.getOwnPropertyDescriptor(row, 'term')
    const measure = Object.getOwnPropertyDescriptor(row, 'measure')
    const law = { feature: 'position', expression: { type: 'position', references: [1], value: [1, 2, 3] } }
    try {
        Object.defineProperty(row, 'term', { get() {
            assert.equal(this, row)
            return term.value
        } })
        assert.equal(boundTerm(law), law.expression)
        Object.defineProperty(row, 'term', term)
        row.measure = function () {
            assert.equal(this, row)
            this.measure = measure.value
            return { status: 'valid' }
        }
        assert.equal(nativePin(), false)
        assert.equal(measureBound(law, {}).status, 'valid')
        assert.equal(nativePin(), true)
    } finally {
        Object.defineProperty(row, 'term', term)
        Object.defineProperty(row, 'measure', measure)
    }
})

test('method identity, descriptor changes and inherited inputs have distinct lifetimes', () => {
    const row = AUTHORED.position
    const descriptor = Object.getOwnPropertyDescriptor(row, 'measure')
    const base = Object.getPrototypeOf(row)
    const proto = Object.create(null)
    let reads = 0
    try {
        assert.ok(nativePin())
        const start = methodEpoch
        Object.defineProperty(row, 'measure', { get() { reads++; return descriptor.value } })
        assert.equal(nativePin(), false)
        assert.equal(reads, 0)
        assert.ok(nativePlacement('position', true))
        Object.defineProperty(row, 'measure', descriptor)
        assert.ok(nativePin())
        assert.notEqual(methodEpoch, start)
        delete row.measure
        assert.equal(nativePin(), false)
        Object.defineProperty(row, 'measure', descriptor)
        Object.setPrototypeOf(row, proto)
        nativePlacement('position')
        const epoch = methodEpoch
        proto.inputs = () => [2]
        assert.equal(nativePlacement('position'), false)
        assert.equal(methodEpoch, epoch)
    } finally {
        Object.setPrototypeOf(row, base)
        Object.defineProperty(row, 'measure', descriptor)
    }
    assert.ok(nativePlacement('position') && nativePin())
})
