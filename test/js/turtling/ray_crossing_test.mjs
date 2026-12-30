import { describe, it } from "node:test"
import assert from "node:assert/strict"
import {
    applyCheckedSplice,
    captureConditions,
    compareRayCrossings,
    compareWholeWalks,
    createRayCrossingQuestion,
    createSourceSnapshot,
    readNthRayCrossing,
    readRayCrossings,
    readWholeWalk,
    runTrial,
} from "../../../assets/js/turtling/trial_reading.js"

const approx = (actual, expected, eps = 1e-4, msg = "") => {
    assert.ok(
        typeof actual === "number" && Math.abs(actual - expected) <= eps,
        `${msg ? msg + ": " : ""}expected ${actual} to be within ${eps} of ${expected}`,
    )
}

const defaultCond = () => captureConditions().conditions
const run = (source, cond = defaultCond()) => runTrial(createSourceSnapshot(source), cond)

describe("trial_reading ray-crossing generic reading", () => {
    it("validates ray question geometry and rejects forged questions and bad indices", () => {
        assert.equal(createRayCrossingQuestion({ origin: [0, 0] }).reason, "invalid-origin")
        assert.equal(createRayCrossingQuestion({ direction: [0, 0, 0] }).reason, "invalid-direction")
        assert.equal(createRayCrossingQuestion({ normal: [0, 0, 0] }).reason, "invalid-normal")
        assert.equal(createRayCrossingQuestion({ direction: [1, 0, 0], normal: [2, 0, 0] }).reason, "parallel-normal")
        assert.equal(createRayCrossingQuestion({ minRadius: -1 }).reason, "invalid-min-radius")
        assert.equal(createRayCrossingQuestion({ tolerance: 0 }).reason, "invalid-tolerance")

        const q = createRayCrossingQuestion({ origin: [0, 0, 0], direction: [3, 4, 0], normal: [0, 0, 5] })
        assert.equal(q.status, "active")
        approx(q.direction[0], 0.6)
        approx(q.direction[1], 0.8)
        assert.deepEqual(q.normal, [0, 0, 1])

        const trial = run("fw 10")
        const forged = Object.freeze({ ...q })
        assert.equal(readRayCrossings(trial, forged).reason, "invalid-question")

        const reading = readRayCrossings(trial, q)
        assert.equal(readNthRayCrossing(reading, 0).reason, "invalid-index")
        assert.equal(readNthRayCrossing(reading, 1.5).reason, "invalid-index")
        assert.equal(readNthRayCrossing(null, 1).reason, "invalid-reading")
    })

    it("discovery 1 (spiral): separates additive from multiplicative, stays honest before crossing 4, and tracks knob pokes", () => {
        const additiveSrc = (turns, steps = 36, stepSize = 5) => `let r0 = 10
let stepSize = ${stepSize}
let turns = ${turns}
let steps = ${steps}
let total = turns * steps
jmp r0
loop total do
  let s = count + 1
  let th = s * (360 / steps)
  let r = r0 + stepSize * (s / steps)
  goto r * cos(th) r * sin(th)
end`

        const multiplicativeSrc = (turns, steps = 36, factor = 1.5) => `let r0 = 10
let factor = ${factor}
let turns = ${turns}
let steps = ${steps}
let total = turns * steps
jmp r0
loop total do
  let s = count + 1
  let th = s * (360 / steps)
  let r = r0 * (factor ^ (s / steps))
  goto r * cos(th) r * sin(th)
end`

        const cond = defaultCond()
        const posX = createRayCrossingQuestion({ origin: [0, 0, 0], direction: [1, 0, 0] })

        const add2 = readRayCrossings(run(additiveSrc(2), cond), posX)
        const mul2 = readRayCrossings(run(multiplicativeSrc(2), cond), posX)

        assert.equal(add2.status, "ready")
        assert.equal(add2.complete, true)
        assert.deepEqual(add2.radii.map((r) => Number(r.toFixed(6))), [10, 15, 20])
        assert.deepEqual(mul2.radii.map((r) => Number(r.toFixed(6))), [10, 15, 22.5])

        approx(add2.radii[0], mul2.radii[0], 1e-6, "crossing 1 agrees")
        approx(add2.radii[1], mul2.radii[1], 1e-6, "crossing 2 agrees")
        assert.deepEqual(add2.differences.map((d) => Number(d.toFixed(6))), [5, 5])
        assert.deepEqual(mul2.ratios.map((r) => Number(r.toFixed(6))), [1.5, 1.5])

        const add4Before = readNthRayCrossing(add2, 4)
        const mul4Before = readNthRayCrossing(mul2, 4)
        assert.equal(add4Before.status, "not-observed")
        assert.equal(add4Before.reason, "walk-finished-before-crossing")
        assert.equal(add4Before.observedCount, 3)
        assert.equal(mul4Before.status, "not-observed")

        const add3 = readRayCrossings(run(additiveSrc(3), cond), posX)
        const mul3 = readRayCrossings(run(multiplicativeSrc(3), cond), posX)
        approx(readNthRayCrossing(add3, 4).radius, 25, 1e-6)
        approx(readNthRayCrossing(mul3, 4).radius, 33.75, 1e-6)

        const addInterior = readRayCrossings(run(additiveSrc(3, 37), cond), posX)
        assert.equal(addInterior.count, 4)
        approx(addInterior.radii[0], 10, 1e-4)
        approx(addInterior.radii[1], 15, 1e-2)
        approx(addInterior.radii[2], 20, 1e-2)
        approx(addInterior.radii[3], 25, 1e-2)

        const snap0 = createSourceSnapshot(additiveSrc(3, 36, 5))
        const idx = snap0.source.indexOf("5\n")
        const spliced = applyCheckedSplice(snap0, { from: idx, to: idx + 1, expectedText: "5", insert: "8" })
        assert.equal(spliced.ok, true)
        const r0 = readRayCrossings(runTrial(snap0, cond), posX)
        const r1 = readRayCrossings(runTrial(spliced.toSnapshot, cond), posX)
        const cmp = compareRayCrossings(r0, r1)
        assert.equal(cmp.status, "ready")
        assert.equal(cmp.countDelta, 0)
        assert.deepEqual(cmp.entries.map((e) => Number(e.radiusDelta.toFixed(6))), [0, 3, 6, 9])
    })

    it("discovery 2 (circle): fixed side grows linearly while fixed perimeter converges to fixed radius", () => {
        const cond = defaultCond()
        const diagRay = createRayCrossingQuestion({ origin: [0, 0, 0], direction: [1, -1, 0], minRadius: 1 })
        const fixedSideRadii = []
        const fixedPerimRadii = []
        const fixedPerimWalks = []

        for (const n of [4, 8, 16, 32, 64]) {
            const trSide = run(`loop ${n} do\n  fw 40\n  rt 360 / ${n}\nend`, cond)
            const trPerim = run(`let P = 360\nloop ${n} do\n  fw P / ${n}\n  rt 360 / ${n}\nend`, cond)
            fixedSideRadii.push(readRayCrossings(trSide, diagRay).radii[0])
            fixedPerimRadii.push(readRayCrossings(trPerim, diagRay).radii[0])
            fixedPerimWalks.push(readWholeWalk(trPerim).walkLength)
        }

        for (let i = 1; i < fixedSideRadii.length; i++) {
            assert.ok(fixedSideRadii[i] > fixedSideRadii[i - 1], "fixed side radius increases with n")
        }
        assert.ok(fixedSideRadii[4] > 500)

        const targetChord = (360 / Math.PI) * Math.SQRT1_2
        for (let i = 1; i < fixedPerimRadii.length; i++) {
            assert.ok(
                Math.abs(fixedPerimRadii[i] - targetChord) < Math.abs(fixedPerimRadii[i - 1] - targetChord),
                "fixed perimeter radius converges monotonically toward circle chord",
            )
        }
        for (const w of fixedPerimWalks) approx(w, 360, 1e-4)
    })

    it("discovery 3 (arc): holds walked length near 100 while displacement shrinks to zero", () => {
        const cond = defaultCond()
        const w0 = readWholeWalk(run("fw 100", cond))
        const w180 = readWholeWalk(run("arc (100/pi) 180", cond))
        const w360 = readWholeWalk(run("arc (100/(2*pi)) 360", cond))

        approx(w0.walkLength, 100, 0.2)
        approx(w0.displacement, 100, 1e-3)
        approx(w180.walkLength, 100, 0.2)
        approx(w180.displacement, 200 / Math.PI, 0.05)
        approx(w360.walkLength, 100, 0.2)
        approx(w360.displacement, 0, 1e-3)

        const shiftedCond = captureConditions({
            env: { pose: { position: [10, 20, 0], rotation: [0, 0, 0, 1] } },
        }).conditions
        const wShifted = readWholeWalk(run("fw 50", shiftedCond))
        approx(wShifted.walkLength, 50, 1e-6)
        approx(wShifted.displacement, 50, 1e-6)
    })

    it("discovery 4 (star): discrete integer k reveals first return at 12 / gcd(12, k)", () => {
        const cond = defaultCond()
        const star = (k) => `let n = 12
let k = ${k}
let radius = 80
jmp radius
loop n do
  let th = (count + 1) * k * (360 / n)
  goto radius * cos(th) radius * sin(th)
end`
        const rimRay = createRayCrossingQuestion({ origin: [0, 0, 0], direction: [1, 0, 0], minRadius: 79 })
        const gcd = (a, b) => (b === 0 ? a : gcd(b, a % b))

        for (const k of [1, 2, 3, 4, 5]) {
            const r = readRayCrossings(run(star(k), cond), rimRay)
            const expectedOrder = 12 / gcd(12, k)
            assert.equal(r.distinctPlaces, 1)
            assert.equal(r.crossings[1].segmentIndex + 1, expectedOrder, `k=${k} first return`)
            assert.equal(r.count, 1 + 12 / expectedOrder)
        }

        const r6 = readRayCrossings(run(star(6), cond), rimRay)
        assert.equal(r6.count, 0)
        assert.equal(r6.alongCount, 12)
        const nth6 = readNthRayCrossing(r6, 1)
        assert.equal(nth6.status, "not-observed")
        assert.equal(nth6.reason, "walk-ran-along-ray")
        assert.equal(nth6.alongCount, 12)
    })

    it("discovery 5 (ripple): distinguishes fixed-place vertical probe from moving horizontal wave crossings", () => {
        const cond = defaultCond()
        const ripple = (amp, phase) => `let amp = ${amp}
let phase = ${phase}
lt 90
jmp amp * sin(0 - phase)
rt 90
loop 72 do
  let px = (count + 1) * 5
  let py = amp * sin(px * 3 - phase)
  goto px py
end`
        const placeProbe = createRayCrossingQuestion({ origin: [50, 0, 0], direction: [0, 1, 0], bilateral: true })
        const waveAxis = createRayCrossingQuestion({ origin: [0, 0, 0], direction: [1, 0, 0], minRadius: 0 })

        const tA20P0 = run(ripple(20, 0), cond)
        const tA20P30 = run(ripple(20, 30), cond)
        const tA20P60 = run(ripple(20, 60), cond)
        const tA40P0 = run(ripple(40, 0), cond)
        const tA40P30 = run(ripple(40, 30), cond)

        approx(readRayCrossings(tA20P0, placeProbe).alongs[0], 10, 1e-4)
        approx(readRayCrossings(tA20P30, placeProbe).alongs[0], 20 * Math.sin((120 * Math.PI) / 180), 1e-3)
        approx(readRayCrossings(tA20P60, placeProbe).alongs[0], 20, 1e-4)

        const cmpAmpProbe = compareRayCrossings(
            readRayCrossings(tA20P30, placeProbe),
            readRayCrossings(tA40P30, placeProbe),
        )
        approx(cmpAmpProbe.entries[0].radiusRatio, 2, 1e-4)

        const cmpAmpWave = compareRayCrossings(
            readRayCrossings(tA20P30, waveAxis),
            readRayCrossings(tA40P30, waveAxis),
        )
        for (const entry of cmpAmpWave.entries) {
            approx(entry.radiusDelta, 0, 1e-6, "doubling amplitude does not change crossing position")
            assert.equal(entry.sideChanged, false)
        }

        const cmpPhaseWave = compareRayCrossings(
            readRayCrossings(tA20P0, waveAxis),
            readRayCrossings(tA20P30, waveAxis),
        )
        for (const entry of cmpPhaseWave.entries.slice(0, 5)) {
            approx(entry.radiusDelta, 10, 1e-4, "wave advances outward by phase / 3")
            assert.equal(entry.sideChanged, false)
        }

        const minOneAxis = createRayCrossingQuestion({ origin: [0, 0, 0], direction: [1, 0, 0], minRadius: 1 })
        const cmpNewWaveEnter = compareRayCrossings(
            readRayCrossings(tA20P0, minOneAxis),
            readRayCrossings(tA20P30, minOneAxis),
        )
        assert.equal(cmpNewWaveEnter.entries[0].sideChanged, true)
    })

    it("discovery 6 (retracing): same ink coverage and distinctPlaces, doubled crossing count and walkLength", () => {
        const cond = defaultCond()
        const sq1 = run("loop 4 do\n  fw 50\n  rt 90\nend", cond)
        const sq2 = run("loop 8 do\n  fw 50\n  rt 90\nend", cond)
        const ray = createRayCrossingQuestion({ origin: [25, 10, 0], direction: [0, -1, 0] })

        const wCmp = compareWholeWalks(readWholeWalk(sq1), readWholeWalk(sq2))
        assert.equal(wCmp.ink.changed, false)
        assert.equal(wCmp.pose.changed, false)
        approx(readWholeWalk(sq1).walkLength, 200, 1e-6)
        approx(readWholeWalk(sq2).walkLength, 400, 1e-6)

        const r1 = readRayCrossings(sq1, ray)
        const r2 = readRayCrossings(sq2, ray)
        const rCmp = compareRayCrossings(r1, r2)
        assert.equal(r1.count, 2)
        assert.equal(r1.distinctPlaces, 2)
        assert.equal(r2.count, 4)
        assert.equal(r2.distinctPlaces, 2)
        assert.equal(rCmp.countDelta, 2)
        assert.equal(rCmp.distinctPlacesDelta, 0)
    })

    it("handles vertex touch vs cross, along-ray walks, behind-origin, leading zero-length segments, and 3D plane geometry", () => {
        const cond = defaultCond()
        const posX = createRayCrossingQuestion({ origin: [0, 0, 0], direction: [1, 0, 0], normal: [0, 0, 1] })

        const bounce = run("jmp 10\nlt 90\njmp 10\ngoto 20 0\ngoto 30 10", cond)
        const rBounce = readRayCrossings(bounce, posX)
        assert.equal(rBounce.count, 0)
        assert.equal(rBounce.touchCount, 1)

        const vertexCross = run("jmp 10\nlt 90\njmp 10\ngoto 20 0\ngoto 30 -10", cond)
        const rVtx = readRayCrossings(vertexCross, posX)
        assert.equal(rVtx.count, 1)
        approx(rVtx.radii[0], 20, 1e-6)

        const alongWalk = run("jmp 10\nlt 90\njmp -5\ngoto 10 0\ngoto 25 0\ngoto 25 5", cond)
        const rAlong = readRayCrossings(alongWalk, posX)
        assert.equal(rAlong.count, 0)
        assert.equal(rAlong.alongCount, 1)
        const alongEvt = rAlong.events.find((e) => e.kind === "along")
        approx(alongEvt.enterAlong, 10, 1e-6)
        approx(alongEvt.exitAlong, 25, 1e-6)
        approx(alongEvt.overlapLength, 15, 1e-6)
        approx(alongEvt.residual, 0, 1e-6)

        const farMissSmall = readRayCrossings(
            run("fw 1000\nrt 90\nfw 100", cond),
            createRayCrossingQuestion({ origin: [1000.0004, 0, 0], direction: [0, 1, 0] }),
        )
        const farMissHuge = readRayCrossings(
            run("fw 1000000\nrt 90\nfw 100", cond),
            createRayCrossingQuestion({ origin: [1000000.0004, 0, 0], direction: [0, 1, 0] }),
        )
        const farHitAlong = readRayCrossings(
            run("fw 1000000\nrt 90\nfw 100", cond),
            createRayCrossingQuestion({ origin: [1000000, 0, 0], direction: [0, -1, 0] }),
        )
        const farHitCross = readRayCrossings(
            run("jmp 1000000\nlt 90\njmp -50\nfw 100", cond),
            createRayCrossingQuestion({ origin: [999900, 0, 0], direction: [1, 0, 0] }),
        )
        assert.equal(farMissSmall.events.length, 0)
        assert.equal(farMissHuge.events.length, 0)
        assert.equal(farMissHuge.alongCount, 0)
        assert.equal(farHitAlong.alongCount, 1)
        approx(farHitAlong.events[0].overlapLength, 100, 1e-4)
        assert.equal(farHitCross.count, 1)
        approx(farHitCross.radii[0], 100, 1e-4)

        const behindWalk = run("jmp -10\nlt 90\njmp -5\ngoto -10 5", cond)
        const rBehind = readRayCrossings(behindWalk, posX)
        assert.equal(rBehind.count, 0)
        assert.equal(rBehind.behindCount, 1)

        const leadingZero = run("jmp 15\nfw 0\nlt 90\nfw 10", cond)
        const rZero = readRayCrossings(leadingZero, posX)
        assert.equal(rZero.count, 1)
        approx(rZero.radii[0], 15, 1e-6)

        const zUpSkew = run("jmp 10\npitch 90\njmp 5\npitch -90\nlt 90\njmp -5\nfw 10", cond)
        const rSkew = readRayCrossings(zUpSkew, posX)
        assert.equal(rSkew.count, 0)

        const zPierceInterior = run("jmp 10\npitch 90\njmp 5\npitch 180\nfw 10", cond)
        const rPierce = readRayCrossings(zPierceInterior, posX)
        assert.equal(rPierce.count, 1)
        approx(rPierce.radii[0], 10, 1e-4)

        const zPierceVertex = run("jmp 10\npitch 90\njmp 5\npitch 180\nfw 5\nfw 5", cond)
        const rPierceVtx = readRayCrossings(zPierceVertex, posX)
        assert.equal(rPierceVtx.count, 1)
        approx(rPierceVtx.radii[0], 10, 1e-4)

        const zBounceVertex = run("jmp 10\npitch 90\njmp 5\npitch 180\nfw 5\npitch 180\nfw 5", cond)
        const rBounce3d = readRayCrossings(zBounceVertex, posX)
        assert.equal(rBounce3d.count, 0)
        assert.equal(rBounce3d.touchCount, 1)
    })

    it("preserves epistemic honesty across ageMs in-flight cuts and segments-overflow", () => {
        const posX = createRayCrossingQuestion({ origin: [0, 0, 0], direction: [1, 0, 0] })
        const timedSpiral = `jmp 10
lt 90
fw 5
wait 0.2
goto 20 -5
goto 20 5`
        const condCut = captureConditions({ ageMs: 50 }).conditions
        const cutTrial = run(timedSpiral, condCut)
        assert.equal(cutTrial.extent, "in-flight")
        const rCut = readRayCrossings(cutTrial, posX)
        assert.equal(rCut.status, "ready")
        assert.equal(rCut.complete, false)
        assert.equal(rCut.asOfCut, true)
        assert.equal(readNthRayCrossing(rCut, 1).status, "observed")
        assert.equal(readNthRayCrossing(rCut, 1).asOfCut, true)
        const cut2 = readNthRayCrossing(rCut, 2)
        assert.equal(cut2.status, "not-observed-yet")
        assert.equal(cut2.reason, "trial-unfinished")
        assert.equal(cut2.asOfCut, true)

        const condFull = captureConditions({ ageMs: 500 }).conditions
        const fullTrial = run(timedSpiral, condFull)
        const rFull = readRayCrossings(fullTrial, posX)
        assert.equal(rFull.complete, true)
        approx(readNthRayCrossing(rFull, 2).radius, 15, 1e-4)
        approx(readNthRayCrossing(rFull, 3).radius, 20, 1e-4)
        assert.equal(readNthRayCrossing(rFull, 4).status, "not-observed")

        const ovTrial = run("loop 2049 do\n  fw 1\nend", defaultCond())
        const rOv = readRayCrossings(ovTrial, posX)
        assert.equal(rOv.status, "incomplete")
        assert.equal(rOv.reason, "segments-overflow")
        assert.equal(rOv.complete, false)
        const ovNth = readNthRayCrossing(rOv, 1)
        assert.equal(ovTrial.extent, "finished")
        assert.equal(rOv.asOfCut, false)
        assert.equal(rOv.count, null)
        assert.equal(ovNth.status, "incomplete")
        assert.equal(ovNth.asOfCut, false)
        assert.equal(ovNth.observedCount, null)
        assert.equal(ovNth.reason, "segments-overflow")
    })
})
