// The sweep: revise a plane and watch the cone section slide through the family.
// The locus is exact; the family is named from the discriminant. (id:laws-freedom)
// Run: node --test test/js/laws/conic_sweep_test.mjs
import { test } from "node:test"
import assert from "node:assert/strict"
import { cone, plane, line, point, meet, dofOf, conicSamples, nearest } from "../../../assets/js/turtling/laws/meet.js"

// Axis +y, half-angle 45°. The cutting plane's normal swings from the axis
// outward: ellipse until it parallels a generator (90° − 45° = 45°), then
// parabola at the boundary, then hyperbola past it.
const C = cone([0, 0, 0], [0, 1, 0], 45)
const nrm = (v) => { const n = Math.hypot(...v); return v.map((x) => x / n) }
const familyAt = (deg) => {
    const r = (deg * Math.PI) / 180
    return meet(C, plane([0, 1, 0], nrm([Math.sin(r), Math.cos(r), 0]))).shape
}

test("a plane's tilt slides the section ellipse → parabola → hyperbola", () => {
    assert.equal(familyAt(10), "ellipse")
    assert.equal(familyAt(30), "ellipse")
    assert.equal(familyAt(45), "parabola")
    assert.equal(familyAt(60), "hyperbola")
    assert.equal(familyAt(80), "hyperbola")
})

test('moving the reference point within the cutting plane cannot move the hand or erase the orbit', () => {
    const c = cone([0,0,0], [3,0,4], 30)
    const wish = [7,6,10]
    const expected = nearest(meet(c, plane([0,0,10], [0,0,1])), wish).at
    for (const origin of [[0,0,10], [11,-13,10], [10000,-10000,10]]) {
        const section = meet(c, plane(origin, [0,0,1]))
        assert.deepEqual(nearest(section, wish).at, expected)
        const orbits = conicSamples(section)
        assert.equal(orbits.length, 1)
        const [orbit] = orbits
        assert.ok(Math.hypot(...orbit[0].map((x,i) => x - orbit.at(-1)[i])) < 1e-10)
        for (const at of [...orbit, expected]) {
            assert.equal(meet(c, point(at)).kind, 'point')
            assert.equal(at[2], 10)
        }
    }
})

test('a cut through the apex can leave one point or one generator, not a phantom orbit', () => {
    const c = cone([1,2,3],[0,0,1],45)
    assert.deepEqual(meet(c, plane([301,2,-97],[1,1,3])), point(c.apex))
    const generator = meet(c, plane(c.apex,[1,0,1]))
    assert.equal(generator.kind, 'line')
    assert.equal(meet(generator, point([-9,2,13])).kind, 'point')
    const paper = plane([0,0,10],[0,0,1])
    assert.equal(meet(paper, cone(c.apex,[1,0,1],90)).kind, 'line')
    assert.equal(meet(paper, cone(c.apex,[1,0,1],0)).kind, 'point')
})

test('a nearly parabolic section keeps the close root even when its sibling is billions away', () => {
    const paper = plane([0,0,70],[0,0,1]), rail = line(paper.point, [1,0,0])
    for (const pitch of [29.99999995, 30, 30.00000005]) {
        const radians = pitch * Math.PI / 180
        const c = cone([0,0,0], [Math.cos(radians),0,Math.sin(radians)], 30)
        const section = meet(c, paper)
        const x = 70 / Math.tan((pitch + 30) * Math.PI / 180)
        for (const surface of [c, section]) {
            const hits = meet(rail, surface)
            assert.equal(hits.kind, pitch === 30 ? 'point' : 'points')
            assert.ok(Math.abs(nearest(hits, paper.point).at[0] - x) < 1e-9)
        }
        assert.equal(conicSamples(section).length, 1, 'the bounded guide does not reach the distant branch')
        const selected = nearest(section, paper.point)
        assert.ok(Math.abs(selected.at[0] - x) < 1e-9)
        assert.equal(meet(c, point(selected.at)).kind, 'point')
    }
})

test("revising a plane's offset slides the locus, never the family", () => {
    const normal = nrm([1, 0.35, 0])
    const a = meet(C, plane([0, 1, 0], normal))
    const b = meet(C, plane([0, 2, 0], normal))
    assert.equal(a.kind, "conic")
    assert.equal(a.shape, b.shape, "parallel planes cut the same family")
    assert.equal(dofOf(a), 1)
    const originA = a.origin.map((x) => +x.toFixed(6))
    const originB = b.origin.map((x) => +x.toFixed(6))
    assert.notDeepEqual(originA, originB, "the section moved")

    const samples = conicSamples(a)
    assert.ok(samples.length >= 1 && samples[0].length > 8, "a bounded trace, not the locus")
    assert.equal(meet(a, { kind: "point", at: samples[0][0] }).kind, "point",
        "a sampled point is on the exact locus")
})
