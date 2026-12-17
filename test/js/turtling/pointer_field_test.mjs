import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import {
    resolvePointerPose,
    extractRhythm,
    solveSpatialGhost,
    solveSlotGhost,
    solveRayOnOccurrencePose,
    supportsRayOccurrence,
} from '../../../assets/js/turtling/pointer_field.js'
import { evaluateCandidate } from '../../../assets/js/turtling/detached_eval.js'
import { Versor } from '../../../assets/js/turtling/mafs/versors.js'
import { SE3, AXIS_Y, AXIS_Z } from '../../../assets/js/turtling/se3.js'
import { headingOf } from '../../../assets/js/turtling/laws/relations.js'
import { screwPosition } from '../../../assets/js/turtling/flow.js'

const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps
const near3 = (a, b, eps = 1e-5) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) <= eps
const yaw = (degrees) => Versor.fromAxisAngle(AXIS_Z, degrees)

describe('resolvePointerPose', () => {
    test('off canvas is null', () => {
        const pose = { position: [1, 2, 3], rotation: SE3.identity().rotation }
        assert.equal(resolvePointerPose({ ray: null, eyeFacing: [0, 0, 1], anchorPose: pose, onCanvas: false }), null)
    })

    test('intersects the eye-facing plane and matches relative heading', () => {
        const anchor = { position: [10, 20, 30], rotation: yaw(0) }
        const hit = [20, 26, 25.5]
        const plane = { position: hit, normal: [0, 0.6, 0.8] }
        const origin = [hit[0] + plane.normal[0] * 100, hit[1] + plane.normal[1] * 100, hit[2] + plane.normal[2] * 100]
        const out = resolvePointerPose({
            ray: { origin, direction: [-plane.normal[0], -plane.normal[1], -plane.normal[2]] },
            eyeFacing: plane.normal,
            anchorPose: anchor,
            onCanvas: true,
        })
        assert.ok(out)
        assert.equal(out.present, true)
        assert.ok(near3(out.position, hit))
        const expected = Versor.fromAxisAngle(AXIS_Z, Math.atan2(6, 10) * 180 / Math.PI)
            .multiply(Versor.fromAxisAngle(AXIS_Y, -Math.atan2(-4.5, Math.hypot(10, 6)) * 180 / Math.PI))
        assert.ok(near(headingOf(out.rotation), headingOf(expected), 1e-4))
        assert.equal(out.engaged, null)
        assert.ok(Object.isFrozen(out) && Object.isFrozen(out.position))
    })

    test('engaged hand inherits its exact position, rotation, name, and frame', () => {
        const pose = { position: [4, 5, 6], rotation: yaw(30) }
        const out = resolvePointerPose({
            ray: null,
            eyeFacing: [0, 0, 1],
            anchorPose: SE3.identity(),
            engaged: { name: 'A', frame: 'hand', pose },
            onCanvas: true,
        })
        assert.ok(out)
        assert.deepEqual(out.position, [4, 5, 6])
        assert.equal(out.rotation, pose.rotation)
        assert.deepEqual(out.engaged, { name: 'A', frame: 'hand' })
        assert.ok(Object.isFrozen(out.engaged))
    })
})

describe('extractRhythm', () => {
    test('finds the most recent clean fw and rt/lt literals', () => {
        const doc = ['fw 40', 'rt 120', 'fw 60', 'lt 45', 'fw s'].join('\n')
        assert.deepEqual(extractRhythm(doc, 5), { step: 60, turn: 45, turnCmd: 'lt' })
        assert.deepEqual(extractRhythm('fw 20\n# rt 90\nrt 30\nfw s', 4), { step: 20, turn: 30, turnCmd: 'rt' })
        assert.deepEqual(extractRhythm('', 1), { step: null, turn: null, turnCmd: null })
    })
})

describe('solveSpatialGhost', () => {
    test('arc tangent suggests Paperlang text whose detached cue reproduces commands.js::arc geometry', () => {
        const pose = SE3.identity()
        const target = screwPosition(pose.position, pose.rotation, [0, 0, Math.PI / 2], [30, 0, 0], 1)
        const out = solveSpatialGhost({
            command: 'arc',
            anchorPose: pose,
            pointerPose: { present: true, position: target, rotation: pose.rotation, engaged: null },
        })
        assert.ok(out)
        assert.equal(out.text, '30 90')
        assert.equal(out.readout, '→ 30 90')
        assert.equal(out.source, 'arc 30 90')
        assert.equal(out.epochs, undefined)

        const evaluated = evaluateCandidate(out.source, { focus: { line: 1 } })
        assert.equal(evaluated.status, 'ready')
        assert.ok(evaluated.cue.segments.length > 1)
        assert.ok(near3(evaluated.cue.segments.at(-1).to, target, 2))
    })

    test('fw projects along a rotated nose', () => {
        const pose = { position: [0, 0, 0], rotation: yaw(90) }
        const out = solveSpatialGhost({
            command: 'fw',
            anchorPose: pose,
            pointerPose: { present: true, position: [0, 10, 0], rotation: pose.rotation, engaged: null },
        })
        assert.equal(out.text, '10')
        assert.equal(out.mode, 'pointer')
        assert.equal(out.source, 'fw 10')

        const evaluated = evaluateCandidate(out.source, { env: { pose }, focus: { line: 1 } })
        assert.equal(evaluated.status, 'ready')
        assert.ok(near3(evaluated.cue.segments.at(-1).to, [0, 10, 0]))
    })

    test('rt, lt, dive, roll, and faceto suggest signed Paperlang text whose detached cue captures exact kinematics', () => {
        const pose = SE3.identity()
        const rt = solveSpatialGhost({
            command: 'rt', anchorPose: pose,
            pointerPose: { present: true, position: [0, -10, 0], rotation: pose.rotation, engaged: null },
        })
        const lt = solveSpatialGhost({
            command: 'lt', anchorPose: pose,
            pointerPose: { present: true, position: [0, 10, 0], rotation: pose.rotation, engaged: null },
        })
        assert.equal(rt.text, '90')
        assert.equal(rt.readout, '→ 90°')
        assert.equal(rt.mode, 'pointer')
        assert.equal(lt.text, '90')
        assert.equal(lt.readout, '→ 90°')

        const rtTurn = evaluateCandidate(rt.source, { focus: { line: 1 } }).cue.turns[0]
        const ltTurn = evaluateCandidate(lt.source, { focus: { line: 1 } }).cue.turns[0]
        assert.ok(rtTurn && ltTurn)
        assert.ok(near(rtTurn.angleRad, -Math.PI / 2, 1e-6))
        assert.ok(near3(rtTurn.end, [0, -1, 0]))
        assert.ok(near3(rtTurn.forward, [0, -1, 0]))
        assert.ok(near(ltTurn.angleRad, Math.PI / 2, 1e-6))
        assert.ok(near3(ltTurn.end, [0, 1, 0]))
        assert.ok(near3(ltTurn.forward, [0, 1, 0]))

        const dive = solveSpatialGhost({
            command: 'dive', anchorPose: pose,
            pointerPose: { present: true, position: [0, 0, -10], rotation: pose.rotation, engaged: null },
        })
        assert.equal(dive.text, '90')
        const diveTurn = evaluateCandidate(dive.source, { focus: { line: 1 } }).cue.turns[0]
        assert.ok(near3(diveTurn.end, [0, 0, -1]))
        assert.equal(diveTurn.rollOnly, false)

        const roll = solveSpatialGhost({
            command: 'roll', anchorPose: pose,
            pointerPose: { present: true, position: [0, -10, 0], rotation: pose.rotation, engaged: null },
        })
        assert.equal(roll.text, '90')
        const rollTurn = evaluateCandidate(roll.source, { focus: { line: 1 } }).cue.turns[0]
        assert.equal(rollTurn.rollOnly, true)
        assert.ok(near3(rollTurn.up, [0, -1, 0]))

        const face = solveSpatialGhost({
            command: 'faceto', anchorPose: pose,
            pointerPose: { present: true, position: [0, 10, 0], rotation: pose.rotation, engaged: null },
        })
        const faceTurn = evaluateCandidate(face.source, { focus: { line: 1 } }).cue.turns[0]
        assert.ok(faceTurn)
        assert.ok(near3(faceTurn.end, [0, 1, 0]))
        assert.ok(near3(faceTurn.forward, [0, 1, 0]))
    })

    test('goto and faceto expose coordinates and goto keeps the turtle heading intact via detached cue', () => {
        const pose = SE3.identity()
        const out = solveSpatialGhost({
            command: 'goto', anchorPose: pose,
            pointerPose: { present: true, position: [12.3, 4.56, 0], rotation: pose.rotation, engaged: null },
        })
        assert.equal(out.text, '[12, 5]')
        assert.equal(out.readout, '→ [12, 5]')

        const evaluated = evaluateCandidate(out.source, { focus: { line: 1 } })
        assert.equal(evaluated.status, 'ready')
        assert.ok(near3(evaluated.cue.segments[0].to, [12, 5, 0]))
        assert.ok(near3(evaluated.cue.heads[0].forward, [1, 0, 0]), 'goto translates without rotating the turtle heading')
    })

    test('engaged being surfaces symbolic relations with live readouts', () => {
        const pose = SE3.identity()
        const pointerPose = { present: true, position: [0, 10, 0], rotation: pose.rotation, engaged: { name: 'A', frame: null } }
        const fw = solveSpatialGhost({ command: 'fw', anchorPose: pose, pointerPose })
        const rt = solveSpatialGhost({ command: 'rt', anchorPose: pose, pointerPose })
        const lt = solveSpatialGhost({ command: 'lt', anchorPose: pose, pointerPose })
        const goto = solveSpatialGhost({ command: 'goto', anchorPose: pose, pointerPose })
        const arc = solveSpatialGhost({ command: 'arc', anchorPose: pose, pointerPose })
        const yawCmd = solveSpatialGhost({ command: 'yaw', anchorPose: pose, pointerPose })
        assert.equal(fw.text, 'A.distance')
        assert.equal(fw.readout, '→ 10')
        assert.equal(fw.engagedName, 'A')
        assert.equal(rt.text, 'A.bearing')
        assert.equal(rt.readout, '→ 270°')
        assert.equal(lt.text, '360 - A.bearing')
        assert.equal(lt.readout, '→ 90°')
        assert.equal(goto.text, 'A.position')
        assert.equal(goto.readout, '→ [0, 10]')
        assert.equal(arc.readout, '→ A')
        assert.equal(arc.mode, 'engaged')
        assert.equal(yawCmd.text, '360 - A.bearing')
        assert.equal(yawCmd.readout, '→ 90°')
    })

    test('rhythm mode echoes recent step and turn when pointer is absent', () => {
        const rhythm = { step: 60, turn: 120, turnCmd: 'rt' }
        const fw = solveSpatialGhost({ command: 'fw', rhythm })
        const rt = solveSpatialGhost({ command: 'rt', rhythm })
        assert.equal(fw.text, '60')
        assert.equal(fw.mode, 'rhythm')
        assert.equal(rt.text, '120')
        assert.equal(rt.readout, '→ 120°')
        assert.equal(rt.mode, 'rhythm')
        assert.equal(solveSpatialGhost({ command: 'fw' }).mode, 'default')
    })

    test('rhythm faceto picks the nearest being', () => {
        const out = solveSpatialGhost({
            command: 'faceto',
            rhythm: { step: 20, turn: 90, turnCmd: 'rt' },
            beings: [
                { name: 'far', position: [100, 0, 0] },
                { name: 'near', position: [10, 0, 0] },
            ],
        })
        assert.equal(out.text, 'near.position')
        assert.equal(out.readout, '→ [10, 0]')
        assert.equal(out.engagedName, 'near')
    })

    test('unsupported commands and nonzero argIndex return null', () => {
        assert.equal(solveSpatialGhost({ command: 'wait' }), null)
        assert.equal(solveSpatialGhost({ command: 'fw', argIndex: 1 }), null)
    })

    test('canonical Deck default seeds for spatial commands', () => {
        assert.equal(solveSpatialGhost({ command: 'fw' }).text, '50')
        assert.equal(solveSpatialGhost({ command: 'rt' }).text, '30')
        assert.equal(solveSpatialGhost({ command: 'lt' }).text, '30')
        assert.equal(solveSpatialGhost({ command: 'dive' }).text, '45')
        assert.equal(solveSpatialGhost({ command: 'roll' }).text, '45')
        assert.equal(solveSpatialGhost({ command: 'arc' }).text, '50 90')
        assert.equal(solveSpatialGhost({ command: 'goto' }).text, '[0, 0]')
    })

    test('solveSlotGhost resolves non-spatial and secondary open slots from Deck seeds and pointer', () => {
        assert.equal(solveSlotGhost({ form: 'loop', argIndex: 0 }).text, '5')
        assert.equal(solveSlotGhost({ form: 'wait', argIndex: 0 }).text, '1')
        assert.equal(solveSlotGhost({ form: 'label', argIndex: 0 }).text, "'Hello'")
        assert.equal(solveSlotGhost({ form: 'label', argIndex: 1, filled: ["'Hello'"] }).text, '10')
        assert.equal(solveSlotGhost({ form: 'color', argIndex: 0 }).text, "'red'")
        const gotoY = solveSlotGhost({
            form: 'goto',
            argIndex: 1,
            filled: ['10'],
            pointerPose: { present: true, position: [10, 42, 0], rotation: SE3.identity().rotation, engaged: null },
        })
        assert.equal(gotoY.text, '42')
        assert.equal(gotoY.mode, 'pointer')
    })

    test('enclosing def param precedence sits strictly between pointer and rhythm', () => {
        const rhythm = { step: 80, turn: 120, turnCmd: 'rt' }
        const params = ['size', 'angle', 'n']

        const fwParam = solveSlotGhost({ form: 'fw', argIndex: 0, rhythm, params })
        assert.equal(fwParam.text, 'size')
        assert.equal(fwParam.mode, 'param')
        assert.equal(fwParam.optional, false)

        const rtParam = solveSlotGhost({ form: 'rt', argIndex: 0, rhythm, params })
        assert.equal(rtParam.text, 'angle')
        assert.equal(rtParam.mode, 'param')

        const diveParam = solveSlotGhost({ form: 'dive', argIndex: 0, params })
        assert.equal(diveParam.text, 'angle')
        assert.equal(diveParam.mode, 'param')

        const loopParam = solveSlotGhost({ form: 'loop', argIndex: 0, params })
        assert.equal(loopParam.text, 'n')
        assert.equal(loopParam.mode, 'param')

        const fwPointer = solveSlotGhost({
            form: 'fw',
            argIndex: 0,
            rhythm,
            params,
            pointerPose: { present: true, position: [15, 0, 0], rotation: SE3.identity().rotation, engaged: null },
        })
        assert.equal(fwPointer.text, '15')
        assert.equal(fwPointer.mode, 'pointer')

        const fwEngaged = solveSlotGhost({
            form: 'fw',
            argIndex: 0,
            rhythm,
            params,
            pointerPose: { present: true, position: [25, 0, 0], rotation: SE3.identity().rotation, engaged: { name: 'A' } },
        })
        assert.equal(fwEngaged.text, 'A.distance')
        assert.equal(fwEngaged.mode, 'engaged')
    })

    test('optional invitations cover variadic def params, as target, when event binding, and let continuations', () => {
        const defVariadic = { name: 'param', kind: 'word', optional: true, variadic: ['size', 'angle', 'n', 'step'] }
        const firstParam = solveSlotGhost({
            form: 'def',
            argIndex: 1,
            filled: ['petal'],
            optional: true,
            needsLeadingSpace: true,
            slot: defVariadic,
        })
        assert.equal(firstParam.text, ' size')
        assert.equal(firstParam.mode, 'optional')
        assert.equal(firstParam.optional, true)
        assert.equal(firstParam.fillsAll, false)

        const secondParam = solveSlotGhost({
            form: 'def',
            argIndex: 2,
            filled: ['petal', 'size'],
            optional: true,
            needsLeadingSpace: true,
            slot: defVariadic,
        })
        assert.equal(secondParam.text, ' angle')
        assert.equal(secondParam.optional, true)

        const exhausted = solveSlotGhost({
            form: 'def',
            argIndex: 5,
            filled: ['petal', 'size', 'angle', 'n', 'step'],
            optional: true,
            needsLeadingSpace: true,
            slot: defVariadic,
        })
        assert.equal(exhausted, null)

        assert.equal(solveSlotGhost({ form: 'as', argIndex: 1, filled: ['sky'], optional: true, needsLeadingSpace: true }), null)
        const asDocBeing = solveSlotGhost({
            form: 'as',
            argIndex: 1,
            filled: ['sky'],
            docBeings: ['A'],
            optional: true,
            needsLeadingSpace: true,
        })
        assert.equal(asDocBeing.text, ' A')
        assert.equal(asDocBeing.optional, true)

        assert.equal(solveSlotGhost({
            form: 'let',
            argIndex: 1,
            filled: ['A'],
            optional: true,
            needsLeadingSpace: false,
        }), null)
        const letScalarSpaced = solveSlotGhost({
            form: 'let',
            argIndex: 1,
            filled: ['size'],
            optional: true,
            needsLeadingSpace: false,
        })
        assert.equal(letScalarSpaced.text, '= 50')

        assert.equal(solveSlotGhost({ form: 'rt', argIndex: 0, params: ['size'] }).text, '30')
        assert.equal(solveSlotGhost({ form: 'rt', argIndex: 0, params: ['size'] }).mode, 'default')
        assert.equal(solveSlotGhost({ form: 'fw', argIndex: 0, params: ['x'] }).text, '50')
        assert.equal(solveSlotGhost({ form: 'fw', argIndex: 0, params: ['x'] }).mode, 'default')

        const whenEvent = solveSlotGhost({
            form: 'when',
            argIndex: 1,
            filled: ["'hi'"],
            optional: true,
            needsLeadingSpace: true,
            slot: { name: 'data', seed: 'msg', optional: true, whenEvent: true },
        })
        assert.equal(whenEvent.text, ' msg')
        assert.equal(whenEvent.optional, true)

        assert.equal(solveSlotGhost({
            form: 'when',
            argIndex: 1,
            filled: ['2 > 1'],
            optional: true,
            needsLeadingSpace: true,
            slot: { name: 'data', seed: 'msg', optional: true, whenEvent: true },
        }), null)

        assert.equal(solveSlotGhost({ form: 'let', argIndex: 0 }), null)
        const letBeing = solveSlotGhost({ form: 'let', argIndex: 1, filled: ['A'], optional: true })
        assert.equal(letBeing.text, '.distance = 50')
        assert.equal(letBeing.optional, true)
        const letScalar = solveSlotGhost({ form: 'let', argIndex: 1, filled: ['size'], optional: true })
        assert.equal(letScalar.text, ' = 50')
        assert.equal(letScalar.optional, true)
    })

    test('performance budget: 1000 solves under 50ms CPU', () => {
        const pose = { position: [0, 0, 0], rotation: yaw(30) }
        const pointerPose = { present: true, position: [12.3, 4.56, 0], rotation: pose.rotation, engaged: null }
        for (let i = 0; i < 5000; i++) {
            solveSpatialGhost({ command: 'fw', anchorPose: pose, pointerPose })
            solveSpatialGhost({ command: 'arc', anchorPose: pose, pointerPose })
        }
        let elapsed = Infinity
        for (let round = 0; round < 5; round++) {
            const t0 = process.cpuUsage()
            for (let i = 0; i < 1000; i++) {
                solveSpatialGhost({ command: i % 2 ? 'arc' : 'fw', anchorPose: pose, pointerPose })
            }
            const used = process.cpuUsage(t0)
            elapsed = Math.min(elapsed, (used.user + used.system) / 1000)
        }
        assert.ok(elapsed < 50, `1000 solves used ${elapsed.toFixed(2)}ms CPU`)
    })
})

describe('solveRayOnOccurrencePose', () => {
    const downRay = (x, y, z = 200) => ({ origin: [x, y, z], direction: [0, 0, -1] })

    test('solves exact continuous angles (72 and 51.4) on held entry SE3 without 5-degree quantization', () => {
        assert.equal(supportsRayOccurrence('rt'), true)
        assert.equal(supportsRayOccurrence('fw'), true)
        assert.equal(supportsRayOccurrence('color'), false)

        const entryPose = { position: [100, 0, 0], rotation: SE3.identity().rotation }
        const rad72 = (-72 * Math.PI) / 180
        const hit72 = [100 + 80 * Math.cos(rad72), 80 * Math.sin(rad72), 0]
        const out72 = solveRayOnOccurrencePose({ command: 'rt', ray: downRay(hit72[0], hit72[1]), pose: entryPose })
        assert.ok(out72)
        assert.equal(out72.text, '72')
        assert.equal(out72.readout, '→ 72°')
        assert.equal(out72.source, 'rt 72')

        const radHept = (-(360 / 7) * Math.PI) / 180
        const hitHept = [100 + 80 * Math.cos(radHept), 80 * Math.sin(radHept), 0]
        const outHept = solveRayOnOccurrencePose({ command: 'rt', ray: downRay(hitHept[0], hitHept[1]), pose: entryPose })
        assert.ok(outHept)
        assert.equal(outHept.text, '51.4')

        const outLt = solveRayOnOccurrencePose({ command: 'lt', ray: downRay(hit72[0], hit72[1]), pose: entryPose })
        assert.equal(outLt.text, '-72')
    })

    test('intersects the held turtle local turn plane when pitched in 3D and solves fw along forward axis', () => {
        const pitched = {
            position: [10, 20, 30],
            rotation: Versor.fromAxisAngle(AXIS_Y, -90),
        }
        const ray = { origin: [100, 20 + 50, 30 + 50], direction: [-1, 0, 0] }
        const out = solveRayOnOccurrencePose({ command: 'lt', ray, pose: pitched })
        assert.ok(out)
        assert.equal(out.text, '45')

        const fwOut = solveRayOnOccurrencePose({ command: 'fw', ray, pose: pitched })
        assert.ok(fwOut)
        assert.equal(fwOut.text, '50')
    })

    test('rejects parallel rays, behind-camera hits, pivot deadzone, and invalid poses with null', () => {
        const pose = { position: [100, 0, 0], rotation: SE3.identity().rotation }
        assert.equal(solveRayOnOccurrencePose({ command: 'rt', ray: { origin: [0, 0, 10], direction: [1, 0, 0] }, pose }), null)
        assert.equal(solveRayOnOccurrencePose({ command: 'rt', ray: { origin: [100, -50, 50], direction: [0, 0, 1] }, pose }), null)
        assert.equal(solveRayOnOccurrencePose({ command: 'rt', ray: downRay(100, 0), pose }), null)
        assert.equal(solveRayOnOccurrencePose({ command: 'rt', ray: downRay(100, -50), pose: null }), null)
        assert.equal(solveRayOnOccurrencePose({ command: 'color', ray: downRay(100, -50), pose }), null)
    })
})

