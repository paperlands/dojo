import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
    WHOLE_WALK_QUESTION,
    applyCheckedSplice,
    argumentRangeForQuestion,
    captureConditions,
    compareOccurrences,
    compareWholeWalks,
    createOccurrenceQuestion,
    createSourceSnapshot,
    createTrialFrontier,
    readOccurrence,
    readWholeWalk,
    observeTrial,
    runTrial,
    transportOccurrenceQuestion,
} from "../../../assets/js/turtling/trial_reading.js"
import { formatAmbientSnapshot } from "../../../assets/js/turtling/ambient_beings.js"
import { nearestSighting, sightingsAtLine } from "../../../assets/js/turtling/witness.js"
import { Versor } from "../../../assets/js/turtling/mafs/versors.js"

const near = (a, b, eps = 1e-3) => Math.abs(a - b) <= eps
const near3 = (a, b, eps = 1e-3) => near(a[0], b[0], eps) && near(a[1], b[1], eps) && near(a[2], b[2], eps)

const ALLOWED_IMPORTS = new Set([
    "./detached_eval.js",
    "./trial_inputs.js",
    "./parse.js",
    "./walk_diff.js",
])

test("trial_reading obeys strict turtling-only import allowlist with zero DOM/editor/host coupling", () => {
    const src = readFileSync(new URL("../../../assets/js/turtling/trial_reading.js", import.meta.url), "utf8")
    const imports = [...src.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1])
    assert.ok(imports.length > 0)
    for (const spec of imports) {
        assert.ok(ALLOWED_IMPORTS.has(spec), `disallowed import in trial_reading.js: ${spec}`)
    }
    assert.doesNotMatch(src, /performance\.now|document\.|window\./)
    assert.equal(WHOLE_WALK_QUESTION.kind, "whole-walk")
})

test("a trial frontier reuses only completed evidence of the requested strength and source", () => {
    const { conditions } = captureConditions()
    const frontier = createTrialFrontier(conditions)
    const snapshot = createSourceSnapshot("loop 4 do\n fw 10\nend")
    const ask = (target = snapshot, options) => frontier.ask(target, options)
    const first = ask().run({ sliceMs: null }).next().value
    const next = createSourceSnapshot(snapshot.source, { revision: 17 })
    const again = ask(next).run({ onTick: () => assert.fail("a return must not tick") }).next().value
    assert.equal(again.snapshot, next)
    assert.equal(again.conditions, conditions)
    assert.equal(again.cue, first.cue)
    assert.equal(ask({ ...next }).run().next().value.reason, "invalid-snapshot")
    const options = { witness: true, terms: true, maxSightings: 2 }
    assert.equal(ask(snapshot, options).known, false)
    const short = ask(snapshot, options).run({ sliceMs: null }).next().value
    assert.ok(short.witness.truncated)
    assert.equal(ask(next, options).known, true)
    assert.equal(ask(next, { ...options, maxSightings: 20 }).known, false)
    assert.equal(ask(next, { ...options, readingsOnly: true }).known, false)
    for (let n = 1; n <= 20; n++) ask(createSourceSnapshot('fw ' + n)).run({ sliceMs: null }).next()
    assert.equal(ask().known, false)
    frontier.close()
    assert.equal(ask(createSourceSnapshot('fw 20')).known, false)
})

test("a held frontier keeps one suspended continuation across reversals, never its old receipt", () => {
    const { conditions } = captureConditions()
    const frontier = createTrialFrontier(conditions)
    const source = 'loop 6 do\n fw 3\n wait 1\nend'
    let ticks = 0, time = 0
    const timing = { prefixes: false, clock: () => time += 10, onTick: () => ticks++ }
    const finish = run => {
        let step
        do { step = run.next() } while (!step.done)
        return step.value
    }
    const measure = snapshot => frontier.ask(snapshot, { witness: true }).run(timing)
    const other = createSourceSnapshot("fw 8")
    finish(measure(other))
    ticks = 0
    const first = measure(createSourceSnapshot(source))
    assert.deepEqual(first.next(), { done: false, value: null })
    assert.equal(ticks, 1)
    first.return()
    assert.equal(frontier.ask(createSourceSnapshot(source), { witness: true }).known, false)
    finish(measure(other))
    assert.equal(ticks, 1)
    const snapshot = createSourceSnapshot(source)
    const resumed = finish(measure(snapshot))
    assert.equal(resumed.snapshot, snapshot)
    const work = ticks
    ticks = 0
    const cold = finish(observeTrial(snapshot, conditions, { witness: true }, timing))
    assert.equal(work, ticks)
    assert.deepEqual(resumed.cue, cold.cue)
    assert.deepEqual(resumed.terminalPose, cold.terminalPose)
    assert.deepEqual(resumed.witness.sightings.map(s => s.atMs), cold.witness.sightings.map(s => s.atMs))
    frontier.close()
})

test("failed, bounded, effectful and nondeterministic trials cannot become answers on reversal", () => {
    for (const [source, opts] of [
        ["fw 20", { allowRandom: true }], ["fw 20", { allowSideEffects: true }],
        ["loop 200 do\n fw 2\nend", { caps: { maxCommands: 10 } }], ["fw (", {}],
    ]) {
        const frontier = createTrialFrontier(captureConditions(opts).conditions)
        const snapshot = createSourceSnapshot(source)
        frontier.ask(snapshot).run({ sliceMs: null }).next()
        assert.equal(frontier.ask(snapshot).known, false)
        frontier.close()
    }
})
test("falsifier 1: loop 5 do / fw 100 / rt <slot> / end gives entry SE3 at (100,0,0) and counterfactual closed pentagon", () => {
    const cond = captureConditions({})
    assert.equal(cond.ok, true)

    const src0 = "loop 5 do\n  fw 100\n  rt \nend"
    const s0 = createSourceSnapshot(src0, { revision: 1 })
    const t0 = runTrial(s0, cond.conditions, { witness: true })
    assert.equal(t0.status, "ready")

    const rtSightings = sightingsAtLine(t0.witness, 3)
    assert.equal(rtSightings.length, 5)
    assert.ok(near3(rtSightings[0].position, [100, 0, 0]))
    assert.deepEqual(rtSightings[0].rotation, { w: 1, x: 0, y: 0, z: 0 })

    const r0 = readWholeWalk(t0)
    assert.equal(r0.status, "ready")
    assert.ok(near3(r0.terminalPose.position, [500, 0, 0]))

    const idx = src0.indexOf("rt ") + 3
    const spliced = applyCheckedSplice(s0, { from: idx, to: idx, expectedText: "", insert: "72" })
    assert.equal(spliced.ok, true)
    assert.equal(spliced.toSnapshot.source, "loop 5 do\n  fw 100\n  rt 72\nend")

    const t1 = runTrial(spliced.toSnapshot, cond.conditions, { witness: true })
    assert.equal(t1.status, "ready")
    const r1 = readWholeWalk(t1)
    assert.equal(r1.status, "ready")
    assert.equal(r1.segments.length, 5)
    assert.ok(near3(r1.terminalPose.position, [0, 0, 0], 1e-2))

    const diff = compareWholeWalks(r0, r1)
    assert.equal(diff.status, "ready")
    assert.equal(diff.ink.status, "ready")
    assert.equal(diff.ink.changed, true)
    assert.equal(diff.ink.added.length, 4)
    assert.equal(diff.pose.status, "ready")
    assert.equal(diff.pose.changed, true)
})

test("falsifier 2: pure roll delta reports ink unchanged and pose rollOnly true", () => {
    const cond = captureConditions({})
    const s0 = createSourceSnapshot("fw 5")
    const spliced = applyCheckedSplice(s0, { from: 4, to: 4, expectedText: "", insert: "\nroll 45" })
    assert.equal(spliced.ok, true)

    const r0 = readWholeWalk(runTrial(s0, cond.conditions))
    const r1 = readWholeWalk(runTrial(spliced.toSnapshot, cond.conditions))
    const diff = compareWholeWalks(r0, r1)

    assert.equal(diff.status, "ready")
    assert.equal(diff.ink.status, "ready")
    assert.equal(diff.ink.changed, false)
    assert.equal(diff.pose.status, "ready")
    assert.equal(diff.pose.changed, true)
    assert.equal(diff.pose.rollOnly, true)
    assert.equal(diff.asOfCut, false)
    assert.deepEqual(diff.extents, ["finished", "finished"])
})

test("a held trial retains the shadow of an opaque facet, never its implementation", () => {
    let calls = 0
    const row = { name: 'lens', position: [7,0,0], rotation: { w:1, x:0, y:0, z:0 }, spawn: false,
        facets: { x: () => { calls++; return 41 } } }
    const { conditions } = captureConditions({ ambients: [row] })
    assert.ok(conditions)
    const trial = source => runTrial(createSourceSnapshot(source), conditions)
    const inert = trial('fw 60')
    assert.equal(inert.status, 'ready')
    assert.equal(trial('as lens do\n fw 10\nend\nfw 60').status, 'ready')
    const dead = trial('loop 0 do\n fw lens.x\nend\nfw 60')
    assert.equal(dead.status, 'ready')
    assert.equal(compareWholeWalks(readWholeWalk(inert), readWholeWalk(dead)).status, 'ready')
    row.facets = {}
    for (const src of ['fw lens.x', 'loop 1 do\n fw lens.x\nend\nfw 60']) {
        const live = trial(src)
        assert.equal(live.status, 'unavailable')
        assert.equal(live.reason, 'opaque-facet')
        assert.equal(compareWholeWalks(readWholeWalk(inert), readWholeWalk(live)).reason, 'reading-unavailable')
    }
    assert.equal(calls, 0)
    assert.equal(conditions.ambients[0].facets, undefined)
    const facets = Object.defineProperty({}, 'x', { get() { calls++; return () => 0 } })
    assert.equal(captureConditions({ ambients: [{ ...row, facets }] }).reason, 'unsupported-ambients')
    assert.equal(calls, 0)
})
test("a turn carries the same action through every spelling, including winding and roll", () => {
    const { conditions } = captureConditions({})
    const read = src => readWholeWalk(runTrial(createSourceSnapshot(src), conditions))
    for (const [a, b] of [['rt 360','arc 0 -360'], ['rt 270','arc 0 -270'], ['roll 90','arc 0 0 0 90'],
        ['pitch -90','arc 0 0 -90'], ['yaw 720','arc 0 720'], ['yaw 456','arc 0 456']]) {
        assert.deepEqual(compareWholeWalks(read(a), read(b)).previewTails.turns, [], a)
    }
    const spin = compareWholeWalks(read('arc 0 60 0 80'), read('arc 0 276 0 368'))
    assert.equal(spin.pose.changed, false)
    assert.equal(spin.ink.changed, false)
    assert.equal(spin.previewTails.turns.length, 1)
    assert.ok(Math.abs(spin.previewTails.turns[0].angleRad - 460*Math.PI/180) < 1e-10)
})
test("two full turns can share the initial tangent, final head and winding but not the axis", () => {
    const { conditions } = captureConditions({})
    const read = roll => readWholeWalk(runTrial(createSourceSnapshot('arc 0 216 0 ' + roll), conditions))
    const diff = compareWholeWalks(read(288), read(-288))
    assert.equal(diff.pose.changed, false)
    assert.equal(diff.ink.changed, false)
    assert.equal(diff.previewTails.turns.length, 1)
    assert.deepEqual(diff.previewTails.turns[0].axis, [-.8, 0, .6])
})
test("empty candidate tails do not certify identical history or preserve a deleted turn", () => {
    const { conditions } = captureConditions({})
    const read = src => readWholeWalk(runTrial(createSourceSnapshot(src), conditions))
    const path = 'fw 60\nfw -60'
    const before = read('rt 360\n' + path)
    for (const after of [read(path + '\nrt 360'), read(path)]) {
        const diff = compareWholeWalks(before, after)
        assert.equal(diff.pose.changed, false)
        assert.equal(diff.ink.changed, false)
        assert.ok(Object.values(diff.previewTails).every(channel => !channel.length))
        assert.equal(diff.actions, undefined)
        assert.notEqual(before.trial.snapshot.source, after.trial.snapshot.source)
    }
})
test("coverage, signed motion and final pose answer separate questions", () => {
    const conditions = captureConditions({}).conditions
    const read = src => readWholeWalk(runTrial(createSourceSnapshot(src), conditions))
    const change = (a, b) => compareWholeWalks(read(a), read(b))
    const shorten = change("fw 100", "fw 60")
    assert.equal(shorten.ink.added.length, 0)
    assert.equal(shorten.ink.removed.length, 1)
    assert.deepEqual(shorten.previewTails.segments, [{ from: [0,0,0], to: [60,0,0] }])
    const rotate = change("fw 100\nrt 90\nfw 30", "fw 100\nrt 60\nfw 30")
    assert.equal(rotate.previewTails.segments.length, 1)
    assert.deepEqual(rotate.previewTails.segments[0].from, [100,0,0])
    assert.ok(Math.abs(rotate.previewTails.turns[0].angleRad + Math.PI/3) < 1e-8)
    const spin = change("rt 0", "rt 360")
    assert.equal(spin.ink.changed, false)
    assert.equal(spin.pose.changed, false)
    assert.equal(spin.previewTails.turns[0].angleRad, -2 * Math.PI)
    const still = change("fw 25\nlet n=3", "fw 25\nlet n=4")
    assert.ok(Object.values(still.previewTails).every(channel => channel.length === 0))
    assert.equal(change("jmp 20", "jmp 30").previewTails.glides.length, 1)
})

test("falsifier 3: pick side 3 -> type a * b through temporary parse error -> shift lines -> vary a -> side 3 responds intact", () => {
    const cond = captureConditions({})
    const src0 = [
        "let a = 4",
        "let b = 25",
        "loop 4 do",
        "  fw 100",
        "  rt 90",
        "end",
    ].join("\n")

    const s0 = createSourceSnapshot(src0, { revision: 1 })
    const t0 = runTrial(s0, cond.conditions, { witness: true })
    assert.equal(t0.status, "ready")

    const picked = nearestSighting(t0.witness, [50, -100, 0], { maxDist: 5 })
    assert.ok(picked && picked.matches.length === 1, "midpoint of side 3 should uniquely pick iteration 2 of fw 100")
    const side3 = picked.matches[0]
    assert.equal(side3.nodeValue, "fw")
    assert.deepEqual(side3.loopPath, [[3, 2]])

    const q0 = createOccurrenceQuestion(t0, side3)
    assert.equal(q0.status, "active")

    const r0 = readOccurrence(t0, q0)
    assert.equal(r0.status, "matched")
    assert.ok(near(r0.chordLength, 100))

    const argRange = argumentRangeForQuestion(q0, 0)
    assert.ok(argRange)
    assert.equal(s0.source.slice(argRange.from, argRange.to), "100")

    const endPos = s0.source.lastIndexOf("end")
    const dropEnd = applyCheckedSplice(s0, {
        from: endPos,
        to: endPos + 3,
        expectedText: "end",
        insert: "",
    })
    assert.equal(dropEnd.ok, true)
    const qPending = transportOccurrenceQuestion(q0, dropEnd.edit)
    assert.equal(qPending.status, "pending")
    assert.equal(qPending.lineageId, q0.lineageId)
    const rPending = readOccurrence(null, qPending)
    assert.equal(rPending.status, "pending")
    assert.equal(compareOccurrences(r0, rPending).status, "pending")
    assert.equal(compareOccurrences(r0, rPending).before, r0)

    const restoreEnd = applyCheckedSplice(dropEnd.toSnapshot, {
        from: endPos,
        to: endPos,
        expectedText: "",
        insert: "end",
    })
    assert.equal(restoreEnd.ok, true)
    const qRestored = transportOccurrenceQuestion(qPending, restoreEnd.edit)
    assert.equal(qRestored.status, "active")
    assert.equal(qRestored.lineageId, q0.lineageId)

    const step1 = applyCheckedSplice(restoreEnd.toSnapshot, {
        from: argRange.from,
        to: argRange.to,
        expectedText: "100",
        insert: "a * b",
    })
    assert.equal(step1.ok, true)

    const q1 = transportOccurrenceQuestion(qRestored, step1.edit)
    assert.equal(q1.status, "active")
    assert.equal(q1.lineageId, q0.lineageId)
    const t1 = runTrial(step1.toSnapshot, cond.conditions, { witness: true })
    const r1 = readOccurrence(t1, q1)
    assert.equal(r1.status, "matched")
    assert.ok(near(r1.chordLength, 100))
    const d01 = compareOccurrences(r0, r1)
    assert.equal(d01.status, "ready")
    assert.ok(near(d01.chordLengthDelta, 0))
    assert.ok(near(d01.endDisplacement, 0))

    const step2 = applyCheckedSplice(step1.toSnapshot, {
        from: 0,
        to: 0,
        expectedText: "",
        insert: "# shifted header\n",
    })
    assert.equal(step2.ok, true)
    const q2 = transportOccurrenceQuestion(q1, step2.edit)
    assert.equal(q2.status, "active")
    assert.equal(q2.stmtLine, 5)
    assert.deepEqual(q2.loopPath, [[4, 2]])

    const aFrom = step2.toSnapshot.source.indexOf("4")
    const step3 = applyCheckedSplice(step2.toSnapshot, {
        from: aFrom,
        to: aFrom + 1,
        expectedText: "4",
        insert: "6",
    })
    assert.equal(step3.ok, true)
    assert.match(step3.toSnapshot.source, /fw a \* b/)

    const q3 = transportOccurrenceQuestion(q2, step3.edit)
    assert.equal(q3.status, "active")
    const t3 = runTrial(step3.toSnapshot, cond.conditions, { witness: true })
    const r3 = readOccurrence(t3, q3)
    assert.equal(r3.status, "matched")
    assert.ok(near(r3.chordLength, 150))

    const d03 = compareOccurrences(r0, r3)
    assert.equal(d03.status, "ready")
    assert.ok(near(d03.chordLengthDelta, 50))
    assert.ok(near(d03.before.chordLength, 100))
    assert.ok(near(d03.after.chordLength, 150))

    const fwFrom = step3.toSnapshot.source.indexOf("fw a * b")
    const step4 = applyCheckedSplice(step3.toSnapshot, {
        from: fwFrom,
        to: fwFrom + 2,
        expectedText: "fw",
        insert: "bk",
    })
    assert.equal(step4.ok, true)
    const q4 = transportOccurrenceQuestion(q3, step4.edit)
    assert.equal(q4.status, "broken")
    assert.equal(q4.reason, "anchor-overwritten")

    const t4 = runTrial(step4.toSnapshot, cond.conditions, { witness: true })
    const r4 = readOccurrence(t4, q4)
    assert.equal(r4.status, "broken")

    const d04 = compareOccurrences(r0, r4)
    assert.equal(d04.status, "broken")
    assert.equal(d04.before, r0)
    assert.ok(near(d04.before.chordLength, 100))
})

test("compareOccurrences detects reversed endpoint (fw 10 -> fw -10) via endDisplacement", () => {
    const cond = captureConditions({}).conditions
    const s0 = createSourceSnapshot("fw 10")
    const t0 = runTrial(s0, cond, { witness: true })
    const q0 = createOccurrenceQuestion(t0, t0.witness.sightings[0])
    const r0 = readOccurrence(t0, q0)

    const step = applyCheckedSplice(s0, { from: 3, to: 5, expectedText: "10", insert: "-10" })
    const q1 = transportOccurrenceQuestion(q0, step.edit)
    const t1 = runTrial(step.toSnapshot, cond, { witness: true })
    const r1 = readOccurrence(t1, q1)

    const diff = compareOccurrences(r0, r1)
    assert.equal(diff.status, "ready")
    assert.ok(near(diff.entryDisplacement, 0))
    assert.ok(near(diff.chordLengthDelta, 0))
    assert.ok(near(diff.endDisplacement, 20))
})

test("captureConditions deeply isolates pure data, accepts formatAmbientSnapshot, preserves spawn:false, and never invokes getters", () => {
    const vars = { step: 10, vec: [1, [2, 3]] }
    const pose = { position: [5, 0, 0], rotation: Versor.raw(1, 0, 0, 0) }
    const formattedAbsent = formatAmbientSnapshot("p", {}, null)
    const ambients = [
        formattedAbsent,
        { name: "target", position: [20, 0, 0], rotation: Versor.raw(1, 0, 0, 0), spawn: false, extra: { tag: "a", vals: [1, 2] } },
    ]

    const captured = captureConditions({ env: { vars, pose }, ambients })
    assert.equal(captured.ok, true)
    assert.equal(captured.conditions.comparable, true)
    assert.equal(captured.conditions.ambients.find((a) => a.name === "p").present, false)
    assert.equal(captured.conditions.ambients.find((a) => a.name === "target").spawn, false)

    vars.step = 999
    vars.vec[1].push(99)
    pose.position[0] = 500
    ambients[1].position[0] = 999
    ambients[1].extra.tag = "mutated"
    ambients[1].extra.vals.push(99)

    assert.deepEqual(captured.conditions.env.vars.vec, [1, [2, 3]])
    assert.deepEqual(captured.conditions.ambients.find((a) => a.name === "target").extra.vals, [1, 2])
    assert.equal(captureConditions({ env: { vars: { nested: { a: 1 } } } }).reason, "unsupported-vars")

    const s = createSourceSnapshot("fw step")
    const t = runTrial(s, captured.conditions)
    assert.equal(t.status, "ready")
    assert.ok(near3(t.terminalPose.position, [15, 0, 0]))

    assert.equal(captureConditions({ focus: { line: 1 } }).reason, "focus-forbidden-in-conditions")
    assert.equal(captureConditions({ witness: { line: 1 } }).reason, "witness-filter-forbidden-in-conditions")
    assert.equal(captureConditions({ env: { functions: { f: {} } } }).reason, "unsupported-env-functions")
    assert.equal(captureConditions({ ambients: [{ name: "p", facets: {} }] }).reason, "unsupported-ambients")
    assert.equal(captureConditions({ ambients: { p: { readout: () => 1 } } }).reason, "unsupported-ambients")
    assert.equal(captureConditions({ ambients: [{ name: "p", present: false }, { name: "p", present: false }] }).reason, "unsupported-ambients")
    assert.equal(captureConditions({ ageMs: -1 }).reason, "invalid-age")

    let getterCalled = 0
    const throwingObj = {}
    Object.defineProperty(throwingObj, "pointer", {
        enumerable: true,
        get() { getterCalled++; throw new Error("getter must never be invoked") },
    })
    assert.equal(captureConditions({ ambients: throwingObj }).reason, "unsupported-ambients")
    assert.equal(captureConditions({ env: { vars: throwingObj } }).reason, "unsupported-vars")
    assert.equal(captureConditions(throwingObj).reason, "invalid-conditions")
    assert.equal(getterCalled, 0)

    const randomCond = captureConditions({ allowRandom: true })
    assert.equal(randomCond.ok, true)
    assert.equal(randomCond.conditions.comparable, false)
})

test("owned snapshot/edit/conditions checks reject forgery, revision overflow, and mismatched context", () => {
    const condA = captureConditions({}).conditions
    const condB = captureConditions({}).conditions
    const condRand = captureConditions({ allowRandom: true }).conditions

    const fakeSnap = { token: Symbol("fake"), revision: 0, source: "fw 10" }
    assert.equal(applyCheckedSplice(fakeSnap, { from: 0, to: 0, expectedText: "", insert: "" }).reason, "invalid-snapshot")
    assert.equal(runTrial(fakeSnap, condA).reason, "invalid-snapshot")

    const maxRevSnap = createSourceSnapshot("fw 10", { revision: Number.MAX_SAFE_INTEGER })
    assert.equal(applyCheckedSplice(maxRevSnap, { from: 0, to: 0, expectedText: "", insert: "" }).reason, "revision-overflow")

    const s0 = createSourceSnapshot("fw 10")
    assert.equal(runTrial(s0, { ...condA }).reason, "invalid-conditions")
    assert.equal(applyCheckedSplice(s0, { from: 0, to: 2, expectedText: "bk", insert: "fw" }).reason, "expected-text-mismatch")
    assert.equal(applyCheckedSplice(s0, { from: 3, to: 2, expectedText: "", insert: "" }).reason, "invalid-range")
    assert.equal(applyCheckedSplice(s0, { from: 0, to: 99, expectedText: "", insert: "" }).reason, "invalid-range")

    const rA = readWholeWalk(runTrial(s0, condA))
    const rB = readWholeWalk(runTrial(s0, condB))
    assert.equal(compareWholeWalks(rA, rB).reason, "incomparable-conditions")

    const rRand = readWholeWalk(runTrial(s0, condRand))
    assert.equal(compareWholeWalks(rRand, rRand).reason, "incomparable-conditions")

    const tA = runTrial(s0, condA, { witness: true })
    const tB = runTrial(s0, condB, { witness: true })
    const qA = createOccurrenceQuestion(tA, tA.witness.sightings[0])
    const qB = createOccurrenceQuestion(tB, tB.witness.sightings[0])
    assert.equal(compareOccurrences(readOccurrence(tA, qA), readOccurrence(tB, qB)).reason, "lineage-mismatch")

    const realNoOp = applyCheckedSplice(s0, { from: 0, to: 0, expectedText: "", insert: "" })
    const separateOwned = createSourceSnapshot("fw 99")
    const forgedEdge = Object.freeze({ ...realNoOp.edit, toSnapshot: separateOwned })
    assert.equal(transportOccurrenceQuestion(qA, forgedEdge).reason, "snapshot-mismatch")

    const tRand = runTrial(s0, condRand, { witness: true })
    const qRand = createOccurrenceQuestion(tRand, tRand.witness.sightings[0])
    const rRandOcc = readOccurrence(tRand, qRand)
    assert.equal(compareOccurrences(rRandOcc, rRandOcc).reason, "incomparable-conditions")

    const unrelated = applyCheckedSplice(createSourceSnapshot("fw 10"), { from: 3, to: 5, expectedText: "10", insert: "20" })
    assert.equal(transportOccurrenceQuestion(qA, unrelated.edit).reason, "snapshot-mismatch")
})

test("the third step: no witness, a weaker record, a full notebook and an early look are not absence", () => {
    const snapshot = createSourceSnapshot("loop 4 do\n  speed 10\n  fw 10\nend")
    const conditions = captureConditions({}).conditions
    const full = runTrial(snapshot, conditions, { witness: true })
    const question = createOccurrenceQuestion(full, sightingsAtLine(full.witness, 3)[2])
    assert.equal(readOccurrence(full, question).status, "matched")

    const bare = runTrial(snapshot, conditions)
    const weak = runTrial(snapshot, conditions, { witness: true, terms: true, readingsOnly: true })
    const capped = runTrial(snapshot, conditions, { witness: true, maxSightings: 3 })
    for (const trial of [bare, weak, capped]) assert.deepEqual(trial.terminalPose, full.terminalPose)
    assert.equal(readOccurrence(bare, question).reason, "missing-witness")
    const steps = sightingsAtLine(weak.readings, 3)
    assert.equal(steps.length, 4)
    assert.equal(createOccurrenceQuestion(weak, steps[2]).reason, "readings-only")
    assert.equal(readOccurrence(weak, question).reason, "readings-only")

    const early = runTrial(snapshot, captureConditions({ ageMs: 1500 }).conditions, { witness: true })
    for (const [trial, reason] of [[capped, "witness-truncated"], [early, "trial-unfinished"]]) {
        const answer = readOccurrence(trial, question)
        assert.equal(answer.status, "incomplete")
        assert.equal(answer.capturedCount, 0)
        assert.equal(answer.reason, reason)
    }
})

test("epistemic honesty: truncated witness with 1 match and unfinished ageMs both report incomplete", () => {
    const condFull = captureConditions({}).conditions
    const src = "loop 4 do\n  fw 10\nend"
    const s0 = createSourceSnapshot(src)

    const tFull = runTrial(s0, condFull, { witness: true })
    const iter0Sighting = sightingsAtLine(tFull.witness, 2)[0]
    const q = createOccurrenceQuestion(tFull, iter0Sighting)
    assert.equal(q.status, "active")

    const tCapped = runTrial(s0, condFull, { witness: true, maxSightings: 2 })
    assert.equal(tCapped.witness.truncated, true)
    const rCapped = readOccurrence(tCapped, q)
    assert.equal(rCapped.status, "incomplete")
    assert.equal(rCapped.reason, "witness-truncated")
    assert.equal(rCapped.capturedCount, 1)

    const condCut = captureConditions({ ageMs: 500 }).conditions
    const sSlow = createSourceSnapshot("speed 10\nfw 50")
    const tSlowFull = runTrial(sSlow, condFull, { witness: true })
    const qSlow = createOccurrenceQuestion(tSlowFull, sightingsAtLine(tSlowFull.witness, 2)[0])
    assert.equal(qSlow.status, "active")

    const tCut = runTrial(sSlow, condCut, { witness: true })
    assert.equal(tCut.status, "ready")
    assert.notEqual(tCut.extent, "finished")

    const rCutOcc = readOccurrence(tCut, qSlow)
    assert.equal(rCutOcc.status, "incomplete")
    assert.equal(rCutOcc.reason, "trial-unfinished")

    const rCutWalk = readWholeWalk(tCut)
    assert.equal(rCutWalk.asOfCut, true)
    const diffCut = compareWholeWalks(rCutWalk, rCutWalk)
    assert.equal(diffCut.status, "ready")
    assert.equal(diffCut.asOfCut, true)
})

test("non-root occurrences (def calls and as delegation) are refused cleanly as unsupported", () => {
    const cond = captureConditions({}).conditions

    const sDef = createSourceSnapshot("def leg() do\n  fw 10\nend\nleg()\nleg()")
    const tDef = runTrial(sDef, cond, { witness: true })
    const defFw = sightingsAtLine(tDef.witness, 2)[0]
    assert.ok(defFw)
    const qDef = createOccurrenceQuestion(tDef, defFw)
    assert.equal(qDef.status, "unsupported")
    assert.equal(qDef.reason, "non-root-occurrence")

    const sAs = createSourceSnapshot("loop 2 do\n  as B do\n    fw 10\n  end\nend")
    const tAs = runTrial(sAs, cond, { witness: true })
    const asFw = sightingsAtLine(tAs.witness, 3)[0]
    assert.ok(asFw)
    const qAs = createOccurrenceQuestion(tAs, asFw)
    assert.equal(qAs.status, "unsupported")
    assert.equal(qAs.reason, "non-root-occurrence")
})

test("transport preserves loop count edits, reports unreached on shorter loop, and breaks on token-gluing or structural edits", () => {
    const cond = captureConditions({}).conditions
    const s0 = createSourceSnapshot("loop 5 do\n  fw 10\nend")
    const t0 = runTrial(s0, cond, { witness: true })
    const iter2 = sightingsAtLine(t0.witness, 2)[2]
    const q0 = createOccurrenceQuestion(t0, iter2)
    assert.equal(q0.status, "active")

    const grow = applyCheckedSplice(s0, { from: 5, to: 6, expectedText: "5", insert: "6" })
    const qGrow = transportOccurrenceQuestion(q0, grow.edit)
    assert.equal(qGrow.status, "active")
    assert.equal(readOccurrence(runTrial(grow.toSnapshot, cond, { witness: true }), qGrow).status, "matched")

    const shrink = applyCheckedSplice(s0, { from: 5, to: 6, expectedText: "5", insert: "2" })
    const qShrink = transportOccurrenceQuestion(q0, shrink.edit)
    assert.equal(qShrink.status, "active")
    const rShrink = readOccurrence(runTrial(shrink.toSnapshot, cond, { witness: true }), qShrink)
    assert.equal(rShrink.status, "unreached")

    const glue = applyCheckedSplice(s0, { from: 14, to: 14, expectedText: "", insert: "x" })
    assert.equal(transportOccurrenceQuestion(q0, glue.edit).status, "broken")

    const commentOut = applyCheckedSplice(s0, { from: 12, to: 12, expectedText: "", insert: "# " })
    assert.equal(transportOccurrenceQuestion(q0, commentOut.edit).status, "broken")

    const wrapOpen = applyCheckedSplice(s0, { from: 0, to: 0, expectedText: "", insert: "loop 1 do\n" })
    const qWrapPending = transportOccurrenceQuestion(q0, wrapOpen.edit)
    assert.equal(qWrapPending.status, "pending")
    const wrapClose = applyCheckedSplice(wrapOpen.toSnapshot, {
        from: wrapOpen.toSnapshot.source.length,
        to: wrapOpen.toSnapshot.source.length,
        expectedText: "",
        insert: "\nend",
    })
    assert.equal(transportOccurrenceQuestion(qWrapPending, wrapClose.edit).status, "broken")
})

test("a suspended observation cannot supply a whole-walk comparison after an edit", () => {
    const { conditions } = captureConditions()
    const source = createSourceSnapshot("fw 10\nwait 1\nfw 20")
    const edit = applyCheckedSplice(source, { from: 3, to: 5, expectedText: "10", insert: "12" })
    const baseline = readWholeWalk(runTrial(source, conditions))
    let clock = 0
    const observe = () => observeTrial(edit.toSnapshot, conditions, {}, { clock: () => ++clock, sliceMs: 0 })
    const retired = observe()
    const prefix = retired.next().value
    assert.equal(prefix.snapshot, edit.toSnapshot)
    assert.equal(prefix.conditions, conditions)
    assert.equal(prefix.cue.segments[0].to[0], 12)
    assert.equal(compareWholeWalks(baseline, readWholeWalk(prefix)).status, "unavailable")
    retired.return()
    assert.deepEqual(retired.next(), { value: undefined, done: true })

    const run = observe()
    assert.equal(run.next().done, false)
    const { value, done } = run.next()
    assert.ok(done)
    assert.equal(value.conditions, conditions)
    assert.equal(compareWholeWalks(baseline, readWholeWalk(value)).status, "ready")
})

test('a crowded line key bounds work without publishing partial ink or losing the terminal pose', () => {
    const { conditions } = captureConditions({})
    const read = source => readWholeWalk(runTrial(createSourceSnapshot(source), conditions))
    const before = read('fw 1'), after = read('fw 2')
    const segments = Array.from({ length: 1024 }, (_, i) => ({
        from: [0, 0, 0], to: [1e6, i / 32, 0],
    }))
    const fan = compareWholeWalks(before, { ...after, segments })
    assert.deepEqual(fan.ink, { status: 'unavailable', reason: 'line-comparison-limit' })
    assert.equal(fan.pose.changed, true)
    const retraced = compareWholeWalks(before, { ...after, segments: segments.fill(segments[0]) })
    assert.equal(retraced.ink.status, 'ready')
    assert.equal(retraced.ink.added.length, 1)
})

test("whole-walk comparison surfaces segment-limit and segments-overflow while keeping pose diff ready", () => {
    const cond = captureConditions({}).conditions

    const s1100 = createSourceSnapshot("loop 1100 do\n  fw 1\nend")
    const s1100Turn = applyCheckedSplice(s1100, { from: s1100.source.length, to: s1100.source.length, expectedText: "", insert: "\nrt 90" }).toSnapshot
    const d1100 = compareWholeWalks(
        readWholeWalk(runTrial(s1100, cond)),
        readWholeWalk(runTrial(s1100Turn, cond)),
    )
    assert.equal(d1100.status, "ready")
    assert.equal(d1100.ink.status, "unavailable")
    assert.equal(d1100.ink.reason, "segment-limit")
    assert.equal(d1100.pose.status, "ready")
    assert.equal(d1100.pose.changed, true)

    const s2049 = createSourceSnapshot("loop 2049 do\n  fw 1\nend")
    const s2049Turn = applyCheckedSplice(s2049, { from: s2049.source.length, to: s2049.source.length, expectedText: "", insert: "\nrt 90" }).toSnapshot
    const r2049 = readWholeWalk(runTrial(s2049, cond))
    assert.equal(r2049.segments, null)
    assert.equal(r2049.segmentsOverflow, true)
    const d2049 = compareWholeWalks(r2049, readWholeWalk(runTrial(s2049Turn, cond)))
    assert.equal(d2049.status, "ready")
    assert.equal(d2049.ink.status, "unavailable")
    assert.equal(d2049.ink.reason, "segments-overflow")
    assert.equal(d2049.pose.status, "ready")
    assert.equal(d2049.pose.changed, true)
})
