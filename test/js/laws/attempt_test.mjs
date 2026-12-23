// The read-only attempt record: what was attempted, against what, with which gate
// result. It observes publication; it never decides or mutates it.
// (id:codex-play-eyes, id:laws-activation-verdicts)
//
// Run: node --test test/js/laws/attempt_test.mjs
import { test } from "node:test"
import assert from "node:assert/strict"
import { buildWorld, fork, drive } from "./harness.mjs"
import { frameWorldTransform } from "../../../assets/js/turtling/scheduler.js"

const pass = ({ requested }) => ({ accepted: true, transform: requested })
const last = (scheduler) => scheduler.root._lastAttempt

const find = (frame, name) => {
    if (frame.name === name) return frame
    for (const child of frame.children.values()) {
        const hit = find(child, name)
        if (hit) return hit
    }
    return null
}
const world = (frame) => frameWorldTransform(frame).position.map((n) => +n.toFixed(6))
const holds = (frame) => frame.heldAttempts?.size ?? 0
const drag = (scheduler, frame, x) => scheduler.requestMotion(frame,
    { rotation: frame.transform.deref().rotation, position: [x, 0, 0] }, scheduler.motionRevision).kind

// --- The record witnesses ---

test("a refused reach records the candidate and the residual", () => {
    const scheduler = buildWorld({ admit: pass })
    scheduler.hotSwapChild("host", fork("host",
        "let A\nlet B\nas B do\n  let A.distance = 5\n  wait 1\n  let A.position = origin\nend"))
    drive(scheduler)
    const a = last(scheduler)
    assert.equal(a.path, "reach")
    assert.equal(a.outcome, "obstructed")
    assert.match(a.message, /the pin conflicts with the distance/)
    assert.ok(Number.isFinite(a.residual) && a.residual < 0, "the residual is the missing length")
    assert.deepEqual(a.candidate.world.map((n) => +n.toFixed(6)), [0, 0, 0])
})

test("an accepted reach records the committed candidate", () => {
    const scheduler = buildWorld({ admit: pass })
    scheduler.hotSwapChild("host", fork("host", "let A\nlet B\nas B do\n  let A.distance = 5\nend"))
    drive(scheduler)
    const a = last(scheduler)
    assert.equal(a.path, "reach")
    assert.equal(a.outcome, "commit")
    assert.ok(Array.isArray(a.candidate) && a.candidate.length === 1)
})

test("a refused hand records the gate and never publishes", () => {
    const scheduler = buildWorld({ admit: pass })
    const host = scheduler.hotSwapChild("host", fork("host", "let A\nlet B\nas B do\n  let A.distance = 5\nend"))
    drive(scheduler)
    const A = host.children.get("A")
    const before = [...A.transform.deref().position]
    const r = scheduler.requestMotion(A, { rotation: A.transform.deref().rotation, position: [0, 1, 0] }, scheduler.motionRevision)
    drive(scheduler, { maxTicks: 3 })
    const a = last(scheduler)
    assert.equal(r.kind, "refuse")
    assert.equal(a.path, "hand-settled")
    assert.equal(a.gate.status, "violation")
    assert.ok(Math.abs(a.gate.residual) > 1e-6, "the residual is recorded")
    assert.deepEqual([...A.transform.deref().position], before, "the record observed; it did not move the world")
})

test("the record names the final outcome, not the proposal", () => {
    const scheduler = buildWorld({})
    // The being act proposes a commit, but publication refuses a running target.
    const host = scheduler.hotSwapChild("host", fork("host", "let A\nas A do\n  wait 5\nend\nlet A"))
    drive(scheduler, { maxTicks: 3 })
    assert.equal(host.children.get("A").done, false, "A is a running member")
    assert.equal(host.error?.kind, "unsupported", "the publication refused")
    assert.equal(last(scheduler).outcome, "unsupported", "the record did not keep the proposed commit")
    assert.match(last(scheduler).message, /running member/)
})
// --- The lifetime fences ---
//
// A failed declaration is an attempt that owns its held set wherever its members
// live. These witnesses exercise every failure origin through the same contract:
// accepted geometry and laws unchanged; the correct affected set held; unrelated
// points playable; source-located evidence; repair releases across scopes; one
// repair does not clear another attempt's hold. (id:laws-activation-verdicts)

// Failure origin 1 — the proposal refuses before the surviving-predicate check.
test("contract: a pin that fails at proposal holds the pair and locates the fault", () => {
    const scheduler = buildWorld({})
    const host = scheduler.hotSwapChild("host", fork("host", [
        "let A",
        "let D",
        "as B do",
        "  let A.distance = 5",
        "end",
        "as C do",
        "  let A.position = [1, 0, 0]",
        "end",
    ].join("\n")))
    drive(scheduler)
    const A = find(host, "A")
    const B = find(host, "B")
    const C = find(host, "C")
    const D = find(host, "D")
    assert.equal(A.error, null, "the accepted geometry is unchanged")
    assert.deepEqual(world(A), [5, 0, 0], "A still satisfies the distance")
    assert.equal(C.error?.kind, "obstructed", "the conflicting author faults")
    assert.equal(C.error?.span?.line, 7, "the fault is located at its statement")
    assert.ok(holds(A) > 0 && holds(B) > 0, "the affected pair is held")
    assert.equal(drag(scheduler, A, 0), "refuse", "a held member refuses motion")
    assert.equal(drag(scheduler, D, 3), "accept", "an unrelated point stays playable")
})

// Failure origin 2 — the proposal succeeds, but the realization the analytic
// backend would need (a pinned member inside the component) is outside it. That is
// a solver limitation, not a demonstrated contradiction: the declaring scope ends
// unresolved, the accepted prefix stands, and nothing is held as if impossible.
// (id:laws-contradiction, id:laws-activation-verdicts)
test("contract: an unsupported composition ends unresolved, never a false impossibility", () => {
    const scheduler = buildWorld({})
    const host = scheduler.hotSwapChild("host", fork("host", [
        "let A",
        "let B",
        "let C",
        "let D",
        "as O do",
        "  let C.position = [10, 0, 0]",
        "end",
        "as A do",
        "  let B.distance = 5",
        "  wait 1",
        "  let B.distance = 10",
        "end",
        "as B do",
        "  let C.distance = 5",
        "end",
    ].join("\n")))
    drive(scheduler)
    const A = find(host, "A")
    const B = find(host, "B")
    const C = find(host, "C")
    const D = find(host, "D")
    assert.equal(A.error, null, "a solver limitation is not a wound")
    assert.ok(A.unresolved, "the declaring scope ends unresolved about the pin")
    assert.deepEqual(world(B), [5, 0, 0], "the accepted prefix stands")
    assert.deepEqual(world(C), [10, 0, 0], "the pinned member is not moved")
    assert.equal(scheduler.laws.active().length, 3, "no lie was published")
    assert.ok(holds(A) === 0 && holds(B) === 0, "an unsupported component is not held as impossible")
    assert.equal(drag(scheduler, D, 3), "accept", "an unrelated point stays playable")
})

// Membership is reported, not silently frozen: the declaring scope ends unresolved
// and no member of the unsupported component is held as if the world were impossible.
test("unresolved: a far component member is reported, not falsely held", () => {
    const scheduler = buildWorld({})
    const host = scheduler.hotSwapChild("host", fork("host", [
        "let A",
        "let B",
        "let C",
        "let E",
        "as O do",
        "  let C.position = [10, 0, 0]",
        "end",
        "as A do",
        "  let B.distance = 5",
        "  wait 1",
        "  let B.distance = 10",
        "end",
        "as B do",
        "  let C.distance = 5",
        "end",
        "as E do",
        "  let C.distance = 10",
        "end",
    ].join("\n")))
    drive(scheduler)
    const A = find(host, "A")
    const B = find(host, "B")
    const C = find(host, "C")
    const E = find(host, "E")
    assert.ok(A.unresolved, "the revision is reported unresolved, not obstructed")
    assert.equal(A.error, null, "no false impossibility")
    assert.ok([A, B, C, E].every((f) => holds(f) === 0), "no member is held on a backend limit")
})

// Failure origin 3 — the being act conflicts with an active pin.
test("contract: a birth conflict holds the being and its declaring frame", () => {
    const scheduler = buildWorld({})
    const host = scheduler.hotSwapChild("host", fork("host",
        "let A\nlet A.position = origin\nfw 10\nlet A"))
    drive(scheduler)
    const A = find(host, "A")
    assert.deepEqual(world(A), [0, 0, 0], "the pin's geometry stands")
    assert.equal(host.error?.kind, "obstructed")
    assert.equal(host.error?.span?.line, 4, "located at the re-reached being act")
    assert.ok(holds(A) > 0 && holds(host) > 0, "the being and its declarer are held")
})

test("a link recipe can reseat a free joint and extend the same chain", () => {
    const scheduler = buildWorld({ breathEvery: 0 })
    const source = `def link head tail length do
  let head
  let tail
  let distance(tail,head)= length
end
loop 10 do
 link "head[count]" "head[count+1]" 200
end`
    const host = scheduler.hotSwapChild("host", fork("host", source))
    drive(scheduler)
    assert.equal(host.error, null)
    assert.equal(host.unresolved ?? null, null)
    assert.equal(host.children.size, 11)
    const laws = scheduler.laws.active()
    assert.equal(laws.length, 10)
    for (let i = 0; i < 10; i++) {
        const a = host.children.get(`head${i}`), b = host.children.get(`head${i + 1}`)
        assert.ok(laws.some(({ feature, endpoints }) =>
            feature === "distance" && endpoints.includes(a.id) && endpoints.includes(b.id)))
        assert.ok(Math.abs(Math.hypot(...world(a).map((x, j) => x - world(b)[j])) - 200) < 1e-6)
    }
})

test("a reseat publishes the joint and its free followers in one configuration", () => {
    const scheduler = buildWorld({ breathEvery: 0 })
    const source = `let A
jmp 5
let B
jmp 5
let C
let distance(A,B)=5
let distance(B,C)=5
jmp -12
wait 1
let C`
    const host = scheduler.hotSwapChild("host", fork("host", source))
    scheduler.tick(0)
    const points = ["A", "B", "C"].map(name => host.children.get(name))
    assert.deepEqual(points.map(world), [[0, 0, 0], [5, 0, 0], [10, 0, 0]])
    const revision = scheduler.motionRevision
    const seen = []
    scheduler.onAcceptedChange(() => seen.push(points.map(world)))
    scheduler.tick(1000)
    assert.equal(host.error, null)
    assert.equal(scheduler.motionRevision, revision + 1)
    const accepted = [[-2, 0, 0], [3, 0, 0], [-2, 0, 0]]
    assert.ok(seen.length > 0)
    for (const observed of seen) assert.deepEqual(observed, accepted)
    assert.deepEqual(points.map(world), accepted)
    assert.deepEqual(points.slice(0, 2).map(point => point.birthPose.position), [[0, 0, 0], [5, 0, 0]])
    assert.deepEqual(points[2].birthPose.position, points[2].transform.deref().position)
})

test("a reseat cannot carry a pinned neighbor or publish a partial move", () => {
    const scheduler = buildWorld({ breathEvery: 0 })
    const source = 'let A=(-100,0)\nlet B\nlet distance(A,B)=200\nwait 1\nlet B'
    const host = scheduler.hotSwapChild("host", fork("host", source))
    scheduler.tick(0)
    const points = ["A", "B"].map(name => host.children.get(name))
    const revision = scheduler.motionRevision
    const before = points.map(world)
    scheduler.tick(1000)
    assert.equal(host.error?.kind, "obstructed")
    assert.equal(host.error?.span?.line, 5)
    assert.equal(scheduler.motionRevision, revision)
    assert.deepEqual(points.map(world), before)
    assert.equal(scheduler.laws.count(), 2)
    assert.equal(last(scheduler).residual, -100)
    assert.deepEqual(last(scheduler).candidate.map(entry => entry.frame), [points[1].id])
})

test("a carried candidate still owes the reseated joint's other laws", () => {
    const scheduler = buildWorld({ breathEvery: 0 })
    const source = 'let A\njmp 5\nlet B\nlet distance(A,B)=5\nlet B.x=5\njmp -8\nwait 1\nlet B'
    const host = scheduler.hotSwapChild("host", fork("host", source))
    scheduler.tick(0)
    const points = ["A", "B"].map(name => host.children.get(name))
    const before = points.map(world)
    const revision = scheduler.motionRevision
    scheduler.tick(1000)
    assert.equal(host.error?.kind, "obstructed")
    assert.match(host.error.message, /coordinate at line 5/)
    assert.deepEqual(last(scheduler).candidate.map(entry => entry.frame), [points[1].id, points[0].id])
    assert.equal(scheduler.motionRevision, revision)
    assert.deepEqual(points.map(world), before)
})

// Release — the user's defect: the attempt owns a sibling outside the repaired scope.
test("release: repairing the faulted scope frees its sibling members", () => {
    const scheduler = buildWorld({})
    const host = scheduler.hotSwapChild("host", fork("host", [
        "let A",
        "let D",
        "as B do",
        "  let A.distance = 5",
        "  let A.position = [1, 0, 0]",
        "end",
        "wait 1",
        "as B do",
        "end",
    ].join("\n")))
    const A = find(host, "A")
    const D = find(host, "D")
    // The failed pin faults B during the seat drain; the host is parked at `wait 1`.
    assert.equal(holds(A), 1, "the sibling A is held by B's attempt")
    assert.equal(drag(scheduler, A, 0), "refuse", "and refuses motion")
    assert.equal(drag(scheduler, D, 3), "accept", "while an unrelated point is playable")
    drive(scheduler)
    assert.equal(holds(A), 0, "repairing B released the sibling A")
    assert.equal(holds(find(host, "B")), 0)
    assert.equal(scheduler.laws.active().length, 0, "B's law was retracted with it")
    assert.equal(drag(scheduler, A, 3), "accept", "A is free again")
})

// Overlap — one repair must not clear another attempt's hold.
test("overlap: releasing one attempt leaves another attempt's hold intact", () => {
    const source = [
        "let A",
        "as B do",
        "  let A.distance = 5",
        "  let A.position = [1, 0, 0]",
        "end",
        "as C do",
        "  let A.distance = 7",
        "end",
        "wait 1",
        "as B do",
        "end",
        "wait 1",
        "as C do",
        "end",
    ].join("\n")
    const scheduler = buildWorld({})
    const host = scheduler.hotSwapChild("host", fork("host", source))
    const A = find(host, "A")
    assert.equal(holds(A), 2, "two failed attempts share A")
    const seen = [holds(A)]
    drive(scheduler, { after: () => seen.push(holds(A)) })
    assert.ok(seen.includes(1), `releasing B's attempt left C's hold (saw ${seen})`)
    assert.equal(holds(A), 0, "releasing C's attempt freed A")
})

// Removal — not a repair: the identity is gone, so the attempt must release.
test("removal: removing the faulted scope frees a sibling member", () => {
    const scheduler = buildWorld({})
    scheduler.hotSwapChild("A", fork("A", ""))
    scheduler.hotSwapChild("s", fork("s", "let A.distance = 5\nlet A.position = origin"))
    const A = find(scheduler.root, "A")
    assert.equal(holds(A), 1, "a faults the pin and holds the sibling A")
    scheduler.removeChild("s")
    assert.equal(holds(A), 0, "removing the author released its sibling member")
    assert.equal(scheduler.laws.active().length, 0, "its law went with it")
})

test("removal: removing a held member releases the attempt", () => {
    const scheduler = buildWorld({})
    scheduler.hotSwapChild("A", fork("A", ""))
    scheduler.hotSwapChild("s", fork("s", "let A.distance = 5\nlet A.position = origin"))
    assert.equal(scheduler.root._attempts.size, 1)
    scheduler.removeChild("A")
    assert.equal(scheduler.root._attempts.size, 0, "the vanished member released the attempt")
})
