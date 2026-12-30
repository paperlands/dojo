import test from 'node:test'
import assert from 'node:assert/strict'
import { circle, finiteChoices, line, meet, meetAll, nearest, plane, point, points, sphere } from '../../../assets/js/turtling/laws/meet.js'

const origin = [0,0,0], x = [1,0,0], y = [0,1,0], z = [0,0,1]
const paper = plane(origin, z)
const rim = circle(origin, z, 5)
const ball = sphere(origin, 5)

function roots(answer, expected, ...sets) {
    assert.equal(answer.kind, expected.length === 0 ? 'empty' : expected.length === 1 ? 'point' : 'points')
    if (!expected.length) return
    const actual = answer.kind === 'points' ? answer.at : [answer.at]
    assert.equal(actual.length, expected.length)
    for (const q of expected) assert.ok(actual.some(p => Math.hypot(...p.map((v,i) => v-q[i])) <= 1e-6),
        `missing ${q} from ${JSON.stringify(answer)}`)
    for (const p of actual) for (const set of sets) {
        assert.equal(meet(point(p), set).kind, 'point', `${p} violates ${JSON.stringify(set)}`)
    }
}

test('a rail cuts the same chord before and after a sphere is made into a circle', () => {
    for (const h of [4, 5-5e-7, 5, 5+1e-4]) {
        const a = Math.sqrt((5-h)*(5+h))
        const expected = h > 5 ? [] : h === 5 ? [[0,5,0]] : [[a,h,0],[-a,h,0]]
        for (const start of [0, 1e16]) {
            const rail = line([start,h,0], x)
            for (const answer of [meet(rail, rim), meet(rim, rail), meetAll([paper, ball, rail])]) {
                roots(answer, expected, rail, rim)
            }
        }
    }
})

test('a small circle does not disappear into a large radius when the equations trade places', () => {
    for (const r of [1e5, 1e8, 1e12]) {
        const center = [r,0,0], a = circle(origin,z,r), b = circle(center,z,1)
        const offset = 0.5/r, height = Math.sqrt(1-offset*offset)
        const expected = [[r-offset,height,0],[r-offset,-height,0]]
        for (const [first, second] of [[a,b],[b,a]]) {
            roots(meet(first, second), expected, a, b)
            const ring = meet(sphere(first.center, first.radius), sphere(second.center, second.radius))
            assert.equal(ring.kind, 'circle')
            roots(meet(ring, paper), expected, a, b)
            roots(meetAll([paper, sphere(first.center, first.radius), sphere(second.center, second.radius)]),
                expected, a, b)
        }
    }
})

test('internal and external contact each leave one point; coincidence is a different answer', () => {
    for (const R of [5, 1e8, 1e12]) {
        const big = circle(origin,z,R)
        for (const d of [R-1, R+1]) {
            const small = circle([d,0,0],z,1)
            for (const [a,b] of [[big,small],[small,big]]) roots(meet(a,b), [[R,0,0]], a,b)
        }
        assert.equal(meet(big, big).kind, 'circle')
        roots(meet(big, circle([R-2,0,0],z,1)), [])
    }
    roots(meet(rim, circle([10,0,0],z,5)), [[5,0,0]], rim)
    roots(meet(rim, circle([5,0,0],z,0)), [[5,0,0]], rim)
})
test('an exact tangency never splits under scaling or unequal radii', () => {
    for (const r of [1,3,4,7,21,27,1e4,1e5,1e6,1e8,1e10]) {
        for (const R of [r+1,r+2,2*r,3*r,5*r,11*r,100*r,1e12]) {
            for (const d of [R-r,R+r]) {
                const a = circle(origin,z,R), b = circle([d,0,0],z,r)
                roots(meet(a,b), [[R,0,0]], a,b)
                roots(meet(b,a), [[R,0,0]], a,b)
            }
        }
    }
})

test('intersecting supporting planes leave at most two common points, not two unknown circles', () => {
    for (const [other, expected] of [
        [circle(origin,y,5), [[-5,0,0],[5,0,0]]],
        [circle([2,0,0],y,3), [[5,0,0]]],
        [circle([0,0,12],y,13), [[-5,0,0],[5,0,0]]],
        [circle(origin,y,4), []],
        [circle([0,0,1],z,5), []],
        [circle([0,0,1],[0,0,-1],5), []],
    ]) {
        for (const [a,b] of [[rim,other],[other,rim]]) roots(meet(a,b), expected, a,b)
    }
    assert.equal(meet(rim, circle(origin,[0,0,-1],5)).kind, 'circle')
    assert.equal(meet(rim, circle(origin,[0,1e-12,1],5)).kind, 'uncertain')
})

test('a small tilt is not a license to return a whole circle', () => {
    const tilted = plane(origin, [0,1e-6,1])
    roots(meet(rim, tilted), [[5,0,0],[-5,0,0]], rim, tilted)
    assert.equal(meet(rim, plane(origin,[0,1e-12,1])).kind, 'uncertain')
    assert.equal(meet(rim, line(origin,[1,0,1e-12])).kind, 'uncertain')
})

test('an irrelevant far coordinate cannot obscure a strictly nearer branch', () => {
    const lo = [0,-4,0], hi = [0,4,0]
    const set = points([hi,lo,[NaN,0,0],[0,-4+1e-8,0]])
    const choices = finiteChoices(set.at)
    assert.deepEqual(choices, [lo,hi])
    choices[0][1] = 0
    assert.deepEqual(set.at[1], lo)
    for (const far of [1e10, 1e16, 1e80, 1e300]) {
        assert.deepEqual(nearest(set, [far,-1,0], { keep:hi }), { ok:true, at:lo, branch:'nearest' })
        assert.deepEqual(nearest(set, [far,1,0], { keep:lo }), { ok:true, at:hi, branch:'nearest' })
    }
    const tied = nearest(set, origin)
    tied.at[1] = 42
    assert.deepEqual(tied.tied, [lo,hi])
    assert.equal(nearest(points([[NaN,0,0]]), origin).ok, false)
})

test('a nearest tie is a choice, not proof of a unique answer', () => {
    const lo = [3,-4,0], hi = [3,4,0], wish = [3,0,0]
    const other = circle([6,0,0],z,5)
    for (const set of [meet(rim,other), meet(other,rim), points([lo,hi]), points([hi,lo])]) {
        roots(set, [lo,hi], rim,other)
        assert.deepEqual(nearest(set, wish), { ok:true, at:hi, branch:'tie', tied:[lo,hi] })
        assert.deepEqual(nearest(set, wish, { keep:lo }), { ok:true, at:lo, branch:'kept' })
        assert.deepEqual(nearest(set, wish, { keep:hi }), { ok:true, at:hi, branch:'kept' })
        assert.deepEqual(nearest(set, [3,-1e-7,0], { keep:hi }), { ok:true, at:lo, branch:'nearest' })
        assert.deepEqual(nearest(set, [3,-1e-7,0], { keep:hi, margin:1e-5 }), { ok:true, at:hi, branch:'kept' })
    }
})
