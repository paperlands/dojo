import test from 'node:test'
import assert from 'node:assert/strict'
import { createCuePick } from '../../../assets/js/turtling/cue_pick.js'
import { trial, inspect } from './fork.mjs'

const close = (a, b) => Math.abs(a-b) < 1e-8

test('the farther landing is a complete inspectable ghost, never an offer', () => {
    const fork = trial(6, 15)
    const before = structuredClone(fork)
    assert.deepEqual(fork.accepted, [[0,0,0], [18,24,0], [3,24,0]])
    const ghost = inspect(fork, 0, 0)
    assert.deepEqual(ghost.map(g => g.reading.position), [[6,0,0], [-12,24,0], [3,24,0]])
    assert.deepEqual(inspect(fork, 1, 0), [])
    assert.ok(ghost.every(g => g.voice === 'potential' && g.pick === 'inspect' && g.subjectFrameId == null))
    let seen = 0
    const pick = createCuePick({
        hasGhosts: () => true,
        pickTime: (_, __, filter) => {
            seen++
            return ghost.find(filter)
        },
    })
    pick.setHandler('potential', { onTap: () => assert.fail('No acceptance') })
    assert.equal(pick.hover([0,0])?.hit ?? null, null)
    assert.ok(seen > 0)
    assert.deepEqual(fork, before)
})

test('all integer samples agree with the independent two-thread construction', () => {
    for (const [length, count] of [[15,4],[17,66],[25,67]]) {
        let fits = 0
        for (let k = -30; k <= 36; k++) {
            const t = trial(k, length)
            assert.equal(t.branches.length, 2)
            for (const [i,{ q, ends }] of t.branches.entries()) {
                const x = k + (i ? 18 : -18)
                assert.deepEqual(q, [x,24,0])
                const h2 = length**2 - (x-3)**2
                const ys = h2 === 0 ? [24] : h2 < 0 || length === 15 ? [] : [24-Math.sqrt(h2),24+Math.sqrt(h2)]
                assert.equal(ends.length, ys.length)
                for (const y of ys) assert.ok(ends.some(([u,v,w]) => u === 3 && close(v,y) && w === 0))
            }
            if (t.branches.some(b => b.ends.length)) fits++
            const [K,Q,R] = t.accepted
            if (K[0] === k) {
                assert.ok(t.branches.some(b => b.q[0] === Q[0] && b.ends.some(r => close(r[1],R[1]))))
            } else {
                assert.deepEqual(K, [0,0,0])
                assert.deepEqual(Q, [18,24,0])
                assert.deepEqual(R, [3,24 + Math.sqrt(length**2 - 225),0])
            }
        }
        assert.equal(fits, count)
    }
})

test('a missing interval and overlapping alternatives are different questions', () => {
    const multiplicity = length => trial(3,length).branches.map(b => b.ends.length)
    assert.deepEqual(multiplicity(15), [0,0])
    assert.deepEqual(multiplicity(17), [0,0])
    assert.deepEqual(multiplicity(25), [2,2])
    assert.throws(() => trial(3.5, 15), RangeError)
})
