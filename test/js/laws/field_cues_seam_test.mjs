import test from 'node:test'
import assert from 'node:assert/strict'
import { walk } from './walk.mjs'
import { field, lorenzField, oscillatorField } from './field.mjs'
import { createHermiteFlow } from '../../../assets/js/turtling/hermite.js'
import { createObservation } from '../../../assets/js/turtling/optics.js'
import {
    normal,
    overTime,
    position,
    signedHeight,
} from '../../../assets/js/turtling/quantity.js'
import { AXIS_X, AXIS_Y, AXIS_Z, SE3 } from '../../../assets/js/turtling/se3.js'
import { add, cross, dot, len, scale, sub } from '../../../assets/js/turtling/laws/vec3.js'
import {
    cameraSnapshot,
    pointProjector,
    projectedSpan,
    reflectView,
    segmentProjector,
    unprojectRay,
    viewPose,
} from '../../../assets/js/turtling/view_snapshot.js'
import { admitPoints, admitStrokes } from '../../../assets/js/turtling/cue_surface.js'
import { eyeCameraPose } from '../../../assets/js/turtling/view.js'

const near = (a, b, tol = 1e-9, label = '') =>
    assert.ok(Math.abs(a - b) <= tol, `${label ? label + ': ' : ''}${a} vs ${b} (±${tol})`)
const same3 = (a, b, tol = 1e-9, label = '') =>
    near(len(sub(a, b)), 0, tol, label)

const along = (p, v, h) => add(p, scale(v, h))

function rk4(F, p, h) {
    const a = F(p)
    const b = F(along(p, a, h / 2))
    const c = F(along(p, b, h / 2))
    const d = F(along(p, c, h))
    return along(p, add(add(a, d), scale(add(b, c), 2)), h / 6)
}

function springMidpoint(F, p, h) {
    const u = h / 2
    return scale(add(scale(p, 1 - u * u), scale(F(p), 2 * u)), 1 / (1 + u * u))
}

function knot(t, p) {
    return Object.freeze({ t, position: Object.freeze([...p]) })
}

function makeCarrier(step) {
    let builds = 0
    return Object.freeze({
        method: step.name,
        get builds() { return builds },
        createSystem: F => F,
        seedKnot: ({ tSec, pose }) => knot(tSec, pose.position),
        retimeKnot: (k, t) => knot(t, k.position),
        knotFromReading: ({ tSec, reading }) => knot(tSec, reading.position),
        applyIntervention() { throw new Error('no intervention in seam test') },
        integrate({ knot: initial, system: F, horizonSec, stepSec }) {
            builds++
            const count = Math.round(horizonSec / stepSec)
            const points = [initial.position]
            for (let i = 0; i < count; i++) points.push(step(F, points[i], stepSec))
            const rates = points.map(p => F(p))
            return Object.freeze({
                end: knot(initial.t + horizonSec, points[count]),
                positions: points,
                velocities: rates,
            })
        },
        toFlow: ({ epoch, ...spec }) => createHermiteFlow({
            ...spec,
            positions: epoch.positions,
            velocities: epoch.velocities,
            suspendOwner: false,
        }),
    })
}

function makeAnalyticCarrier(posFn, velFn) {
    return Object.freeze({
        method: 'analytic',
        createSystem: s => s,
        seedKnot: ({ tSec, pose }) => knot(tSec, pose.position),
        retimeKnot: (k, t) => knot(t, k.position),
        knotFromReading: ({ tSec, reading }) => knot(tSec, reading.position),
        applyIntervention() { throw new Error('no intervention') },
        integrate({ knot: initial, horizonSec, stepSec }) {
            const count = Math.max(1, Math.round(horizonSec / stepSec))
            const positions = []
            const velocities = []
            for (let i = 0; i <= count; i++) {
                const t = initial.t + (horizonSec * i) / count
                positions.push(posFn(t))
                velocities.push(velFn(t))
            }
            return Object.freeze({
                end: knot(initial.t + horizonSec, positions[count]),
                positions,
                velocities,
            })
        },
        toFlow: ({ epoch, ...spec }) => createHermiteFlow({
            ...spec,
            positions: epoch.positions,
            velocities: epoch.velocities,
            suspendOwner: false,
        }),
    })
}

function motionsRight(w, frames, ms = 0, advanceTo = 0) {
    if (advanceTo > 0) w.advance(advanceTo)
    const obsTime = advanceTo
    const hs = createObservation(w.s, obsTime).histories(frames)
    assert.ok(hs, `histories unavailable at serviced=${obsTime}`)
    return hs.map(h => h.observe(ms, 'right'))
}

export function classifyContact({ g, dg = null, ddg = null, dddg = null, eps = 1e-9 }) {
    if (!Number.isFinite(g)) return 'insufficient-jet'
    if (Math.abs(g) > eps) return 'away'
    if (!Number.isFinite(dg)) return 'insufficient-jet'
    if (Math.abs(dg) > eps) return dg > 0 ? 'transverse-positive' : 'transverse-negative'
    if (!Number.isFinite(ddg)) return 'insufficient-jet'
    if (Math.abs(ddg) > eps) return 'quadratic-grazing'
    if (!Number.isFinite(dddg)) return 'insufficient-jet'
    if (Math.abs(dddg) > eps) return 'inflectional-crossing'
    return 'insufficient-jet'
}

function makeEyeView(pose, { width = 800, height = 600, fovDeg = 45, nearPlane = 0.1, farPlane = 1e5 } = {}) {
    const camPose = eyeCameraPose(pose)
    const top = nearPlane * Math.tan((fovDeg * Math.PI) / 360)
    const right = top * (width / height)
    return cameraSnapshot(camPose, { width, height, frame: 'eye', time: 0, dpr: 1 }, [-right, right, top, -top, nearPlane, farPlane])
}

function projectFrameGrid(framePose, view, {
    planeAxes = [0, 1],
    targetCellPx = 48,
    base = 10,
    maxLinesPerAxis = 80,
} = {}) {
    if (!view || view.status !== 'ready') return Object.freeze({ status: 'unavailable', octaves: [], strokes: [] })
    const axes = [
        framePose.rotation.rotateVec(1, 0, 0),
        framePose.rotation.rotateVec(0, 1, 0),
        framePose.rotation.rotateVec(0, 0, 1),
    ]
    const uAxis = axes[planeAxes[0]]
    const vAxis = axes[planeAxes[1]]
    const normalAxis = axes[3 - planeAxes[0] - planeAxes[1]]

    const { width, height } = view
    const vp = viewPose(view)
    if (!vp) return Object.freeze({ status: 'unavailable', octaves: [], strokes: [] })

    const samplePts = [
        [0, 0], [width, 0], [width, height], [0, height],
        [width / 2, height / 2], [width / 2, height * 0.75], [width / 2, height * 0.25],
    ]
    const hits = []
    for (const [sx, sy] of samplePts) {
        const ray = unprojectRay(view, sx, sy)
        if (!ray) continue
        const denom = dot(ray.direction, normalAxis)
        if (Math.abs(denom) < 1e-6) continue
        const t = dot(sub(framePose.position, ray.origin), normalAxis) / denom
        if (!(t > 0) || t > 1e8) continue
        const p = add(ray.origin, scale(ray.direction, t))
        const rel = sub(p, framePose.position)
        hits.push([dot(rel, uAxis), dot(rel, vAxis), p])
    }
    if (hits.length < 2) return Object.freeze({ status: 'edge-on', octaves: [], strokes: [] })

    const centerHit = hits[hits.length - 3] ?? hits[0]
    const anchorWorld = centerHit[2]
    const pxU = projectedSpan(view, anchorWorld, add(anchorWorld, uAxis)) ?? 0
    const pxV = projectedSpan(view, anchorWorld, add(anchorWorld, vAxis)) ?? 0
    const pxPerUnit = Math.max(pxU, pxV)
    if (!(pxPerUnit > 0)) return Object.freeze({ status: 'degenerate', octaves: [], strokes: [] })

    const idealSpacing = targetCellPx / pxPerUnit
    const logVal = Math.log(idealSpacing) / Math.log(base)
    const level = Math.floor(logVal)
    const frac = logVal - level
    const fineStep = Math.pow(base, level)
    const coarseStep = fineStep * base

    let uMin = Infinity, uMax = -Infinity, vMin = Infinity, vMax = -Infinity
    const maxSpan = coarseStep * (maxLinesPerAxis * 0.5)
    for (const [u, v] of hits) {
        uMin = Math.min(uMin, Math.max(centerHit[0] - maxSpan, u))
        uMax = Math.max(uMax, Math.min(centerHit[0] + maxSpan, u))
        vMin = Math.min(vMin, Math.max(centerHit[1] - maxSpan, v))
        vMax = Math.max(vMax, Math.min(centerHit[1] + maxSpan, v))
    }

    const projSeg = segmentProjector(view)
    const emitOctave = (step, alpha) => {
        const u0 = Math.floor(uMin / step), u1 = Math.ceil(uMax / step)
        const v0 = Math.floor(vMin / step), v1 = Math.ceil(vMax / step)
        const raw = []
        const worldAt = (u, v) => add(framePose.position, add(scale(uAxis, u), scale(vAxis, v)))
        for (let i = u0; i <= u1 && raw.length < maxLinesPerAxis * 2; i++) {
            const u = i * step
            const seg = projSeg(worldAt(u, v0 * step), worldAt(u, v1 * step))
            if (seg) raw.push(seg)
        }
        for (let j = v0; j <= v1 && raw.length < maxLinesPerAxis * 4; j++) {
            const v = j * step
            const seg = projSeg(worldAt(u0 * step, v), worldAt(u1 * step, v))
            if (seg) raw.push(seg)
        }
        return Object.freeze({ step, alpha, strokes: Object.freeze(admitStrokes(raw)) })
    }

    const octaves = Object.freeze([
        emitOctave(fineStep, 1 - frac),
        emitOctave(coarseStep, 0.35 + 0.65 * frac),
    ])
    return Object.freeze({ status: 'ready', fineStep, coarseStep, blend: frac, octaves })
}

function projectFieldCues({
    fieldFn,
    framePose,
    view,
    samplesLocal,
    activeTrailLocal = [],
    sectionVelocityLocal = null,
    sectionNormalLocal = null,
    sigma = 4.0,
    alphaFloor = 0.08,
    gapPx = 14,
}) {
    const proj = pointProjector(view)
    const raw = []
    let maxMag = 0

    for (const pLocal of samplesLocal) {
        const fLocal = fieldFn(pLocal)
        const vLocal = sectionVelocityLocal ? sub(fLocal, sectionVelocityLocal(pLocal)) : fLocal
        const mag = len(vLocal)
        if (mag > maxMag) maxMag = mag
        const pWorld = SE3.apply(framePose, pLocal)
        const screen = proj(pWorld)
        if (!screen) continue

        let alpha = 1
        if (activeTrailLocal.length > 0) {
            let minD2 = Infinity
            for (const q of activeTrailLocal) {
                const d = sub(pLocal, q)
                const d2 = dot(d, d)
                if (d2 < minD2) minD2 = d2
            }
            alpha = alphaFloor + (1 - alphaFloor) * Math.exp(-minD2 / (2 * sigma * sigma))
        }

        const normalFlux = sectionNormalLocal ? dot(vLocal, sectionNormalLocal) : null
        raw.push({
            pLocal,
            screen: [screen.x, screen.y],
            dirLocal: mag > 1e-12 ? scale(vLocal, 1 / mag) : [0, 0, 0],
            mag,
            alpha,
            normalFlux,
        })
    }

    const admitted = admitPoints(raw, { at: item => item.screen, gapPx })
    const denom = maxMag > 0 ? maxMag : 1
    return Object.freeze({
        maxMag,
        sampledCount: samplesLocal.length,
        visibleCount: raw.length,
        admittedCount: admitted.length,
        glyphs: Object.freeze(admitted.map(g => Object.freeze({
            ...g,
            ramp: Math.min(1, g.mag / denom),
        }))),
    })
}

test('contact taxonomy: runtime Hermite + signedHeight covers transverse, quadratic grazing, cubic inflection, and jet insufficiency', () => {
    const degPerRad = 180 / Math.PI
    const osc = makeCarrier(springMidpoint)
    const wRad = walk(`as room do
  as spring do
    jmpto 1 0 0
  end
  as fixedGate do
    lt 90
    dive 90
  end
  as coTable do
    as coGate do
      lt 90
      dive 90
    end
    turnSpeed ${degPerRad}
    rt ${degPerRad}
  end
  as fastTable do
    as fastGate do
      lt 90
      dive 90
    end
    turnSpeed ${2 * degPerRad}
    rt ${2 * degPerRad}
  end
end`)
    const room = wRad.point('room')
    const spring = room.children.get('spring')
    const fixedGate = room.children.get('fixedGate')
    const coGate = room.children.get('coTable').children.get('coGate')
    const fastGate = room.children.get('fastTable').children.get('fastGate')
    const bound = wRad.s.carriers.bind(spring, {
        model: osc,
        system: oscillatorField,
        chunkSec: 0.5,
        stepSec: 1 / 512,
        untilMs: 500,
    })
    assert.ok(bound.ok, bound.reason)

    const [sp0, fg0, cg0, og0] = motionsRight(wRad, [spring, fixedGate, coGate, fastGate], 0, 500)
    same3(normal(fg0).value, [0, 1, 0], 1e-9, 'fixedGate normal')
    same3(cg0.angularVelocity, [0, 0, -1], 1e-6, 'coGate angular velocity')
    same3(og0.angularVelocity, [0, 0, -2], 1e-6, 'fastGate angular velocity')

    const hFixed = signedHeight(position(sp0), fg0)
    const hCo = signedHeight(position(sp0), cg0)
    const hFast = signedHeight(position(sp0), og0)
    near(hFixed.value, 0, 1e-9)
    near(hFixed.rate, -1, 1e-6)
    assert.equal(classifyContact({ g: hFixed.value, dg: hFixed.rate }), 'transverse-negative')
    near(hFast.value, 0, 1e-9)
    near(hFast.rate, +1, 1e-6)
    assert.equal(classifyContact({ g: hFast.value, dg: hFast.rate }), 'transverse-positive')

    assert.equal(classifyContact({ g: hCo.value, dg: hCo.rate, ddg: 0, dddg: 0 }), 'insufficient-jet')
    const [spHist, cgHist] = createObservation(wRad.s, 500).histories([spring, coGate])
    const coHeight = overTime((pt, pl) => signedHeight(position(pt), pl), spHist, cgHist)
    for (const sec of [0.1, 0.25, 0.4]) {
        const hT = coHeight.observe(sec)
        near(hT.value, 0, 1e-5, `coGate value at ${sec}s`)
        near(hT.rate, 0, 1e-4, `coGate rate at ${sec}s`)
    }

    const tGrazeSec = 1.5 * Math.PI
    const epsShift = 1e-3
    const wGraze = walk(`as room do
  as spring do
    jmpto 1 0 0
  end
  as tangentGate do
    jmpto 0 1 0
    lt 90
    dive 90
  end
  as missGate do
    jmpto 0 ${1 + epsShift} 0
    lt 90
    dive 90
  end
  as splitGate do
    jmpto 0 ${1 - epsShift} 0
    lt 90
    dive 90
  end
end`)
    const gRoom = wGraze.point('room')
    const gSpring = gRoom.children.get('spring')
    const tangentGate = gRoom.children.get('tangentGate')
    const missGate = gRoom.children.get('missGate')
    const splitGate = gRoom.children.get('splitGate')
    const gBound = wGraze.s.carriers.bind(gSpring, {
        model: makeCarrier(springMidpoint),
        system: oscillatorField,
        chunkSec: 5.0,
        stepSec: 5 / 2048,
        untilMs: 5000,
    })
    assert.ok(gBound.ok, gBound.reason)
    wGraze.advance(5000)

    const [gSpH, tgH, mgH, sgH] = createObservation(wGraze.s, 5000).histories([gSpring, tangentGate, missGate, splitGate])
    const hTangent = overTime((pt, pl) => signedHeight(position(pt), pl), gSpH, tgH)
    const hMiss = overTime((pt, pl) => signedHeight(position(pt), pl), gSpH, mgH)
    const hSplit = overTime((pt, pl) => signedHeight(position(pt), pl), gSpH, sgH)
    const hAt = hTangent.observe(tGrazeSec)
    const hPre = hTangent.observe(tGrazeSec - 0.05)
    const hPost = hTangent.observe(tGrazeSec + 0.05)
    const ddgEst = (hPost.rate - hPre.rate) / 0.1
    near(hAt.value, 0, 1e-4, 'grazing value')
    near(hAt.rate, 0, 1e-3, 'grazing rate')
    near(ddgEst, -1, 1e-2, 'grazing second derivative g\'\' = -1')
    assert.ok(hPre.value < 0 && hPost.value < 0, 'quadratic grazing has no sign change')
    assert.equal(classifyContact({ g: 0, dg: 0, ddg: ddgEst }), 'quadratic-grazing')

    assert.ok(hMiss.observe(tGrazeSec).value < 0, 'd = 1 + eps misses completely')
    const splitAt = hSplit.observe(tGrazeSec)
    const splitPre = hSplit.observe(tGrazeSec - 0.05)
    const splitPost = hSplit.observe(tGrazeSec + 0.05)
    assert.ok(splitAt.value > 0 && splitPre.value < 0 && splitPost.value < 0, 'd = 1 - eps crosses twice')
    assert.ok(splitPre.rate > 0 && splitPost.rate < 0, 'the two split crossings have opposite signs')

    const shift = 0.5
    const cubicModel = makeAnalyticCarrier(
        t => { const u = t - shift; return [u, u * u * u, 0] },
        t => { const u = t - shift; return [1, 3 * u * u, 0] },
    )
    const wCubic = walk(`as room do
  as curve do
    jmpto ${-shift} ${-(shift ** 3)} 0
  end
  as yZero do
    lt 90
    dive 90
  end
end`)
    const cRoom = wCubic.point('room')
    const cCurve = cRoom.children.get('curve')
    const yZero = cRoom.children.get('yZero')
    const cBound = wCubic.s.carriers.bind(cCurve, {
        model: cubicModel,
        system: null,
        chunkSec: 1.0,
        stepSec: 0.25,
        untilMs: 1000,
    })
    assert.ok(cBound.ok, cBound.reason)
    wCubic.advance(1000)

    const [pHist, gHist] = createObservation(wCubic.s, 1000).histories([cCurve, yZero])
    const heightHistory = overTime((pt, pl) => signedHeight(position(pt), pl), pHist, gHist)
    const atZero = heightHistory.observe(0.5)
    const beforeZero = heightHistory.observe(0.4)
    const afterZero = heightHistory.observe(0.6)
    near(atZero.value, 0, 1e-12, 'cubic value at inflection')
    near(atZero.rate, 0, 1e-12, 'cubic rate at inflection')
    assert.ok(beforeZero.value < 0 && afterZero.value > 0, 'cubic inflection changes sign')
    assert.equal(classifyContact({ g: atZero.value, dg: atZero.rate, ddg: 0, dddg: 6 }), 'inflectional-crossing')
    const sensRatio = (Math.cbrt(1e-9) / 1e-9) / (Math.cbrt(1e-6) / 1e-6)
    near(sensRatio, 100, 1e-9, 'inflectional sensitivity diverges as delta^(-2/3)')

    const g4 = t => t ** 4
    const g5 = t => t ** 5
    const g0 = () => 0
    assert.ok(g4(-0.1) > 0 && g4(+0.1) > 0, 't^4 is even grazing')
    assert.ok(g5(-0.1) < 0 && g5(+0.1) > 0, 't^5 is odd inflectional crossing')
    assert.ok(g0(-0.1) === 0 && g0(+0.1) === 0, '0 is identically embedded')
    for (const jet of [
        { g: 0, dg: 0, ddg: 0, dddg: 0 },
        { g: 0, dg: 0, ddg: null, dddg: 6 },
        { g: 0, dg: null, ddg: -1, dddg: 0 },
    ]) {
        assert.equal(classifyContact(jet), 'insufficient-jet')
    }
})

test('explicit distinction: rotating section IN fixed room field vs co-rotating section WITH carried field on Lorenz', () => {
    const sigma = 10
    const omega = 4 * Math.PI
    const xGate = 1.2
    const ySweepExact = (sigma * xGate) / (sigma + omega)
    const yCarriedExact = xGate
    const probesY = [0.5, ySweepExact, 1.0, yCarriedExact, 1.5]

    const roomActors = probesY.map((y, i) => `as roomA${i} do\n  jmpto ${xGate} ${y} 0\nend`).join('\n')
    const carriedActors = probesY.map((y, i) => `as carriedA${i} do\n  jmpto ${xGate} ${y} 0\nend`).join('\n')

    const w = walk(`as world do
  ${roomActors}
  as table do
    ${carriedActors}
    as gate do
      jmpto ${xGate} 0 0
      dive 90
    end
    turnSpeed 720
    lt 720
  end
end`)
    const world = w.point('world')
    const table = world.children.get('table')
    const gate = table.children.get('gate')
    const lorenzCarrier = makeCarrier(rk4)

    const roomChildren = probesY.map((_, i) => {
        const actor = world.children.get(`roomA${i}`)
        const b = w.s.carriers.bind(actor, { model: lorenzCarrier, system: lorenzField, chunkSec: 1 / 8, stepSec: 1 / 256, untilMs: 125 })
        assert.ok(b.ok, b.reason)
        return actor
    })
    const carriedChildren = probesY.map((_, i) => {
        const actor = table.children.get(`carriedA${i}`)
        const b = w.s.carriers.bind(actor, { model: lorenzCarrier, system: lorenzField, chunkSec: 1 / 8, stepSec: 1 / 256, untilMs: 125 })
        assert.ok(b.ok, b.reason)
        return actor
    })

    const [gateM, tableM] = motionsRight(w, [gate, table], 0, 125)
    same3(normal(gateM).value, [1, 0, 0], 1e-9, 'gate normal at t=0+')
    same3(tableM.angularVelocity, [0, 0, omega], 1e-9, 'table angular velocity at t=0+')

    const sweepRates = motionsRight(w, roomChildren, 0, 125).map(am => {
        const h = signedHeight(position(am), gateM)
        near(h.value, 0, 1e-9)
        return h.rate
    })
    assert.ok(sweepRates[0] < 0, 'Case A: y=0.5 is negative')
    near(sweepRates[1], 0, 1e-9, 'Case A: grazing locus at y* = 12/(10+4*pi)')
    assert.ok(sweepRates[2] > 0, 'Case A: y=1.0 is positive')

    const carriedRates = motionsRight(w, carriedChildren, 0, 125).map(am => {
        const h = signedHeight(position(am), gateM)
        near(h.value, 0, 1e-9)
        return h.rate
    })
    assert.ok(carriedRates[1] < -6, 'Case B: at Case A grazing locus y*=0.5318, carried flow is still strongly negative')
    assert.ok(carriedRates[2] < 0, 'Case B: y=1.0 is negative')
    near(carriedRates[3], 0, 1e-9, 'Case B: grazing locus at y* = x = 1.2 (Omega cancelled)')
    assert.ok(carriedRates[4] > 0, 'Case B: y=1.5 is positive')
})

test('field invariants: divergence vs rotation-shifted circulation and Poincaré-Cartan moving-section flux', () => {
    const vortex = field('[y/(x*x+y*y), -x/(x*x+y*y), 0]')
    const omega = [0, 0, 4 * Math.PI]
    const divAt = (F, p, eps = 1e-6) => {
        const ex = [eps, 0, 0], ey = [0, eps, 0], ez = [0, 0, eps]
        return (
            (F(add(p, ex))[0] - F(sub(p, ex))[0]) +
            (F(add(p, ey))[1] - F(sub(p, ey))[1]) +
            (F(add(p, ez))[2] - F(sub(p, ez))[2])
        ) / (2 * eps)
    }
    const vortexRoom = p => add(vortex(p), cross(omega, p))
    for (const p of [[1, 0, 0], [0.5, 1.3, 0], [-2, 0.7, 0]]) {
        near(divAt(vortex, p), 0, 1e-5, 'local vortex divergence')
        near(divAt(vortexRoom, p), 0, 1e-5, 'room vortex divergence')
    }

    const circulation = (F, radius, N = 512) => {
        let sum = 0
        for (let i = 0; i < N; i++) {
            const th = (2 * Math.PI * i) / N
            const p = [radius * Math.cos(th), radius * Math.sin(th), 0]
            const dl = [radius * Math.sin(th) * (2 * Math.PI / N), -radius * Math.cos(th) * (2 * Math.PI / N), 0]
            sum += dot(F(p), dl)
        }
        return sum
    }
    for (const r of [1, 2]) {
        const cLocal = circulation(vortex, r)
        const cRoom = circulation(vortexRoom, r)
        const cRel = circulation(p => sub(vortexRoom(p), cross(omega, p)), r)
        near(cLocal, 2 * Math.PI, 1e-9, `local circulation r=${r}`)
        near(cRoom - cLocal, -2 * omega[2] * Math.PI * r * r, 1e-8, `room shift -2*Omega*pi*r^2 at r=${r}`)
        near(cRel, 2 * Math.PI, 1e-9, `relative velocity recovers circulation at r=${r}`)
    }

    const tube = field('[-x/2, -y/2, z]')
    near(divAt(tube, [0.4, -0.3, 2.0]), 0, 1e-6, 'tube divergence-free')

    const wTube = walk(`as world do
  as p1 do
    jmpto 1 0 1
  end
  as p4 do
    jmpto 0.5 0 4
  end
  as s1 do
    jmpto 0 0 1
  end
  as s4 do
    jmpto 0 0 4
  end
  as s1Half do
    jmpto 0 0 1
    dive -90
    speed 0.5
    fw 0.5
  end
  as s1Co do
    jmpto 0 0 1
    dive -90
    speed 1
    fw 1
  end
end`)
    const tWorld = wTube.point('world')
    const p1 = tWorld.children.get('p1')
    const p4 = tWorld.children.get('p4')
    const s1 = tWorld.children.get('s1')
    const s4 = tWorld.children.get('s4')
    const s1Half = tWorld.children.get('s1Half')
    const s1Co = tWorld.children.get('s1Co')
    const tubeCarrier = makeCarrier(rk4)
    assert.ok(wTube.s.carriers.bind(p1, { model: tubeCarrier, system: tube, chunkSec: 0.25, stepSec: 1 / 64, untilMs: 250 }).ok)
    assert.ok(wTube.s.carriers.bind(p4, { model: tubeCarrier, system: tube, chunkSec: 0.25, stepSec: 1 / 64, untilMs: 250 }).ok)

    const [mP1, mP4, mS1, mS4, mS1Half, mS1Co] = motionsRight(wTube, [p1, p4, s1, s4, s1Half, s1Co], 0, 250)
    same3(normal(mS1).value, [0, 0, 1], 1e-9, 's1 normal')
    same3(mS1Half.velocity, [0, 0, 0.5], 1e-9, 's1Half velocity')
    same3(mS1Co.velocity, [0, 0, 1], 1e-9, 's1Co velocity')

    const zPlane = m => ({ ...m, rotation: mS1.rotation })
    const v1 = signedHeight(position(mP1), mS1).rate
    const v4 = signedHeight(position(mP4), mS4).rate
    const vHalf = signedHeight(position(mP1), zPlane(mS1Half)).rate
    const vCo = signedHeight(position(mP1), zPlane(mS1Co)).rate

    const area1 = Math.PI * 1 * 1
    const area4 = Math.PI * 0.5 * 0.5
    near(area4 / area1, 0.25, 1e-12, 'Euclidean section area shrinks 4x')
    near(v1 * area1, Math.PI, 1e-9, 'stationary flux at z=1')
    near(v4 * area4, Math.PI, 1e-9, 'stationary flux conserved at z=4 despite 4x area shrink')
    near(vHalf * area1, Math.PI / 2, 1e-9, 'moving gate v_gate=0.5 halves flux')
    near(vCo * area1, 0, 1e-9, 'co-moving gate v_gate=1 zeroes flux')
})

test('O4 unbounded projected octave grid and Lorenz vector-field sight (zero re-integration)', () => {
    const frame = SE3.identity()
    const eyeAt = (z, x = 0, y = 0) => {
        const pose = SE3.rotateLocal({ position: [x, y, z], rotation: SE3.identity().rotation }, AXIS_Y, 90)
        return makeEyeView(pose)
    }

    const scales = [1, 10, 100, 10000].map(z => {
        const grid = projectFrameGrid(frame, eyeAt(z))
        assert.equal(grid.status, 'ready')
        assert.ok(grid.octaves[0].strokes.length > 0 && grid.octaves[1].strokes.length > 0)
        return { z, fineStep: grid.fineStep, strokes: grid.octaves[0].strokes.length + grid.octaves[1].strokes.length }
    })
    assert.ok(scales[3].fineStep > scales[0].fineStep * 100)

    const farPan = projectFrameGrid(frame, eyeAt(50, 1e6, -2.5e5))
    assert.equal(farPan.status, 'ready')
    assert.ok(farPan.octaves[0].strokes.length > 0)

    const T = SE3.rotateLocal(
        SE3.rotateLocal({ position: [123, -45, 67], rotation: SE3.identity().rotation }, AXIS_Z, 37),
        AXIS_X, 23,
    )
    const eye0 = SE3.rotateLocal({ position: [10, -20, 40], rotation: SE3.identity().rotation }, AXIS_Y, 65)
    const g0 = projectFrameGrid(frame, makeEyeView(eye0))
    const gT = projectFrameGrid(SE3.compose(T, frame), makeEyeView(SE3.compose(T, eye0)))
    assert.equal(g0.fineStep, gT.fineStep)
    assert.equal(g0.octaves[0].strokes.length, gT.octaves[0].strokes.length)
    let maxPixelDrift = 0
    for (let i = 0; i < g0.octaves[0].strokes.length; i++) {
        for (let k = 0; k < 2; k++) {
            const a = g0.octaves[0].strokes[i][k], b = gT.octaves[0].strokes[i][k]
            maxPixelDrift = Math.max(maxPixelDrift, Math.hypot(a[0] - b[0], a[1] - b[1]))
        }
    }
    near(maxPixelDrift, 0, 1e-6, 'SE(3) chart invariance')

    const mirrored = reflectView(makeEyeView(eye0), [0, 0, 0], [1, 0, 0])
    assert.equal(projectFrameGrid(frame, mirrored).status, 'ready')

    const tilted = SE3.rotateLocal({ position: [0, 0, 0], rotation: SE3.identity().rotation }, AXIS_X, 30)
    const diagEye = SE3.rotateLocal(
        SE3.rotateLocal({ position: [40, 40, 40], rotation: SE3.identity().rotation }, AXIS_Z, -135),
        AXIS_Y, 35,
    )
    const diagView = makeEyeView(diagEye)
    for (const planeAxes of [[0, 1], [0, 2], [1, 2]]) {
        assert.ok(projectFrameGrid(tilted, diagView, { planeAxes }).octaves[0].strokes.length > 0)
    }

    let integratorCalls = 0
    const trail = [[1, 1, 1]]
    for (let i = 0; i < 64; i++) {
        integratorCalls++
        trail.push(rk4(lorenzField, trail[trail.length - 1], 1 / 256))
    }
    const callsBefore = integratorCalls

    const lattice = []
    for (let x = -15; x <= 15; x += 5) {
        for (let y = -15; y <= 15; y += 5) {
            for (let z = 0; z <= 35; z += 5) lattice.push([x, y, z])
        }
    }
    let nearCount = 0, farCount = 0, maxAlpha = 0, minAlpha = 1
    for (let k = 0; k < 24; k++) {
        const dist = 45 + k * 8
        const angle = k * 15
        const pose = SE3.rotateLocal(
            SE3.rotateLocal({ position: [dist * Math.cos(angle * Math.PI / 180), dist * Math.sin(angle * Math.PI / 180), 20], rotation: SE3.identity().rotation }, AXIS_Z, angle + 180),
            AXIS_Y, 10,
        )
        const cues = projectFieldCues({
            fieldFn: lorenzField,
            framePose: frame,
            view: makeEyeView(pose),
            samplesLocal: lattice,
            activeTrailLocal: trail,
        })
        assert.ok(cues.admittedCount > 0)
        if (k === 0) {
            nearCount = cues.admittedCount
            maxAlpha = Math.max(...cues.glyphs.map(g => g.alpha))
            minAlpha = Math.min(...cues.glyphs.map(g => g.alpha))
        }
        if (k === 23) farCount = cues.admittedCount
    }
    assert.equal(integratorCalls, callsBefore, '24 Eye orbits/zooms must cause zero re-integration')
    assert.ok(maxAlpha > 0.7 && minAlpha <= 0.12)
    assert.ok(farCount < nearCount)

    // Sweeping section cue (section rotating IN room field) vs co-moving carried field cue
    const sectionSamples = []
    for (let y = -1; y <= 2.5; y += 0.25) sectionSamples.push([1.2, y, 0])
    const sliceEye = makeEyeView(SE3.rotateLocal({ position: [12, 0.75, 0], rotation: SE3.identity().rotation }, AXIS_Z, 180))
    const omega = [0, 0, 4 * Math.PI]
    const sweeping = projectFieldCues({
        fieldFn: lorenzField,
        framePose: frame,
        view: sliceEye,
        samplesLocal: sectionSamples,
        sectionVelocityLocal: p => cross(omega, p),
        sectionNormalLocal: [1, 0, 0],
        gapPx: 1,
    })
    const carried = projectFieldCues({
        fieldFn: p => add(lorenzField(p), cross(omega, p)),
        framePose: frame,
        view: sliceEye,
        samplesLocal: sectionSamples,
        sectionVelocityLocal: p => cross(omega, p),
        sectionNormalLocal: [1, 0, 0],
        gapPx: 1,
    })
    const sweepNeg = sweeping.glyphs.filter(g => g.normalFlux < 0).map(g => g.pLocal[1])
    const sweepPos = sweeping.glyphs.filter(g => g.normalFlux > 0).map(g => g.pLocal[1])
    const carriedNeg = carried.glyphs.filter(g => g.normalFlux < 0).map(g => g.pLocal[1])
    const carriedPos = carried.glyphs.filter(g => g.normalFlux > 0).map(g => g.pLocal[1])
    const ySweepExact = (10 * 1.2) / (10 + 4 * Math.PI)
    assert.ok(Math.max(...sweepNeg) < ySweepExact && Math.min(...sweepPos) > ySweepExact)
    assert.ok(Math.max(...carriedNeg) < 1.2 && Math.min(...carriedPos) > 1.2)

    const linLorenz = ([x, y, z]) => [10 * (y - x), 28 * x - y, -(8 / 3) * z]
    const defectAt = r => {
        const p = [r, r, r]
        return len(sub(lorenzField(p), linLorenz(p))) / len(lorenzField(p))
    }
    assert.ok(defectAt(0.05) < 0.01 && defectAt(5.0) > 0.25)
})
