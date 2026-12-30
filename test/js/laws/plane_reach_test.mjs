import { test } from 'node:test'
import assert from 'node:assert/strict'
import { nearest, nearestReach, radialContact, reachSupport } from '../../../assets/js/turtling/laws/meet.js'

const box = (min, max) => ({ kind: 'box', min, max })
const span = (set, min, max = min) => ({ set, min, max })
const plane = box([-Infinity,-Infinity,0], [Infinity,Infinity,0])
const axes = [0,1,2]
const distance = (p,q) => Math.hypot(...p.map((x,i) => x-q[i]))
const near = (a,b) => assert.ok(a && distance(a,b) < 1e-8, `${a} ≠ ${b}`)
const choose = (wish, arms, support = plane) => nearestReach(reachSupport(support), arms, wish)

test('an outer corner is round; an inner exclusion needs all the farthest corners', () => {
    const quadrant = box([1,2,0], [Infinity,Infinity,Infinity])
    near(choose([-5,-6,0], [span(quadrant,5)]), [-2,-2,0])

    const segment = span(box([-3,0,0], [3,0,0]), 5)
    near(choose([0,0,0], [segment]), [2,0,0])
    near(choose([0,0,0], [segment], box([-1,-8,0], [1,8,0])), [1,3,0])
    assert.equal(choose([0,0,0], [segment], box([-1,-2,0], [1,2,0])), null)
})

test('two inner arcs can choose the centre; a third arm breaks their tie', () => {
    const band = x => span(box([x,0,0], [x,0,0]), 4, 5)
    const arms = [band(0),band(6)]
    near(choose([3,0,0], arms), [3,Math.sqrt(7),0])
    const lower = span(box([3,-3,0], [3,-3,Infinity]), 2)
    for (const order of [arms, arms.toReversed()]) {
        near(choose([3,0,0], [...order,lower]), [3,-Math.sqrt(7),0])
    }
})

test('normal and in-plane tangencies survive a last-place rounding gap', () => {
    const tip = span(box([0,0,0.1], [0,0,0.1]), 0.3)
    near(choose([1,2,0], [tip], box([-1,-1,0.4], [1,1,0.4])), [0,0,0.4])
    const side = span(box([-6,-6,-5], [-6,-4,-5]), Math.sqrt(85))
    near(choose([0,-6,3], [side], box([0,-8,2], [0,-6,3])), [0,-6,2])
})

test('a slab can give each slider a height without giving both the same height', () => {
    for (const w of axes) {
        const p = (x,y,z) => [[z,x,y],[y,z,x],[x,y,z]][w]
        const centre = box(p(-Infinity,-Infinity,0), p(Infinity,Infinity,Infinity))
        const arm = (y,z) => span(box(p(-Infinity,y,z), p(Infinity,y,z)), 5)
        const wish = p(1,0,0)
        near(choose(wish, [arm(-3,6),arm(3,6)], centre), p(1,0,2))
        near(choose(wish, [arm(-4,0),arm(4,6)], centre), p(1,0,3))
        assert.equal(choose(wish, [arm(-4,0),arm(4,8)], centre), null)
    }
})

test('a rounded height interval can leave one verified point on the volume boundary', () => {
    const volume = box([-Infinity,-Infinity,-0.1], [Infinity,Infinity,Infinity])
    const tip = span(box([0,0,-0.4], [0,0,-0.4]), 0.3)
    near(choose([9,9,-0.1], [tip], volume), [0,0,-0.1])
})

test('three point tips can leave only isolated choices in the interior of a volume', () => {
    const good = [-9,9,-2], wish = [-10,2,5]
    const volume = box([-20,-20,-20],[20,20,20])
    const tips = [[0,6,-4],[8,-9,-6],[-10,-10,1]]
    const arms = tips.map(p => span(box(p,p), distance(good,p)))
    const at = choose(wish, arms, volume)
    assert.ok(at && distance(at,wish) <= distance(good,wish) + 1e-8)
    near(choose(wish, arms.toReversed(), volume), at)
    for (const p of tips) assert.ok(Math.abs(distance(at,p)-distance(good,p)) < 1e-8)
})

test('generated boxes: no farther than a known witness, independent of arm order, every tip recoverable', () => {
    let seed = 221
    const pick = n => ((seed = Math.imul(seed,1664525) + 1013904223 >>> 0) >>> 8) % n
    for (const [scale, dimension] of [[1,2],[10,2],[1,3],[10,3]]) {
        const random = () => axes.map(() => pick(20*scale + 1)/scale - 10)
        const around = p => box(p.map(x => x-pick(3)/scale), p.map(x => x+pick(3)/scale))
        const trials = dimension === 2 ? 450 : 16
        for (let trial = 0; trial < trials; trial++) {
            const good = random(), wish = random(), centre = around(good)
            for (const i of axes) {
                if (dimension === 2 && i === trial%3) centre.min[i] = centre.max[i] = good[i]
                else if (centre.min[i] === centre.max[i]) centre.max[i] += 2
            }
            const arms = Array.from({ length: 1+pick(5) }, () => {
                const tip = random(), set = around(tip)
                for (const i of axes) {
                    if (!pick(3)) set.min[i] = set.max[i] = tip[i]
                    else if (!pick(6)) set.min[i] = -Infinity
                    else if (!pick(6)) set.max[i] = Infinity
                }
                return span(set, distance(tip,good))
            })
            const at = choose(wish, arms, centre)
            assert.ok(at && distance(at,wish) <= distance(good,wish) + 1e-8, `${dimension}D:${scale}:${trial}`)
            near(choose(wish, arms.toReversed(), centre), at)
            const inside = (p, set) => axes.every(i => p[i] >= set.min[i]-1e-8 && p[i] <= set.max[i]+1e-8)
            assert.ok(inside(at, centre))
            for (const { set, min: radius } of arms) {
                const tip = nearest(radialContact(set, at, radius), wish)
                assert.ok(tip.ok && inside(tip.at, set))
                assert.ok(Math.abs(distance(tip.at,at) - radius) < 1e-8)
            }
        }
    }
})
