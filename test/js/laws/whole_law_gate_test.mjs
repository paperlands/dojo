// The whole-law gate fails closed: an active law it cannot check, or a bound
// reference that is missing, is unresolved — never a silent pass and never proof
// of contradiction. (id:laws-activation-order, id:laws-contradiction)
//
// Run: node --test test/js/laws/whole_law_gate_test.mjs
import { test } from "node:test"
import assert from "node:assert/strict"
import { buildWorld, fork, drive } from "./harness.mjs"
import { frameWorldTransform, lawWorld } from "../../../assets/js/turtling/scheduler.js"
import { lawViolation } from "../../../assets/js/turtling/laws/verdict.js"
import { AUTHORED } from "../../../assets/js/turtling/laws/authored.js"
import { facingOf } from "../../../assets/js/turtling/facing.js"
import { headPoseAt, worldTransform } from "../../../assets/js/turtling/frame_tree.js"
import { addressOf } from "../../../assets/js/turtling/laws/replacement.js"

const pos = (f) => frameWorldTransform(f).position.map((n) => +n.toFixed(6))
const addrs = (scheduler) => scheduler.laws.active().map(addressOf).sort()

function seat(source) {
    const scheduler = buildWorld({})
    const host = scheduler.hotSwapChild("host", fork("host", source))
    drive(scheduler)
    return { scheduler, host }
}

const DISTANCE_HOST = "let A\nlet B\nas B do\n  let A.distance = 5\nend"

test("a position read agrees with the full pose, including a frozen observation and a proposed override", () => {
    const { scheduler, host } = seat("rt 37\njmp 3\nlet A")
    const a = host.children.get("A")
    const local = a.transform.deref()
    const proposed = new Map([[a, { ...local, position: [-4, 3, 6] }]])
    const position = edits => {
        const actual = lawWorld.position(a, edits)
        assert.deepEqual(actual, lawWorld.read(a, edits).position)
        return actual
    }
    const committed = position(null), wish = position(proposed)
    assert.notDeepEqual(wish, committed)
    a._cycleLocal = { ...local, position: [2, -5, 7] }
    a._cycleEpoch = scheduler.root._obsEpoch
    assert.notDeepEqual(position(null), committed)
    assert.deepEqual(position(proposed), wish)
    a._cycleLocal = null
    assert.deepEqual(position(null), committed)
    a._cycleLocal = undefined
    assert.deepEqual(position(null), committed)
})

test("an unrelated override cannot turn an already directed observation twice", () => {
    const { scheduler, host } = seat("let F\nlet F.facing=(100,100,100)\nlet X")
    const f = host.children.get("F"), x = host.children.get("X")
    f._cycleLocal = headPoseAt(f)
    f._cycleEpoch = scheduler.root._obsEpoch
    const observed = lawWorld.read(f, null)
    assert.deepEqual(lawWorld.read(f, new Map([[x, x.transform.deref()]])), observed)
})

test("a point at a rotated placement reads the same in the proposed and prepared pose projections", t => {
    const { scheduler, host } = seat("rt 37\njmp 3\nlet A\njmp 5\nlet B\nlet distance(A,B)=5")
    const a = host.children.get("A")
    const measure = AUTHORED.distance.measure
    const checks = t.mock.method(AUTHORED.distance, "measure", (law, ctx) => {
        for (const id of law.expression.references)
            assert.deepEqual(ctx.worldOf(id), ctx.livePoseOf(id).position)
        return measure(law, ctx)
    })
    const edit = { ...a.transform.deref(), position: [3, 1, 2] }
    assert.equal(scheduler.requestMotion(a, edit, scheduler.motionRevision, "world").kind, "accept")
    assert.ok(checks.mock.callCount() > 0)
})

test("two distances share one position reading per candidate, never a verdict across candidates", () => {
    const { scheduler, host } = seat("let A\njmp 5\nlet B\njmp 5\nlet C\nlet distance(A,B) = 5\nlet distance(B,C) = 5")
    const laws = scheduler.laws.active()
    assert.equal(laws.length, 2)
    const b = host.children.get("B")
    let reads = 0
    const world = {
        ...lawWorld,
        read() { throw new Error("a distance between points does not need a rotation") },
        position(frame, overrides) {
            if (frame === b) reads++
            return lawWorld.position(frame, overrides)
        },
    }
    const edits = new Map()
    const check = () => lawViolation(laws, edits, scheduler.registry, world)
    assert.equal(check().status, "valid")
    assert.equal(reads, 1)
    edits.set(b, { ...b.transform.deref(), position: [27, 0, 0] })
    assert.equal(check().status, "violation")
    assert.equal(reads, 2)
    edits.clear()
    assert.equal(check().status, "valid")
    assert.equal(reads, 3)
    const missing = new Map(scheduler.registry)
    missing.delete(b.id)
    assert.equal(lawViolation(laws, edits, missing, world).status, "cannot-measure")
})

const aimedSpan = target => `let F
jmpto ${target}
let T
jmpto 0 0 0
as F do
 let B=(5,0,0)
 let distance(B,[2,0,0])=3
end
let F.facing=T
let X`

test("aiming a frame cannot invalidate a distance measured from its moving nose", () => {
    const { scheduler, host } = seat(aimedSpan("0 100 0"))
    assert.match(scheduler.errors[0]?.message ?? "", /distance/)
    assert.equal(facingOf(host.children.get("F")), undefined)
    assert.equal(lawViolation(scheduler.laws.active(), null, scheduler.registry, lawWorld).status, "valid")
})

test("moving an aim target checks the directed pose before accepting the new position", () => {
    const { scheduler, host } = seat(aimedSpan("100 0 0"))
    const target = host.children.get("T")
    assert.deepEqual(scheduler.errors, [])
    const check = edits => lawViolation(scheduler.laws.active(), edits, scheduler.registry, lawWorld)
    const turn = { ...target.transform.deref(), position: [0, 100, 0] }
    const before = pos(target)
    assert.equal(check(null).status, "valid")
    assert.equal(check(new Map([[target, turn]])).status, "violation")
    assert.equal(scheduler.requestMotion(target, turn, scheduler.motionRevision, "world").kind, "accept")
    assert.ok(pos(target)[0] > 99 && pos(target)[0] < before[0])
    assert.ok(pos(target)[1] > 0 && pos(target)[1] < 1)
    assert.equal(check(null).status, "valid")
    const farther = { ...turn, position: [120, 0, 0] }
    assert.equal(scheduler.requestMotion(target, farther, scheduler.motionRevision, "world").kind, "accept")
    assert.deepEqual(pos(target), farther.position)
    assert.equal(check(null).status, "valid")
})

test("continuation stops before an indirect aim would flip rather than losing the legal part of the drag", () => {
    const scene = aimedSpan("10 0 0").replace("(5,0,0)", "(15,0,0)").replace("[2,0,0])=3", "[10,0,0])=5")
    const { scheduler, host } = seat(scene)
    const target = host.children.get("T")
    const past = { ...target.transform.deref(), position: [-5, 0, 0] }
    assert.equal(scheduler.requestMotion(target, past, scheduler.motionRevision, "world").kind, "accept")
    assert.ok(pos(target)[0] >= 0 && pos(target)[0] < 0.001)
    assert.equal(lawViolation(scheduler.laws.active(), null, scheduler.registry, lawWorld).status, "valid")
})

test("a changeable definition cannot redirect an offset outside motion validation", () => {
    const scene = aimedSpan("100 0 0")
    for (const definition of [
        "let k=0\nlet F.facing=(100,k)\nlet k=100",
        "fn aim(x) (100,x)\nlet F.facing=aim(0)\nfn aim(x) (x,100)",
    ]) {
        const { scheduler, host } = seat(scene.replace("let F.facing=T", definition))
        assert.match(host.unresolved?.reason ?? "", /local offset/)
        assert.equal(facingOf(host.children.get("F")), undefined)
        assert.equal(lawViolation(scheduler.laws.active(), null, scheduler.registry, lawWorld).status, "valid")
    }
    for (const source of [
        scene.replace("F.facing=T", "F.facing=(100,0)"),
        scene.replace("[2,0,0])=3", "[0,0,0])=5").replace("let F.facing=T", "let k=0\nlet F.facing=(100,k)\nlet k=100"),
    ]) {
        const { scheduler, host } = seat(source)
        assert.ok(facingOf(host.children.get("F")))
        assert.equal(scheduler.laws.active().length, 2)
        assert.equal(lawViolation(scheduler.laws.active(), null, scheduler.registry, lawWorld).status, "valid")
    }
})

test("a previously installed external aim cannot lend a nonzero offset to a permanent distance", () => {
    const scheduler = buildWorld({})
    scheduler.hotSwapChild("mark", fork("mark", "jmpto (0,100)"))
    const host = scheduler.hotSwapChild("host", fork("host", `let F
let F.facing=mark
as F do
 let B=(0,5,0)
 let distance(B,[2,0,0])=3
end`))
    drive(scheduler)
    assert.match(host.children.get("F").unresolved?.reason ?? "", /local offset/)
    scheduler.removeChild("mark")
    assert.equal(scheduler.laws.active().some(law => law.feature === "distance"), false)
    assert.equal(lawViolation(scheduler.laws.active(), null, scheduler.registry, lawWorld).status, "valid")
})

test("the same distance reads current triples, reference identity and radius on every check", () => {
    const a = { id: 1 }, b = { id: 2 }
    const registry = new Map([[1, a], [2, b]])
    const points = [[0, 0, 0], [3, 4, 0]]
    const world = { position: f => points[f.id - 1] }
    const expression = { type: "distance", references: [1, 2], radius: 5 }
    const laws = [{ feature: "distance", expression }]
    const check = () => lawViolation(laws, null, registry, world)
    assert.equal(check().status, "valid")
    points[1].push(999)
    assert.equal(check().status, "cannot-measure")
    points[1].pop()
    points[1][1] = 0
    assert.equal(check().residual, -2)
    expression.radius = 3
    assert.equal(check().status, "valid")
    points[1][0] = 0
    expression.radius = 1e-12
    assert.equal(check().status, "valid")
    expression.references[1] = 1
    assert.equal(check().status, "violation")
    expression.references[1] = 2
    points[1][0] = 1e200
    expression.radius = 1e200
    assert.equal(check().status, "valid")
    points[1][0] = NaN
    assert.equal(check().status, "cannot-measure")
})

test("malformed and exact self-spans cannot hide inside geometric tolerance", () => {
    const { scheduler, host } = seat("let A")
    const id = host.children.get("A").id
    for (const [feature, value, references, expected] of [
        ["distance", -1e-12, [id, id], "cannot-measure"],
        ["distance", 1e-12, [], "cannot-measure"],
        ["distance", 1e-12, [id, id], "violation"],
        ["length", 1e-12, [id, id, id, id], "violation"],
        ["length", 0, [id, id, id, id], "valid"],
    ]) {
        const law = { feature, expression: { type: feature, value, radius: value, references } }
        assert.equal(lawViolation([law], null, scheduler.registry, lawWorld).status, expected)
    }
})

// A law whose bound participant is not in this world. Normal play cannot make one
// (removal retracts), so it is injected to probe the gate itself.
const ghostDistance = (host, a) => ({
    feature: "distance", address: "ghost|A", endpoints: [a.id, "GHOST"], scope: host.id, frame: host.id, predicate: 999,
    expression: { type: "distance", references: [a.id, "GHOST"], radius: 999 },
})

test("the hand reuses only an untouched, fixed distance from this proposal", t => {
    const measure = AUTHORED.distance.measure
    let watched, after, checks
    t.mock.method(AUTHORED.distance, "measure", (law, ctx) => {
        const result = measure(law, ctx)
        if (law.expression.references[0] === watched) {
            checks++
            after()
        }
        return result
    })
    for (const mode of ["fixed", "observation", "accessor"]) {
        const { scheduler, host } = seat("let A\njmp 5\nlet B\nlet distance(A,B)=5\nlet U\njmp 3\nlet V\nlet PIN=(50,50,0)")
        const [a, u, v] = ["A", "U", "V"].map(name => host.children.get(name))
        const references = [u.id, v.id]
        let radius = 3
        const expression = { type: "distance", references, radius }
        if (mode === "accessor") Object.defineProperty(expression, "radius", { get: () => radius })
        scheduler.laws.apply({ feature: "distance", endpoints: references, scope: host.id, predicate: 3, expression })
        if (mode === "observation") {
            u._cycleLocal = u.transform.deref()
            u._cycleEpoch = scheduler.root._obsEpoch
            u.transform.swap(p => ({ ...p, position: [7, 0, 0] }))
        }
        watched = u.id
        checks = 0
        after = () => { radius = 99 }
        const edit = { ...a.transform.deref(), position: [0, 5, 0] }
        const result = scheduler.requestMotion(a, edit, scheduler.motionRevision, "world")
        assert.equal(checks, mode === "fixed" ? 1 : 2, mode)
        assert.equal(result.kind, mode === "fixed" ? "accept" : "refuse", mode)
        assert.deepEqual(pos(a), mode === "fixed" ? edit.position : [0, 0, 0], mode)
    }
})

test("a stated origin moves a fixed descendant even when a local override does not", () => {
    const { scheduler, host } = seat("let A\nas A do\n let U\nend\njmp 3\nlet V")
    const a = host.children.get("A"), u = a.children.get("U"), v = host.children.get("V")
    const references = [u.id, v.id]
    scheduler.laws.apply({
        feature: "distance", endpoints: references, scope: host.id, predicate: 3,
        expression: { type: "distance", references, radius: 3 },
    })
    const edit = { ...a.transform.deref(), position: [0, 5, 0] }
    assert.deepEqual(lawWorld.position(u, new Map([[a, edit]])), pos(u))
    const result = scheduler.requestMotion(a, edit, scheduler.motionRevision, "world")
    assert.equal(result.kind, "refuse")
    assert.match(result.message, /placement/)
    assert.deepEqual(pos(a), [0, 0, 0])
    assert.deepEqual(pos(u), [0, 0, 0])
})

test("a carried point follows the proposed carrier and its aim, not a previous sample of the edit map", () => {
    const body = "let A\njmpto 100 0 0\nlet T\nas A do\n as nib do\n  fw 5\n end\nend"
    for (const aimed of [false, true]) {
        const { host } = seat(aimed ? body + "\nlet A.facing=T" : body)
        const a = host.children.get("A"), nib = a.children.get("nib"), target = host.children.get("T")
        const edits = new Map()
        assert.equal(nib.origin, null)
        for (const x of [50, -7, 50]) {
            edits.set(a, { ...a.transform.deref(), position: [x, 0, 0] })
            if (aimed) edits.set(target, { ...target.transform.deref(), position: [x - 100, 100, 0] })
            const expected = aimed ? [x, 5, 0] : [x + 5, 0, 0]
            assert.deepEqual(lawWorld.position(nib, edits), expected)
            assert.deepEqual(lawWorld.read(nib, edits).position, expected)
            assert.deepEqual(lawWorld.transform(nib, edits).position, [x, 0, 0])
        }
        edits.clear()
        assert.deepEqual(lawWorld.position(nib, edits), [5, 0, 0])
    }
})

const twoSpans = "let A\njmp 5\nlet B\nlet distance(A,B)=5\nlet U\njmp 3\nlet V\nlet distance(U,V)=3"
const dragTo = (s, frame, x) => s.requestMotion(frame, {
    position: [x, 0, 0], rotation: frame.transform.deref().rotation,
}, s.motionRevision, "world")

test("the first stated placement follows the actual parent, even without reciprocal enrollment", () => {
    const { scheduler: s, host } = seat("let A\nlet U\njmp 3\nlet V\nlet distance(U,V)=3\nlet W\njmp 3\nlet X\nlet distance(W,X)=3")
    const a = host.children.get("A"), u = host.children.get("U")
    u.parent = a
    assert.equal(dragTo(s, a, 7).kind, "refuse")
    assert.deepEqual(pos(u), [0, 0, 0])
})
test("a carrier absent from the ownership walk cannot certify a narrower second check", () => {
    const { scheduler: s, host } = seat("let A\nlet U\njmp 3\nlet V\nlet distance(U,V)=3\nlet W\njmp 3\nlet X\nlet distance(W,X)=3")
    const a = host.children.get("A"), u = host.children.get("U")
    u.parent = a
    u.origin = null
    assert.equal(dragTo(s, a, 6).kind, "accept")
    assert.equal(dragTo(s, a, 7).kind, "refuse")
    assert.deepEqual(pos(u), [6, 0, 0])
})

test("a watcher or receipt cannot change placement during delivery", () => {
    for (const event of ["watch", "receipt"]) {
        const { scheduler: s, host } = seat(twoSpans + "\nlet arrow=[80,U.x,0]")
        const a = host.children.get("A"), u = host.children.get("U")
        const origin = u.origin
        let called = false
        const write = () => {
            called = true
            u.origin = { ...origin, position: [42, 0, 0] }
            u.parent = a
        }
        if (event === "watch") a.transform.watch("client", write)
        else s.onAcceptedChange(write)
        assert.equal(dragTo(s, a, 1).kind, "accept")
        assert.ok(called)
        assert.equal(u.origin, origin)
        assert.ok(u.parent === host)
        assert.equal(lawViolation(s.laws.active(), null, s.registry, lawWorld).status, "valid")
        assert.equal(s.readouts.value(s.readouts.list()[0].id)[1], pos(u)[0])
    }
})

test("a malformed replacement cannot withdraw a valid seat or its laws", () => {
    const { scheduler: s, host } = seat(twoSpans)
    const laws = s.laws.active()
    for (const position of [[1, 2], [1, 2, 3, 4], [1, 2, NaN], { 0: 1, 1: 2, 2: 3 }]) {
        for (const field of ["origin", "transform"]) {
            const next = fork("host", "let replacement")
            const pose = { ...next.origin, position }
            if (field === "origin") next.origin = pose
            else next.env.transform = pose
            let retiring = false
            assert.throws(() => s.hotSwapChild("host", next, {
                fresh: true, beforeReplace() { retiring = true },
            }), /invalid pose/)
            assert.equal(retiring, false)
            assert.ok(s.root.children.get("host") === host && s.registry.get(host.id) === host)
            assert.equal(s.laws.active(), laws)
        }
    }
})
test("only the background of the same hand is reusable; switching hands renews the proof", t => {
    const { scheduler: s, host } = seat(twoSpans)
    const a = host.children.get("A"), u = host.children.get("U")
    const measure = AUTHORED.distance.measure
    const visits = []
    t.mock.method(AUTHORED.distance, "measure", (law, ctx) => {
        visits.push(law.expression.references.includes(u.id) ? u : a)
        return measure(law, ctx)
    })
    for (const [frame, x, other, expected] of [
        [a, 1, u, 1], [a, 2, u, 0], [u, 6, a, 1], [u, 7, a, 0], [a, 3, u, 1],
    ]) {
        visits.length = 0
        assert.equal(dragTo(s, frame, x).kind, "accept")
        assert.equal(visits.filter(f => f === other).length, expected)
        assert.ok(visits.filter(f => f === frame).length >= 2)
        assert.equal(lawViolation(s.laws.active(), null, s.registry, lawWorld).status, "valid")
    }
})

test("a published point, placement and observer are read-only; only the draft can move", () => {
    const { scheduler: s, host } = seat(twoSpans + "\nlet arrow = [80,U.x,0]")
    const [a, u, v] = ["A", "U", "V"].map(name => host.children.get(name))
    assert.equal(dragTo(s, a, 1).kind, "accept")
    const original = u.transform.deref()
    const check = pose => {
        assert.throws(() => { pose.position[0] = 17 }, TypeError)
        assert.throws(() => { pose.rotation.w = 0 }, TypeError)
        assert.throws(() => { pose.position = [17, 0, 0] }, TypeError)
    }
    check(original)
    check(u.origin)
    check(worldTransform(u))
    assert.throws(() => { u.transform = v.transform }, TypeError)
    assert.throws(() => { u.id = v.id }, TypeError)
    assert.equal(dragTo(s, a, 2).kind, "accept")
    let notices = 0
    u.transform.watch("published", (before, after) => {
        check(before)
        check(after)
        notices++
    })
    for (const point of [u, v]) point.transform.swap(p => { p.position[0] += 2; return p })
    assert.equal(notices, 1)
    assert.deepEqual(original.position, [0, 0, 0])
    assert.equal(dragTo(s, a, 3).kind, "accept")
    assert.deepEqual(s.readouts.value(s.readouts.list()[0].id), [80, 7, 0])
})

test("a frozen getter is not an owned coordinate; publication takes its value without freezing the caller", () => {
    const { scheduler: s, host } = seat(twoSpans)
    const u = host.children.get("U"), a = host.children.get("A")
    let x = 0
    const position = Object.freeze(Object.defineProperty([0, 0, 0], 0, { get: () => x }))
    const pose = { position, rotation: { w: 1, x: 0, y: 0, z: 0 } }
    u.transform.swap(() => pose)
    assert.equal(dragTo(s, a, 1).kind, "accept")
    x = 17
    pose.rotation.w = 0
    assert.deepEqual(pos(u), [5, 0, 0])
    assert.equal(u.transform.deref().rotation.w, 1)
    assert.equal(dragTo(s, a, 2).kind, "accept")
})

test("a frozen container cannot smuggle a mutable numeric conversion into a proof", () => {
    const { scheduler: s, host } = seat(twoSpans)
    const u = host.children.get("U"), a = host.children.get("A")
    const before = u.transform.deref(), origin = u.origin
    const component = { valueOf: () => 0 }
    assert.equal(dragTo(s, a, 1).kind, "accept")
    for (const value of [
        { ...before, position: Object.freeze([component, 0, 0]) },
        { ...before, rotation: { w: 1, x: component, y: 0, z: 0 } },
    ]) {
        assert.throws(() => u.transform.swap(() => value), TypeError)
        assert.throws(() => { u.origin = value }, TypeError)
        assert.equal(u.transform.deref(), before)
        assert.equal(u.origin, origin)
    }
    assert.equal(dragTo(s, a, 2).kind, "accept")
})

test("withdrawal and replacement of an observed authority invalidate the same coordinates", () => {
    const { scheduler: s, host } = seat(twoSpans)
    const [a, u] = ["A", "U"].map(name => host.children.get(name))
    assert.equal(dragTo(s, a, 1).kind, "accept")
    const registry = s.root._registry
    registry.delete(u.id)
    assert.equal(dragTo(s, a, 2).kind, "unresolved")
    registry.set(u.id, u)
    assert.equal(dragTo(s, a, 2).kind, "accept")
    u._cycleEpoch = s.root._obsEpoch
    assert.equal(dragTo(s, a, 3).kind, "accept")
    u._cycleLocal = { ...u.transform.deref(), position: [17, 0, 0] }
    assert.equal(dragTo(s, a, 4).kind, "refuse")
})

test("a nested write cannot restore a broken pose after the inner edit withdrew its obligation", () => {
    for (const outer of ['swap', 'swapDeferred']) for (const inner of ['swap', 'swapDeferred']) {
        const { scheduler: s, host } = seat(twoSpans)
        const [a, u] = ['A', 'U'].map(k => host.children.get(k))
        assert.equal(dragTo(s, a, 1).kind, 'accept')
        const base = s.handHome(u)
        u.transform.swap(d => { d.position[0] = 3; return d })
        const send = u.transform[outer](draft => {
            const nested = u.transform[inner](() => base)
            if (inner === 'swapDeferred') nested()
            return draft
        })
        if (outer === 'swapDeferred') send()
        assert.deepEqual(u.transform.deref().position, base.position)
        assert.equal(dragTo(s, a, 2).kind, 'accept')
        assert.equal(lawViolation(s.laws.active(), null, s.registry, lawWorld).status, 'valid')
        u.transform[outer](draft => {
            u.transform[inner](() => ({ ...base, position: [3, 0, 0] }))
            return draft
        })
        assert.equal(dragTo(s, a, 3).kind, 'refuse')
    }
})

test("one drifting pair reopens just its own distance, including when it returns home", t => {
    const { scheduler: s, host } = seat(twoSpans + "\nlet W\njmp 8\nlet X\nlet distance(W,X)=8")
    const [a, u, v, w] = ["A", "U", "V", "W"].map(name => host.children.get(name))
    assert.equal(dragTo(s, a, 1).kind, "accept")
    const measure = AUTHORED.distance.measure
    const visits = []
    t.mock.method(AUTHORED.distance, "measure", (law, ctx) => {
        if (law.expression.references.includes(u.id)) visits.push("U")
        if (law.expression.references.includes(w.id)) visits.push("W")
        return measure(law, ctx)
    })
    for (const y of [4, -7, 0]) {
        for (const point of [u, v]) point.transform.swap(p => ({ ...p, position: [0, y, 0] }))
        visits.length = 0
        assert.equal(dragTo(s, a, 2 + y / 10).kind, "accept")
        assert.deepEqual(visits, y === 0 ? [] : ["U"])
    }
})

test("a changed point, observation, placement or law breaks a warm hand before publication", () => {
    const broken = p => ({ ...p, position: [17, 0, 0] })
    const changes = {
        swap: u => u.transform.swap(broken),
        deferred: u => u.transform.swapDeferred(broken),
        origin: u => { u.origin = broken(u.origin) },
        observation: (u, v, s) => {
            u._cycleEpoch = s.root._obsEpoch
            u._cycleLocal = broken(u.transform.deref())
        },
        replace: (u, v, s) => s.laws.apply({
            feature: "distance", endpoints: [u.id, v.id], scope: u.parent.id, predicate: 33,
            expression: { type: "distance", references: [u.id, v.id], radius: 33 },
        }),
    }
    for (const [name, change] of Object.entries(changes)) {
        const { scheduler: s, host } = seat(twoSpans)
        const [a, b, u, v] = ["A", "B", "U", "V"].map(k => host.children.get(k))
        assert.equal(dragTo(s, a, 1).kind, "accept")
        assert.equal(dragTo(s, a, 2).kind, "accept")
        change(u, v, s)
        const before = [pos(a), pos(b), s.motionRevision]
        assert.equal(dragTo(s, a, 3).kind, "refuse", name)
        assert.deepEqual([pos(a), pos(b), s.motionRevision], before, name)
    }
})

test("losing completion during a reading cannot leave the later spans out of a hand proof", t => {
    const { scheduler: s, host } = seat(twoSpans + "\nlet W\njmp 8\nlet X\nlet distance(W,X)=8")
    const [a, u, w] = ["A", "U", "W"].map(name => host.children.get(name))
    const measure = AUTHORED.distance.measure
    let interrupted = false
    t.mock.method(AUTHORED.distance, "measure", (law, ctx) => {
        const result = measure(law, ctx)
        if (!interrupted && law.expression.references.includes(u.id)) {
            interrupted = true
            s.done = true
        }
        return result
    })
    assert.equal(dragTo(s, a, 1).kind, "accept")
    assert.ok(interrupted)
    s.tick(1)
    assert.equal(s.root._finished, true)
    w.transform.swap(p => ({ ...p, position: [999, 0, 0] }))
    assert.equal(dragTo(s, a, 2).kind, "refuse")
})

test("an unobserved ambient endpoint can move or vanish between hands without touching the clock", () => {
    const { scheduler: s, host } = seat("let A\njmp 5\nlet B\nlet distance(A,B)=5\nlet U")
    const a = host.children.get("A"), u = host.children.get("U")
    const mark = s.ambients.mount("ghostHand")
    const place = x => mark.update({ present: true, position: [x, 0, 0], rotation: a.transform.deref().rotation })
    place(8)
    const references = [u.id, mark.frame.id]
    s.laws.apply({
        feature: "distance", endpoints: references, scope: host.id, predicate: 3,
        expression: { type: "distance", references, radius: 3 },
    })
    assert.equal(dragTo(s, a, 1).kind, "accept")
    const revision = s.spatialRevision
    place(99)
    assert.equal(s.spatialRevision, revision)
    assert.equal(dragTo(s, a, 2).kind, "refuse")
    place(8)
    assert.equal(dragTo(s, a, 2).kind, "accept")
    mark.update(false)
    assert.equal(dragTo(s, a, 3).kind, "unresolved")
})

test("reopening spans 10 then 2 still reports the first broken law in declaration order", () => {
    const spans = Array.from({ length: 12 }, (_, i) =>
        `let L${i}\njmp 3\nlet R${i}\nlet distance(L${i},R${i})=3`)
    const { scheduler: s, host } = seat(spans.join("\n"))
    const left = i => host.children.get("L" + i)
    const move = (i, x) => left(i).transform.swap(p => ({ ...p, position: [x, 0, 0] }))
    assert.equal(dragTo(s, left(0), 1).kind, "accept")
    move(10, 17)
    move(2, 9)
    for (const i of [2, 10]) {
        const full = lawViolation(s.laws.active(), null, s.registry, lawWorld)
        assert.equal(full.law, s.laws.active()[i])
        assert.equal(dragTo(s, left(0), 2).kind, "refuse")
        assert.equal(s.root._lastAttempt.gate.law, full.law.address)
        assert.equal(s.root._lastAttempt.gate.residual, full.residual)
        move(i, 0)
    }
    assert.equal(dragTo(s, left(0), 2).kind, "accept")
})

test("an unrelated broken span still blocks a feasible hand in store order", () => {
    for (const missingFirst of [false, true]) {
        const { scheduler, host } = seat(DISTANCE_HOST + "\nlet U\njmp 3\nlet V")
        const [a, u, v] = ["A", "U", "V"].map(name => host.children.get(name))
        const broken = {
            feature: "distance", endpoints: [u.id, v.id], scope: host.id, predicate: 10,
            expression: { type: "distance", references: [u.id, v.id], radius: 10 },
        }
        const missing = ghostDistance(host, u)
        for (const law of missingFirst ? [missing, broken] : [broken, missing]) scheduler.laws.apply(law)
        const before = pos(a)
        const edit = { ...a.transform.deref(), position: [0, 5, 0] }
        const result = scheduler.requestMotion(a, edit, scheduler.motionRevision)
        assert.equal(result.kind, missingFirst ? "unresolved" : "refuse")
        assert.deepEqual(pos(a), before)
    }
})

test("a ghost law makes a hand request unresolved, and nothing moves", () => {
    const { scheduler, host } = seat(DISTANCE_HOST)
    const A = host.children.get("A")
    scheduler.laws.apply(ghostDistance(host, A))
    assert.equal(scheduler.laws.active().length, 2, "the ghost is in the store")

    const before = pos(A)
    const r = scheduler.requestMotion(A, { rotation: A.transform.deref().rotation, position: [0, 5, 0] }, scheduler.motionRevision)
    drive(scheduler, { maxTicks: 5 })
    assert.equal(r.kind, "unresolved", "an unmeasurable law refuses the motion")
    assert.match(r.message, /missing bound participant/)
    assert.deepEqual(pos(A), before, "the accepted world is unchanged")
})

test("an injected unknown active feature is unresolved, not skipped", () => {
    const { scheduler, host } = seat(DISTANCE_HOST)
    const A = host.children.get("A")
    // An explicit address bypasses the FEATURES lookup, so the gate itself is what
    // sees an unrecognized active feature.
    scheduler.laws.apply({ feature: "area", address: "area|A", endpoints: [A.id], scope: host.id, frame: host.id, predicate: 1 })
    assert.deepEqual(scheduler.laws.active().map((l) => l.feature).sort(), ["area", "distance"])

    const before = pos(A)
    const r = scheduler.requestMotion(A, { rotation: A.transform.deref().rotation, position: [0, 5, 0] }, scheduler.motionRevision)
    drive(scheduler, { maxTicks: 5 })
    assert.equal(r.kind, "unresolved", "an unrecognized active law refuses the motion")
    assert.match(r.message, /does not recognize 'area'/)
    assert.deepEqual(pos(A), before, "the accepted world is unchanged")
})

test("a poisoned store cannot publish another law unchecked", () => {
    const { scheduler, host } = seat(DISTANCE_HOST)
    const A = host.children.get("A")
    scheduler.laws.apply(ghostDistance(host, A))
    const before = addrs(scheduler)

    // A second scope reaches a plain distance; the poisoned store must refuse it
    // at settlement rather than publish a world it cannot check.
    const s2 = scheduler.hotSwapChild("s2", fork("s2", "let A\nlet B\nas B do\n  let A.distance = 7\nend"))
    drive(scheduler)
    assert.deepEqual(addrs(scheduler), before, "no law address is added or replaced")
    assert.equal(s2.children.get("B")?.unresolved?.reason, "the distance has a missing bound participant",
        "the second scope ends unresolved for the unmeasurable law")
})

test("an unknown authored form is refused at binding, nothing installs", () => {
    const { scheduler } = seat("let A")
    const before = addrs(scheduler)
    // A dotted property that is not a supported relation is a local parse refusal.
    scheduler.hotSwapChild("s2", fork("s2", "let A\nlet A.area = 3"))
    drive(scheduler)
    assert.deepEqual(addrs(scheduler), before, "an unknown authored form does not install")
})
