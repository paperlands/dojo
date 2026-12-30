// The set algebra: named sets, their meet, and the honest non-answers.
// (id:laws-freedom, id:relationships-todo-coordinate-authoring)
//
// Run: node --test test/js/laws/meet_test.mjs
import { test } from "node:test"
import assert from "node:assert/strict"
import {
    SPACE, EMPTY, UNCERTAIN, UNRESOLVED,
    point, points, line, circle, plane, sphere, cone, halfplane, ray, conic, conicSamples, axisBound,
    meet, meetAll, dofOf, nearest, circleSamples,
} from "../../../assets/js/turtling/laws/meet.js"
import { validateDistance } from "../../../assets/js/turtling/laws/realize.js"

const at3 = (p) => p.map((n) => +n.toFixed(6))

test("each further meet respects the signed arc, in either order", () => {
    const hp = halfplane([3, 0, 0], [0, 0, 1], [1, 0, 0])
    const ball = sphere([0, 0, 0], 5)
    const arc = meet(hp, ball)
    const cross = plane([0, 0, 0], [0, 1, 0])
    for (const cut of [meet(arc, cross), meet(cross, arc), meetAll([hp, ball, cross])]) {
        assert.equal(cut.kind, "point")
        assert.deepEqual(at3(cut.at), [5, 0, 0])
    }
    assert.equal(meet(arc, point([-5, 0, 0])).kind, "empty")
    assert.equal(meet(point([-5, 0, 0]), arc).kind, "empty")
    assert.deepEqual(meet(arc, arc), arc)
    const second = halfplane([0, 0, 0], [0, 0, 1], [0, 1, 0])
    const wedge = meet(arc, second)
    assert.equal(wedge.kind, "circle")
    for (const [x,y] of circleSamples(wedge)) assert.ok(x >= 3-1e-10 && y >= -1e-10)
    const tighter = halfplane([4, 0, 0], [0, 0, 1], [1, 0, 0])
    assert.deepEqual(meet(arc, tighter), meet(ball, tighter))
})

test("a rotated arc keeps the same boundary when intersected again", () => {
    const center = [12, 1, 6]
    for (const t of [0.46, 1.2, 2.8]) {
        const dir = [Math.cos(t), Math.sin(t), 0]
        const normal = [-0.6 * dir[1], 0.6 * dir[0], 0.8]
        const hp = halfplane(center.map((v, i) => v + 2 * dir[i]), normal, dir)
        const arc = meet(hp, sphere(center, 5))
        assert.equal(arc.kind, "circle")
        assert.deepEqual(meet(arc, arc), arc)
        assert.deepEqual(meet(arc, hp), arc)
    }
})
test("a narrow circular cap still has two distinct ends", () => {
    const hp = halfplane([5 - 5e-7, 0, 0], [0, 0, 1], [1, 0, 0])
    const arc = meet(hp, sphere([0, 0, 0], 5))
    assert.equal(dofOf(arc), 1)
    assert.ok(nearest(arc, [0, 1, 0]).at[1] > 0.001)
    assert.ok(nearest(arc, [0, -1, 0]).at[1] < -0.001)
})
const Y0 = plane([0, 0, 0], [0, 1, 0])
const Z5 = plane([0, 0, 5], [0, 0, 1])
const R5 = sphere([0, 2, 0], 5)

test("the named meets of the algebra", () => {
    const xyLine = meet(Y0, Z5)
    assert.equal(xyLine.kind, "line")
    assert.deepEqual(at3(xyLine.dir), [1, 0, 0])

    const circleSet = meet(Y0, R5)
    assert.equal(circleSet.kind, "circle")
    assert.equal(+circleSet.radius.toFixed(6), +Math.sqrt(21).toFixed(6))

    const twoSpheres = meet(sphere([0, 0, 0], 5), sphere([4, 0, 0], 5))
    assert.equal(twoSpheres.kind, "circle")
    assert.deepEqual(at3(twoSpheres.center), [2, 0, 0])

    // a line through a sphere: two points, both branches named
    const hits = meet(xyLine, sphere([10, 0, 5], 5))
    assert.equal(hits.kind, "points")
    assert.deepEqual(hits.at.map(at3).sort((a, b) => a[0] - b[0]), [[5, 0, 5], [15, 0, 5]])

    assert.equal(meet(plane([0, 100, 0], [0, 1, 0]), sphere([0, 0, 0], 5)).kind, "empty")
    assert.equal(meet(SPACE, circle([0, 0, 0], [0, 1, 0], 5)).kind, "circle")
    assert.equal(meet(EMPTY, R5).kind, "empty")
})

test("a meet with no named case is unresolved, never a guess", () => {
    assert.equal(meet(R5, cone([0,0,0], [0,0,1], 45)).kind, "unresolved")
    assert.equal(meet(UNCERTAIN, R5).kind, "uncertain")
    assert.equal(meetAll([Y0, UNRESOLVED, R5]).kind, "unresolved", "short-circuits")
})

test("the fold names the conjunction and its freedom", () => {
    const lineSet = meetAll([Y0, Z5])
    assert.equal(dofOf(lineSet), 1)
    const circleSet = meetAll([Y0, R5])
    assert.equal(dofOf(circleSet), 1)
    const pointSet = meetAll([Y0, Z5, plane([3, 0, 0], [1, 0, 0])])
    assert.equal(pointSet.kind, "point")
    assert.equal(dofOf(pointSet), 0)
    assert.equal(dofOf(SPACE), 3)
    assert.equal(dofOf(EMPTY), 0)
})

test("nearest follows the set, and a finite set keeps its branch", () => {
    const lineSet = meet(Y0, Z5)
    assert.deepEqual(at3(nearest(lineSet, [7, 1, 1]).at), [7, 0, 5])

    const hits = meet(lineSet, sphere([10, 0, 5], 5))   // [5,0,5] and [15,0,5]
    // A wish nearer a branch takes it...
    assert.deepEqual(at3(nearest(hits, [14, 0, 5]).at), [15, 0, 5])
    // ...even when the current branch is the other: a deliberate move crosses.
    assert.deepEqual(at3(nearest(hits, [14, 0, 5], { keep: [5, 0, 5] }).at), [15, 0, 5])
    // An ambiguous wish (the branch midpoint) keeps the current branch.
    const kept = nearest(hits, [10, 0, 5], { keep: [5, 0, 5] })
    assert.deepEqual(at3(kept.at), [5, 0, 5])
    assert.equal(kept.branch, "kept")

    assert.equal(nearest(EMPTY, [0, 0, 0]).kind, "contradiction")
    assert.equal(nearest(UNCERTAIN, [0, 0, 0]).kind, "unresolved")
})

test("a projection cannot borrow the coincident fallback when the question is invalid", () => {
    // Toward [1.7e308 x 3] the sphere projection used to report success along +x —
    // a failed normalization reported as coincidence. And an unaskable pair shares
    // no answer with a coincident one. (P2)
    const diag = nearest(sphere([0, 0, 0], 1), [1.7e308, 1.7e308, 1.7e308])
    assert.ok(diag.ok)
    for (const i of [0, 1, 2]) {
        assert.ok(Math.abs(diag.at[i] - 1 / Math.sqrt(3)) < 1e-15, `component ${i} of ${at3(diag.at)}`)
    }
    assert.deepEqual(nearest(sphere([NaN, 0, 0], 1), [1, 2, 3]), { ok: false, kind: "unresolved" },
        "an invalid center is not a coincidence")
    assert.equal(meet(sphere([NaN, 0, 0], 1), sphere([0, 0, 0], 1)).kind, "unresolved",
        "and no meet is named from one")
    assert.equal(meet(circle([NaN, 0, 0], [0, 1, 0], 5), circle([5, 0, 0], [0, 1, 0], 5)).kind, "unresolved",
        "the circle foot may not borrow +x either")
})

test("a coerced operand is not a valid one: meet answers unresolved, never a malformed locus", () => {
    // null coerces to 0 in subtraction, so a finite difference proves nothing about
    // the operands. Valid centers precede every geometric early return.
    assert.equal(meet(sphere([null, 0, 0], 1), sphere([1, 0, 0], 1)).kind, "unresolved",
        "a finite difference does not establish valid centers")
    assert.equal(meet(sphere([null, 0, 0], 1), sphere([0, 0, 0], 1)).kind, "unresolved",
        "the coincidence branch may not answer with a malformed locus")
    assert.equal(meet(circle([null, 0, 0], [0, 1, 0], 5), circle([0, 0, 0], [0, 1, 0], 5)).kind, "unresolved",
        "and neither may the circle's")
    assert.equal(meet(sphere(["1", 0, 0], 1), sphere([0, 0, 0], 1)).kind, "unresolved",
        "a coercible string is no more a coordinate")
})

test("nearest on a wide cone stays on the nappe nearest the target", () => {
    // A double nappe: 100° and 80° are one surface, so a +side target must not
    // flip to the far nappe as the tilt passes 90°. (id:laws-freedom)
    const wide = cone([0, 0, 0], [1, 0, 0], 100)
    const plus = nearest(wide, [80, 0, 20]).at
    const minus = nearest(wide, [-80, 0, 20]).at
    assert.ok(plus[0] > 0, `a +side target lands on the +nappe, got ${at3(plus)}`)
    assert.ok(minus[0] < 0, `a -side target lands on the -nappe, got ${at3(minus)}`)
})

test("a held cone point passes through the apex, never teleporting", () => {
    const c = cone([0, 0, 0], [1, 0, 0], 30)
    const held = nearest(c, [43.3, 0, 25]).at          // the point, on the +nappe
    const at = (x) => nearest(c, [x, 0, 25], { keep: held }).at
    assert.ok(at(43)[0] > 0 && at(43)[2] > 0, "it starts on the +nappe")
    assert.ok(Math.hypot(...at(0)) < 1e-9, `at the crossing it is the apex, got ${at3(at(0))}`)
    assert.ok(at(-43)[0] < 0 && at(-43)[2] > 0, "and it comes out on the −nappe")
})

test("a rail cuts the same chord far along its free axis", () => {
    for (const y of [0, 1e9, -1e10]) {
        const rail = line([3,0,0], [0,1,0])
        const center = [18,y,0]
        const cut = meet(rail, sphere(center, 17))
        assert.equal(cut.kind, "points")
        assert.deepEqual(cut.at, [[3,y+8,0], [3,y-8,0]])
        assert.equal(meet(rail, sphere([20,y,0], 17)).kind, "point")
        assert.equal(meet(rail, sphere([20.001,y,0], 17)).kind, "empty")
    }
})

test("a rail cannot promise two endpoints that the chart cannot distinguish", () => {
    assert.equal(meet(line([3,0,0], [0,1,0]), sphere([18,1e20,0], 17)).kind, "unresolved")
    assert.equal(meet(line([0,0,0], [0,0,0]), sphere([0,0,0], 5)).kind, "unresolved")
})
test("a distant oblique rail anchor does not turn tangency into a long chord", () => {
    const center = [0,0,0]
    const rail = line([6e9-4, 8e9+3, 0], [3,4,0])
    const cut = meet(rail, sphere(center, 5))
    assert.equal(cut.kind, "point")
    assert.ok(validateDistance(cut.at, center, 5).ok)
    assert.ok(Math.hypot(cut.at[0]+4, cut.at[1]-3, cut.at[2]) <= 1e-6)
})

test("a line and a circle meet in 0, 1 or 2 points; so do circle cuts", () => {
    const ci = circle([0, 0, 0], [0, 1, 0], 5)
    const through = meet(line([0, 0, 0], [1, 0, 0]), ci)
    assert.equal(through.kind, "points")
    assert.deepEqual(through.at.map(at3).sort((a, b) => a[0] - b[0]), [[-5, 0, 0], [5, 0, 0]])
    assert.equal(meet(line([0, 0, 5], [1, 0, 0]), ci).kind, "point", "tangent")
    assert.equal(meet(line([0, 0, 9], [1, 0, 0]), ci).kind, "empty")

    assert.equal(meet(ci, plane([0, 0, 0], [1, 0, 0])).kind, "points")
    assert.equal(meet(ci, plane([0, 0, 0], [0, 1, 0])).kind, "circle", "its own plane")
    assert.equal(meet(ci, plane([9, 0, 0], [1, 0, 0])).kind, "empty")

    const s = meet(ci, sphere([5, -3, 0], 5))
    assert.equal(s.kind, "points")
    for (const p of s.at) {
        assert.ok(Math.abs(Math.hypot(p[0], p[2]) - 5) < 1e-6, "on the circle")
        assert.ok(Math.abs(Math.hypot(p[0] - 5, p[1] + 3, p[2]) - 5) < 1e-6, "on the sphere")
    }
})

test("a cone: a fixed angle from an axis, and its conic section", () => {
    const c = cone([0, 0, 0], [0, 1, 0], 45)          // axis +y, half-angle 45°
    assert.equal(dofOf(c), 2)
    // both nappes are the cone; a 90° point is not
    assert.equal(meet(c, point([1, 1, 0])).kind, "point")
    assert.equal(meet(c, point([1, -1, 0])).kind, "point")
    assert.equal(meet(c, point([1, 0, 0])).kind, "empty")
    // projection keeps the radius and sets the angle
    assert.deepEqual(at3(nearest(c, [2, 0, 0]).at), at3([Math.SQRT2, Math.SQRT2, 0]))
    // a perpendicular plane cuts a circle; an oblique one is a conic, named later
    const section = meet(c, plane([0, 1, 0], [0, 1, 0]))
    assert.equal(section.kind, "circle")
    assert.equal(+section.radius.toFixed(6), 1)
    const hyper = meet(c, plane([1, 0, 0], [1, 0, 0]))
    assert.equal(hyper.kind, "conic")
    assert.equal(hyper.shape, "hyperbola", "a plane parallel to the axis")
    assert.equal(meet(c, plane([0, 0, 0], [0, 1, 0])).kind, "point", "through the apex")
    // a line meets the double cone in up to two points
    const hits = meet(c, line([1, -5, 0], [0, 1, 0]))
    assert.equal(hits.kind, "points")
    assert.deepEqual(hits.at.map(at3).sort((a, b) => a[1] - b[1]), [[1, -1, 0], [1, 1, 0]])
    assert.ok(hits.at.every((p) => meet(c, point(p)).kind === "point"), "every hit is on the cone")
})

test("an axial sphere cuts both halves of a cone; neither half is chosen by the meet", () => {
    const c = cone([0,0,0], [1,0,0], 60)
    const s = sphere([-100,0,0], 200)
    const pair = meet(s,c)
    assert.deepEqual(pair, meet(c,s))
    assert.equal(dofOf(pair), 1)
    assert.equal(pair.cuts.length, 2)
    for (const cut of pair.cuts) {
        assert.equal(cut.kind, 'circle')
        for (const p of circleSamples(cut)) {
            assert.ok(Math.abs(Math.hypot(...p) - 2*Math.abs(p[0])) < 1e-8)
            assert.ok(Math.abs(Math.hypot(p[0]+100,p[1],p[2]) - 200) < 1e-8)
            assert.equal(meet(pair,point(p)).kind,'point')
        }
    }
    assert.ok(nearest(pair,[100,0,0]).at[0] > 0)
    assert.ok(nearest(pair,[-200,0,0]).at[0] < 0)
    assert.equal(meet(pair,plane([0,0,0],[0,1,0])).at.length,4)
    assert.equal(meet(sphere([0,1,0],200),c).kind,'unresolved')
    assert.equal(meet(sphere([100,0,0],20),c).kind,'empty')
    assert.equal(meet(sphere([0,0,0],0),c).kind,'point')
    assert.equal(meet(sphere([0,0,0],20),cone([0,0,0],[1,0,0],90)).kind,'circle')
    assert.equal(meet(sphere([0,0,0],20),cone([0,0,0],[1,0,0],0)).kind,'points')
})
test("a plane cuts the cone into the conic family", () => {
    const c = cone([0, 0, 0], [0, 1, 0], 45)
    const nrm = (v) => { const n = Math.hypot(...v); return v.map((x) => x / n) }
    // the cutting plane's tilt chooses the family
    assert.equal(meet(c, plane([0, 1, 0], nrm([1, 1.732, 0]))).shape, "ellipse")
    assert.equal(meet(c, plane([0, 1, 0], nrm([1, 1, 0]))).shape, "parabola")
    assert.equal(meet(c, plane([0, 1, 0], [1, 0, 0])).shape, "hyperbola")

    const ell = meet(c, plane([0, 1, 0], nrm([1, 1.732, 0])))
    assert.equal(dofOf(ell), 1)
    const samples = conicSamples(ell)
    assert.ok(samples.length >= 1 && samples[0].length > 8)
    assert.equal(meet(ell, point(samples[0][0])).kind, "point", "a sampled point is on the conic")
    assert.equal(meet(ell, point([0, 0, 0])).kind, "empty", "the apex is not on the ellipse")
    const crossing = meet(ell, line(samples[0][0], samples[0][samples[0].length - 1]))
    assert.ok(["point", "points", "empty"].includes(crossing.kind))
})


test("a half-plane folds the other nappe and meets a plane in a ray", () => {
    const hp = halfplane([0, 0, 0], [0, 1, 0], [1, 0, 0])
    assert.equal(dofOf(hp), 2)
    const behind = nearest(hp, [0, 4, 3])
    assert.ok(behind.ok)
    assert.ok(behind.at[0] >= -1e-9, "the fold lands on the allowed half")
    const cut = meet(hp, plane([0, 0, 0], [0, 0, 1]))
    assert.equal(cut.kind, "ray")
    const along = nearest(cut, [5, 0, 0])
    assert.ok(along.ok && along.at[0] > 0)
})

// A small denominator is not emptiness. `1 − c²` cancels as planes approach
// parallel, so a near-parallel pair must return the line it is, not EMPTY.
// (id:laws-contradiction)
test("near-parallel planes meet in a line; only exact parallelism empties", () => {
    const base = plane([0, 0, 0], [0, 1, 0])
    // 1e-5 degrees about z: a real, resolvable angle.
    const tilt = (1e-5 * Math.PI) / 180
    const n = [-Math.sin(tilt), Math.cos(tilt), 0]
    const far = plane([0, 0.0001, 0], n)
    const cut = meet(base, far)
    assert.equal(cut.kind, "line", "a tiny angle is still an angle")
    // The intersection is far away, and the witness lies on both planes.
    const p = nearest(cut, [0, 0, 0]).at
    assert.ok(Math.abs(p[0]) > 100, `the line is far, got ${JSON.stringify(p)}`)
    const onBase = nearest(base, p).at
    const onFar = nearest(far, p).at
    assert.ok(Math.hypot(onBase[0] - p[0], onBase[1] - p[1], onBase[2] - p[2]) <= 1e-6, "the witness is on both planes")
    assert.ok(Math.hypot(onFar[0] - p[0], onFar[1] - p[1], onFar[2] - p[2]) <= 1e-6, "and the tilted one")
    // Bit-identical normals, separated: a genuine contradiction.
    assert.equal(meet(base, plane([0, 5, 0], [0, 1, 0])).kind, "empty")
    // Below what doubles can resolve, we cannot tell parallel from a distant meet.
    const tiny = plane([0, 5, 0], [1e-12, 1, 0])
    assert.equal(meet(base, tiny).kind, "uncertain")
    // Sharing the origin does not make a below-threshold tilt the same plane: the
    // answer is uncertain, and it claims no freedom.
    const shared = meet(base, plane([0, 0, 0], [5e-10, 1, 0]))
    assert.equal(shared.kind, "uncertain")
    assert.equal(dofOf(shared), null, "an unplaced crossing claims no freedom")
})

// The same illusion for a line and a plane: `n·dir` is the sine of the line's
// angle to the plane, so a near-parallel line crosses far away — not never.
// (id:laws-contradiction)
test("near-parallel line and plane cross far away; only exact parallelism empties", () => {
    const ln = meet(plane([0, 0, 0], [0, 1, 0]), plane([0, 0, 0], [0, 0, 1]))   // the x-axis
    assert.equal(ln.kind, "line")
    // A resolvable tilt: the crossing is on the line, far out.
    const slant = plane([0, 0.0001, 0], [1e-7, 1, 0])
    const hit = meet(ln, slant)
    assert.equal(hit.kind, "point")
    assert.ok(Math.abs(hit.at[0]) > 100, `the crossing is far, got ${JSON.stringify(hit.at)}`)
    const onSlant = nearest(slant, hit.at).at
    assert.ok(Math.hypot(onSlant[0] - hit.at[0], onSlant[1] - hit.at[1], onSlant[2] - hit.at[2]) <= 1e-3,
        "the crossing lies on the plane")
    // Exactly parallel and off the plane: the line never meets it.
    assert.equal(meet(ln, plane([0, 5, 0], [0, 1, 0])).kind, "empty")
    // Below what doubles can resolve, the far crossing is not established.
    assert.equal(meet(ln, plane([0, 5, 0], [1e-13, 1, 0])).kind, "uncertain")
    // The same for a line sharing the plane's origin.
    assert.equal(meet(ln, plane([0, 0, 0], [5e-10, 1, 0])).kind, "uncertain")
    assert.equal(meet(ln, plane([0, 0, 0], [0, 1, 0])).kind, "line", "exactly parallel and in the plane")
})

// A squared clearance compares against a SQUARED budget: two small intersecting spheres are
// a circle, and a point of it satisfies BOTH original laws. The old length-vs-squared mix
// collapsed the circle to a midpoint that violated both. (id:cull-hunt-dimensional-tolerance)
test("meet: a squared clearance keeps its units, so a real circle survives", () => {
    const set = meetAll([sphere([0, 0, 0], 1e-4), sphere([1e-4, 0, 0], 1e-4)])
    assert.equal(set.kind, "circle")
    const q = nearest(set, [5e-5, 1e-4, 0])
    assert.equal(validateDistance(q.at, [0, 0, 0], 1e-4).ok, true, "on the first sphere")
    assert.equal(validateDistance(q.at, [1e-4, 0, 0], 1e-4).ok, true, "on the second sphere")
})

// The tolerance has UNITS: separation, nesting and tangency are all LENGTH tests, and a
// discriminant is classified by the distance between its roots — not against a fixed
// epsilon, and not blind to the coefficient scale. (id:cull-hunt-dimensional-tolerance)
test("meet: separation is a length, and a scaled conic names the SAME roots", () => {
    // two r=5 spheres 1e-7 apart are a single point within the length budget
    const t = meetAll([sphere([0, 0, 0], 5), sphere([10 + 1e-7, 0, 0], 5)])
    assert.equal(t.kind, "point")
    assert.equal(validateDistance(t.at, [0, 0, 0], 5).ok, true)
    assert.equal(validateDistance(t.at, [10 + 1e-7, 0, 0], 5).ok, true)
    // the same conic scaled by 1e-7 names the same two intersections
    const circleAt = (k) => conic("circle", [0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1], [k, 0, k, 0, 0, -k])
    const ln = line([0, 0, 0], [1, 0, 0])
    const one = meet(ln, circleAt(1)), tiny = meet(ln, circleAt(1e-7))
    assert.equal(one.kind, "points")
    assert.equal(tiny.kind, "points")
    for (let i = 0; i < 2; i++) for (let j = 0; j < 3; j++)
        assert.ok(Math.abs(one.at[i][j] - tiny.at[i][j]) < 1e-9, "same root")
})

test("a point between conic samples belongs to the section, not to the cylinder above it", () => {
    for (const k of [1e-7, 1, 1e7]) {
        const section = conic("circle", [0,0,2], [1,0,0], [0,1,0], [0,0,1], [k,0,k,0,0,-k])
        const p = [0.6,0.8,2]
        assert.deepEqual(meet(section, point(p)), point(p))
        assert.deepEqual(nearest(section, p).at, p)
        assert.equal(meet(section, point([0.6,0.8,3])), EMPTY)
        assert.equal(meet(section, point([0,0,2])), EMPTY)
    }
})

function* permutations(items) {
    if (items.length < 2) { yield items; return }
    for (let i = 0; i < items.length; i++)
        for (const rest of permutations([...items.slice(0, i), ...items.slice(i + 1)]))
            yield [items[i], ...rest]
}

test("meetAll: cone with two planes is order-independent and names both points", () => {
    const c = cone([0, 0, 0], [0, 1, 0], 30)
    const p1 = plane([1, 0, 0], [1, 0, 0])
    const p2 = plane([0, 0, 1], [0, 0, 1])
    const y = Math.sqrt(6)
    for (const order of permutations([c, p1, p2])) {
        const result = meetAll(order)
        assert.equal(result.kind, "points")
        assert.equal(result.at.length, 2)
        const sorted = [...result.at].sort((a, b) => a[1] - b[1])
        assert.deepEqual(at3(sorted[0]), at3([1, -y, 1]))
        assert.deepEqual(at3(sorted[1]), at3([1, y, 1]))
    }
    assert.equal(meet(meet(c, p1), p2).kind, "points")
})

test("meetAll: box bounds and exact planes agree in every order", () => {
    const z0 = plane([0, 0, 0], [0, 0, 1])
    const ball = sphere([0, 0, 0], 10)
    const x = axisBound(0, ">=", 0)
    const yl = axisBound(1, ">=", 0)
    const yu = axisBound(1, "<=", 0)
    for (const order of permutations([z0, ball, x, yl, yu])) {
        const result = meetAll(order)
        assert.equal(result.kind, "point")
        assert.deepEqual(at3(result.at), [10, 0, 0])
    }
})

test('calculated supports keep the binary meet tolerance; authored limits stay exact', () => {
    for (const [a, b] of [
        [plane([0.3,0,0], [1,0,0]), plane([0.1+0.2,0,0], [1,0,0])],
        [axisBound(0, '<=', 10), plane([10+1e-8,0,0], [1,0,0])],
        [line([0,0,0], [1,0,0]), line([0,0,1e-8], [0,1,0])],
    ]) {
        for (const pair of [[a,b], [b,a]]) assert.equal(meetAll(pair).kind, meet(...pair).kind)
    }
    assert.equal(meetAll([axisBound(0, '<=', 0.3), axisBound(0, '>=', 0.1+0.2)]).kind, 'empty')
})

test('a nearly axial plane does not round away a common point on the cone', () => {
    const origin = [0, 0, 0], witness = point(origin)
    const tilted = plane(origin, [1e-10, 0, 1])
    const surface = cone([1, 0, 1], [0, 0, 1], 45)
    const sets = [tilted, surface, sphere([-1, 0, 0], 1), sphere([0, 1, 0], 1)]
    for (const s of sets) assert.equal(meet(witness, s).kind, 'point')
    for (const order of permutations(sets)) {
        const answer = meetAll(order)
        if (['uncertain', 'unresolved'].includes(answer.kind)) continue
        assert.equal(meet(witness, answer).kind, 'point')
    }
    assert.equal(meet(witness, meet(tilted, surface)).kind, 'point')
})

test('a near-tangent cut cannot hide an independent exclusion or certify a surviving circle', () => {
    const flat = plane([0, 0, 0], [0, 0, 1])
    const near = sphere([0, 0, 5], 5 - 1e-12)
    const far = sphere([100, 0, 100], 1)
    const through = sphere([1, 0, 0], 1)
    assert.equal(meet(flat, near).kind, 'uncertain')
    for (const order of permutations([flat, near, far])) assert.equal(meetAll(order).kind, 'empty')
    for (const order of permutations([flat, near, through])) assert.equal(meetAll(order).kind, 'uncertain')

    const tilted = plane([0, 0, 0], [1, 1, 0])
    const grazing = sphere([5/Math.SQRT2, 5/Math.SQRT2, 0], 5 - 1e-12)
    const inside = sphere([2, 2, 0], 0.1)
    for (const order of permutations([tilted, grazing, inside])) assert.equal(meetAll(order).kind, 'empty')
})

test('an unreadable restriction is not silently lost when the remaining sets can be named', () => {
    const flat = plane([0, 0, 0], [0, 0, 1])
    const bad = sphere([0, 0, 0], NaN)
    const good = sphere([0, 0, 0], 1)
    for (const order of permutations([flat, bad, good])) assert.equal(meetAll(order).kind, 'unresolved')
    for (const order of permutations([flat, UNRESOLVED, good])) assert.equal(meetAll(order).kind, 'unresolved')
    for (const order of permutations([flat, UNRESOLVED, sphere([0, 0, 10], 1)]))
        assert.equal(meetAll(order).kind, 'empty')
})

test('a finite answer can be cut again without inventing another solver', () => {
    const roots = points([[5,0,0], [-5,0,0]])
    assert.equal(meet(roots, sphere([0,0,5], 1)).kind, 'empty')
    assert.deepEqual(meet(roots, point([5,0,0])), point([5,0,0]))
    assert.deepEqual(meet(roots, points([[5,0,0], [2,0,0]])), point([5,0,0]))
    const support = line([0,0,0], [1,0,0])
    const ball = sphere([0,0,0], 5)
    for (const order of permutations([support, ball, sphere([10,0,0], 5)]))
        assert.deepEqual(meetAll(order), point([5,0,0]))
    assert.deepEqual(meet(ray([0,0,0], [1,0,0]), ball), point([5,0,0]))
})

test('a final wall preserves a contradiction or a completely enclosed circle', () => {
    const x = value => plane([value,0,0], [1,0,0])
    const wall = axisBound(0, '<=', 20)
    assert.equal(meetAll([x(0), x(5), wall]).kind, 'empty')
    assert.equal(meetAll([x(10), sphere([0,0,0], 15), wall]).kind, 'circle')
    assert.equal(meet(wall, sphere([30,0,0], 5)).kind, 'empty')
})

test("meetAll: a thin slot stays a box, never a collapsed plane", () => {
    const slot = meetAll([axisBound(1, ">=", 0), axisBound(1, "<=", 1e-6)])
    assert.equal(slot.kind, "box")
    assert.equal(slot.min[1], 0)
    assert.equal(slot.max[1], 1e-6)
    assert.notEqual(slot.min[1], slot.max[1])
    const withBall = meetAll([axisBound(1, ">=", 0), axisBound(1, "<=", 1e-6), sphere([0, 0, 0], 10)])
    assert.equal(withBall.kind, "intersection")
    assert.equal(withBall.boundary.length, 2)
    assert.equal(dofOf(withBall), 2)
})

test("halfplane meets sphere using the halfplane origin, not the sphere center", () => {
    const hp = (x) => halfplane([x, 0, 0], [0, 1, 0], [1, 0, 0])
    assert.equal(meet(hp(100), sphere([0, 0, 0], 5)).kind, "empty")
    const tangent = meet(hp(5), sphere([0, 0, 0], 5))
    assert.equal(tangent.kind, "point")
    assert.deepEqual(at3(tangent.at), [5, 0, 0])
    const enclosed = meet(hp(0), sphere([10, 0, 0], 5))
    assert.equal(enclosed.kind, "circle")
    assert.equal(enclosed.keep, undefined)
    assert.deepEqual(at3(nearest(enclosed, [5, 0, 0]).at), [5, 0, 0])
    const partial = meet(hp(0), sphere([2, 0, 0], 5))
    assert.equal(partial.kind, "circle")
    assert.deepEqual(partial.keepAt, [0, 0, 0])
    const kept = nearest(partial, [1, 0, Math.sqrt(24)])
    assert.ok(kept.ok && Math.abs(kept.at[0] - 1) < 1e-6)
    const clamped = nearest(partial, [-2, 0, 4])
    assert.ok(clamped.ok && clamped.at[0] > 0 && clamped.at[0] < 1e-3)
    assert.ok(Math.abs(Math.hypot(clamped.at[0] - 2, clamped.at[1], clamped.at[2]) - 5) < 1e-6)
})

test("meetBox keeps a circle grazing a wall within ACCEPT_TOL and segment cuts filter multi-point hits", () => {
    const yWall = axisBound(1, ">=", 0)
    assert.equal(meet(yWall, circle([0, 5 - 1e-10, 0], [0, 0, 1], 5)).kind, "circle")
    const seg = (from, to) => ({ kind: "segment", from, to })
    const ball = sphere([0, 0, 0], 5)
    assert.equal(meet(seg([0, 0, 0], [3, 0, 0]), ball).kind, "empty")
    const one = meet(seg([0, 0, 0], [6, 0, 0]), ball)
    assert.equal(one.kind, "point")
    assert.deepEqual(at3(one.at), [5, 0, 0])
    const two = meet(seg([-6, 0, 0], [6, 0, 0]), ball)
    assert.equal(two.kind, "points")
    assert.equal(two.at.length, 2)
})

test("a coordinate limit cuts the circle in its own tilted plane", () => {
    const ring = circle([2,0,0], [1,1,0], 5)
    for (const [op, sign] of [[">=", 1], ["<=", -1]]) {
        const arc = meetAll([ring, axisBound(0, op, 3)])
        const points = circleSamples(arc)
        for (const p of points) {
            assert.ok(sign * (p[0] - 3) >= -1e-10)
            assert.ok(Math.abs(p[0] + p[1] - 2) < 1e-10)
            assert.ok(Math.abs(Math.hypot(p[0]-2,p[1],p[2]) - 5) < 1e-10)
        }
        for (const p of [points[0], points.at(-1)]) assert.ok(Math.abs(p[0] - 3) < 1e-10)
    }
    const strip = meetAll([ring, axisBound(0, ">=", 1), axisBound(0, "<=", 3)])
    assert.equal(strip.parts.length, 2)
    for (const part of strip.parts) for (const p of circleSamples(part)) {
        assert.ok(p[0] >= 1-1e-10 && p[0] <= 3+1e-10)
        assert.ok(Math.abs(p[0] + p[1] - 2) < 1e-10)
    }
})
