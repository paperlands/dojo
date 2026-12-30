import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildWorld, drive, fork } from '../laws/harness.mjs'
import { selectWalkRegion } from './walk_region.mjs'
import { diffWalkCoverage, readTerminalPose, diffTerminalPose } from '../../../assets/js/turtling/walk_diff.js'

const seat = 'study', path = [seat]
const near = (a, b, eps = 1e-4) => Math.abs(a - b) <= eps
const near3 = (a, b, eps = 1e-4) => near(a[0], b[0], eps) && near(a[1], b[1], eps) && near(a[2], b[2], eps)

function runWalk(text, rev = 1) {
    const s = buildWorld({ trace: true, clock: () => 0, breathEvery: 0 })
    const source = { docId: 'diff-study', sourceRev: rev }
    const f = s.hotSwapChild(seat, { ...fork(seat, text), source }, { deferStart: true })
    drive(s)
    const owner = { frameId: f.id, runIncarnation: f.runIncarnation, source }
    const root = s.readAcceptedTrace(path)
    const region = selectWalkRegion(root, owner, { line: 1, endLine: Number.MAX_SAFE_INTEGER })
    const pose = readTerminalPose(s, path, owner)
    return { s, f, owner, root, segments: region.segments, pose }
}

test('fw 10 -> fw 15 reveals only the +5 extension; fw 15 -> fw 10 reveals only the -5 retraction', () => {
    const a = runWalk('fw 10', 1)
    const b = runWalk('fw 15', 2)

    const grew = diffWalkCoverage(a.segments, b.segments)
    assert.equal(grew.status, 'ready')
    assert.equal(grew.changed, true)
    assert.equal(grew.added.length, 1)
    assert.equal(grew.removed.length, 0)
    assert.ok(near3(grew.added[0].from, [10, 0, 0]))
    assert.ok(near3(grew.added[0].to, [15, 0, 0]))
    assert.ok(Object.isFrozen(grew) && Object.isFrozen(grew.added) && Object.isFrozen(grew.added[0]))

    const shrank = diffWalkCoverage(b.segments, a.segments)
    assert.equal(shrank.changed, true)
    assert.equal(shrank.added.length, 0)
    assert.equal(shrank.removed.length, 1)
    assert.ok(near3(shrank.removed[0].from, [10, 0, 0]))
    assert.ok(near3(shrank.removed[0].to, [15, 0, 0]))
})

test('arbitrary 3D angled extension isolates only the newly grown tail along that heading', () => {
    const a = runWalk('rt 45\npitch 30\nfw 10', 1)
    const b = runWalk('rt 45\npitch 30\nfw 15', 2)
    const diff = diffWalkCoverage(a.segments, b.segments)
    assert.equal(diff.status, 'ready')
    assert.equal(diff.changed, true)
    assert.equal(diff.added.length, 1)
    assert.equal(diff.removed.length, 0)
    const seg = diff.added[0]
    const len = Math.hypot(seg.to[0] - seg.from[0], seg.to[1] - seg.from[1], seg.to[2] - seg.from[2])
    assert.ok(near(len, 5, 1e-3), `expected +5 tail, got ${len}`)
    assert.ok(near3(seg.from, a.pose.position, 1e-3))
    assert.ok(near3(seg.to, b.pose.position, 1e-3))
})

test('subdividing or retracing the exact same coverage reports unchanged', () => {
    const whole = runWalk('fw 10', 1)
    const split = runWalk('fw 4\nfw 6', 2)
    const retrace = runWalk('fw 10\nrt 180\nfw 5', 3)
    assert.equal(diffWalkCoverage(whole.segments, split.segments).changed, false)
    assert.equal(diffWalkCoverage(whole.segments, retrace.segments).changed, false)
})

test('turning a heading rotates the stroke into removed + added and marks terminal pose turned', () => {
    const a = runWalk('rt 90\nfw 10', 1)
    const b = runWalk('rt 60\nfw 10', 2)
    const cov = diffWalkCoverage(a.segments, b.segments)
    assert.equal(cov.changed, true)
    assert.equal(cov.added.length, 1)
    assert.equal(cov.removed.length, 1)

    const pose = diffTerminalPose(a.pose, b.pose)
    assert.equal(pose.status, 'ready')
    assert.equal(pose.changed, true)
    assert.equal(pose.turned, true)
    assert.equal(pose.rollOnly, false)
    assert.ok(near(pose.angleRad, Math.PI / 6, 1e-3))
})

test('pure 3D roll preserves walk and forward ray yet flashes terminal pose as rollOnly', () => {
    const a = runWalk('fw 5', 1)
    const b = runWalk('fw 5\nroll 90', 2)
    assert.equal(diffWalkCoverage(a.segments, b.segments).changed, false)
    const pose = diffTerminalPose(a.pose, b.pose)
    assert.equal(pose.status, 'ready')
    assert.equal(pose.changed, true)
    assert.equal(pose.moved, false)
    assert.equal(pose.turned, true)
    assert.equal(pose.rollOnly, true)
    assert.ok(near(pose.angleRad, Math.PI / 2, 1e-3))
    assert.ok(near3(pose.before.forward, [1, 0, 0]))
    assert.ok(near3(pose.after.forward, [1, 0, 0]))
    assert.ok(near3(pose.before.up, [0, 0, 1]))
    assert.ok(near3(pose.after.up, [0, -1, 0]))
})

test('negated quaternion q and -q are identical; jmp moves terminal pose without ink change', () => {
    const a = runWalk('jmp 5', 1)
    const b = runWalk('jmp 12', 2)
    assert.equal(diffWalkCoverage(a.segments, b.segments).changed, false)
    const moved = diffTerminalPose(a.pose, b.pose)
    assert.equal(moved.changed, true)
    assert.equal(moved.moved, true)
    assert.equal(moved.turned, false)
    assert.ok(near(moved.displacement, 7, 1e-3))

    const negated = {
        position: a.pose.position,
        rotation: {
            x: -a.pose.rotation.x,
            y: -a.pose.rotation.y,
            z: -a.pose.rotation.z,
            w: -a.pose.rotation.w,
        },
    }
    const same = diffTerminalPose(a.pose, negated)
    assert.equal(same.status, 'ready')
    assert.equal(same.changed, false)
    assert.equal(same.turned, false)
})

test('a line key is not evidence of shared coverage across the whole extent', () => {
    const zero = [0, 0, 0], long = [1e6, 0, 0], theta = 0.00004
    for (const length of [1, 1e6]) {
        const tilted = [length * Math.cos(theta), length * Math.sin(theta), 0]
        for (const reverse of [true, false]) {
            const ray = end => reverse ? { from: end, to: zero } : { from: zero, to: end }
            for (const [from, to] of [[long, tilted], [tilted, long]]) {
                const diff = diffWalkCoverage([ray(from)], [ray(to)])
                assert.equal(diff.changed, true)
                assert.equal(diff.added.length, 1)
                assert.equal(diff.removed.length, 1)
                assert.ok(near3(diff.added[0].to, to))
                assert.ok(near3(diff.removed[0].to, from))
            }
        }
    }
})

test('overflow in a difference, line coordinate or grid cannot stall the coverage sweep', () => {
    for (const segment of [
        { from: [-1e308, 0, 0], to: [1e308, 0, 0] },
        { from: [0, 0, 0], to: [1.5e308, 1.5e308, 0] },
        { from: [0, 1e307, 0], to: [1, 1e307, 0] },
    ]) assert.deepEqual(diffWalkCoverage([], [segment]), { status: 'unavailable', reason: 'invalid-segment' })
})

test('invalid inputs, caps, and unsealed/wrong-owner frames fail closed', () => {
    assert.equal(diffWalkCoverage(null, []).reason, 'invalid-input')
    assert.equal(diffWalkCoverage([{ from: [NaN, 0, 0], to: [1, 0, 0] }], []).reason, 'invalid-segment')
    assert.equal(diffWalkCoverage(
        [{ from: [0, 0, 0], to: [1, 0, 0] }],
        [{ from: [0, 0, 0], to: [2, 0, 0] }],
        { maxSegments: 1 },
    ).reason, 'segment-limit')
    assert.equal(diffTerminalPose(null, { position: [0, 0, 0], rotation: { x: 0, y: 0, z: 0, w: 1 } }).reason, 'invalid-pose')

    const s = buildWorld({ trace: true, clock: () => 0, breathEvery: 0 })
    const f = s.hotSwapChild(seat, { ...fork(seat, 'fw 1\nwait 1\nfw 2'), source: { docId: 'd', sourceRev: 1 } }, { deferStart: true })
    s.tick(0)
    assert.equal(readTerminalPose(s, path, { frameId: f.id, runIncarnation: f.runIncarnation }), null)
    drive(s)
    assert.equal(readTerminalPose(s, path, { frameId: f.id, runIncarnation: f.runIncarnation + 1 }), null)
    assert.ok(readTerminalPose(s, path, { frameId: f.id, runIncarnation: f.runIncarnation }))
})

test('a terminal pose excludes an owned installation that faulted', () => {
    for (const [body, expected] of [['fw 2', true], ['nonesuch', false]]) {
        const { s, f, pose } = runWalk(`let A
def install receiver do
  as receiver do
    ${body}
  end
end
install A`)
        const [installation] = s.installationsOf(f)
        assert.equal(s.done, true)
        assert.equal(f.error, null)
        assert.equal(installation.frame.done, true)
        assert.equal(installation.frame.error === null, expected)
        assert.equal(pose !== null, expected)
    }
})

test('splitting a short added walk cannot flip the report', () => {
    const whole = [{ from: [0, 0, 0], to: [0.00016, 0, 0] }]
    const split = [
        { from: [0, 0, 0], to: [0.00008, 0, 0] },
        { from: [0.00008, 0, 0], to: [0.00016, 0, 0] },
    ]
    const one = diffWalkCoverage([], whole)
    const two = diffWalkCoverage([], split)
    assert.equal(one.changed, true)
    assert.equal(two.changed, true, 'the same coverage in two pieces is the same coverage')
    assert.equal(two.added.length, 1, 'the halves coalesce into one revealed span')
    const span = two.added[0]
    assert.ok(Math.abs(Math.hypot(span.to[0] - span.from[0], span.to[1] - span.from[1], span.to[2] - span.from[2]) - 0.00016) < 1e-9)
})
