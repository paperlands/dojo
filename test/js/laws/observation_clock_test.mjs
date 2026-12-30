import test from 'node:test'
import assert from 'node:assert/strict'
import { distance, near, walk } from './walk.mjs'
import { flowEpoch } from '../../../assets/js/turtling/epoch.js'
import { basisAt } from '../../../assets/js/turtling/frame_tree.js'
import { placementIntervals } from '../../../assets/js/turtling/placement_passage.js'
import { SE3 } from '../../../assets/js/turtling/se3.js'
import { buildGhostGeometry } from '../../../assets/js/turtling/ghost_cue.js'
import { captureHandHoldGhosts, capturePreviousWalkSpecs, collectFlowContinuations, endHandHoldGhosts, findStandingOrigin, freezeMoonlightForReplay } from '../../../assets/js/turtling/hand_ghost.js'

function ride(program, deferred) {
    const { s, point, advance } = walk(`as carrier do
  as rider do
    speed 10
    fw 20
  end
  ${program}
end
as clock do
  wait 1.5
  jmp 5
end`)
    const carrier = point('carrier'), rider = carrier.children.get('rider')
    if (deferred) {
        const release = s.defer(carrier)
        s.tick(1500)
        assert.equal(s.time.current, 1500)
        release()
    }
    advance(2000)
    return t => basisAt(rider, t).position
}

for (const [program, expected] of [
    ['wait 0.5\njmp 10\nwait 0.5\njmp 10', [0, 10, 10, 20, 20, 20]],
    ['speed 10\nfw 10', [2.5, 5, 7.5, 10, 10, 10]],
]) test(`a late carrier leaves the same history: ${program.replaceAll('\n', '; ')}`, () => {
    const uninterrupted = ride(program, false), deferred = ride(program, true)
    for (const [i, t] of [250, 500, 750, 1000, 1200, 1600].entries()) {
        near(uninterrupted(t), [expected[i], 0, 0], `uninterrupted at ${t}`)
        near(deferred(t), uninterrupted(t), `deferred at ${t}`)
    }
})

function lateMidpoint(other) {
    const w = walk(`as B do
  wait 0.5
  jmp 10
end
${other}
let M = B + (C - B) * 0.5
as M do
  as tip do
    jmp 3
  end
end
as clock do
  wait 1.5
  jmp 1
end`)
    const release = w.s.defer(w.point('B'))
    w.advance(1500)
    release()
    w.advance(1500)
    return w.point('M').children.get('tip')
}

test('a queued midpoint inherits the time of its source, not the next tick', () => {
    const tip = lateMidpoint('let C')
    near(basisAt(tip, 250).position, [0, 0, 0])
    near(basisAt(tip, 500).position, [5, 0, 0])
})

test('a midpoint revised out of order exposes a gap, not an invented earlier walk', () => {
    const tip = lateMidpoint('as C do\n wait 1\n jmp 10\nend')
    const [gap] = placementIntervals(tip, 0, 1500)
    assert.equal(gap?.missing, true)
    assert.deepEqual([gap.t0, gap.t1], [0, 1000])
    assert.equal(basisAt(tip, 750), null)
    near(basisAt(tip, 1250).position, [10, 0, 0])
})
test('catching up cannot backdate through an intervening edit of the same carrier', () => {
    const w = walk(`as arm do
  as rider do
    jmp 3
  end
  wait 0.5
  jmpto 10 0
end
as clock do
  wait 1.5
  jmp 5
end`)
    const arm = w.point('arm'), rider = arm.children.get('rider')
    const release = w.s.defer(arm)
    w.s.tick(1500)
    arm.transform.swap(pose => ({ ...pose, position: [70, 0, 0] }))
    release()
    w.advance(2000)
    assert.equal(basisAt(rider, 1000), null)
    near(basisAt(rider, 1500).position, [10, 0, 0])
})
test('a held carrier rests at the split, not at the later service time', () => {
    const w = walk('as arm do\nas rider do\njmp 3\nend\nspeed 10\nfw 10\nend')
    const rider = w.point('arm').children.get('rider')
    w.advance(700)
    const release = w.cut('arm', 500)
    near(basisAt(rider, 400).position, [4, 0, 0])
    for (const t of [500, 600, 700]) near(basisAt(rider, t).position, [5, 0, 0])
    release()
})

function missingBefore(tip, t) {
    const [gap] = placementIntervals(tip, 0, 800)
    assert.equal(gap?.missing, true)
    assert.deepEqual([gap.t0, gap.t1], [0, t])
    assert.equal(basisAt(tip, t - 1), null)
    assert.ok(basisAt(tip, t))
}

test('a stated origin cannot be projected back before a quiet hand edit', () => {
    const w = walk('jmp 10\nlet A\nas A do\n as tip do\n jmp 5\n end\nend')
    const a = w.point('A'), tip = a.children.get('tip')
    w.advance(500)
    const pose = { ...SE3.identity(), position: [0, 10, 0] }
    assert.equal(w.s.requestMotion(a, pose, w.s.motionRevision, 'world').kind, 'accept')
    missingBefore(tip, 500)
    near(basisAt(tip, 500).position, [0, 10, 0])
})

test('the current aim is not evidence of where the owl looked before binding', () => {
    const w = walk(`as star do
  jmpto 10 0
  wait 0.2
  jmpto 10 10
  wait 0.4
  jmpto 0 10
end
let owl
as owl do
  as tip do
    jmp 5
  end
end
wait 0.4
let owl.facing = star`)
    w.advance(800)
    missingBefore(w.point('owl').children.get('tip'), 400)
})
test('a stationary owl remembers where its mark stood before a jump', () => {
    const w = walk(`as star do
  jmpto 10 0
  wait 0.5
  jmpto 0 10
end
let owl
let owl.facing = star
as owl do
  as tip do
    jmp 5
  end
end`)
    const tip = w.point('owl').children.get('tip')
    const at = t => SE3.apply(basisAt(tip, t), [5, 0, 0])
    w.advance(1000)
    near(at(250), [5, 0, 0])
    near(at(500), [0, 5, 0])
})

function dancer(ratio, sheet = '', trace = true) {
    const w = walk(`as dancer do
  as wrist${sheet} do
    jmp 60
    as ribbon do
      jmp 30
      let tip
    end
  end
  ${ratio ? `let wrist.turn = ${ratio}*my.turn` : ''}
  ${trace ? 'trace tip world' : ''}
  wait 1/2
  turnSpeed 180
  lt 720
end`, { trace: true })
    w.advance(500)
    const body = w.point('dancer')
    const tip = body.children.get('wrist').children.get('ribbon').children.get('tip')
    return { ...w, body, tip, at: t => w.s.poseAt(tip, t).position }
}

function agrees(epoch, samples) {
    assert.ok(epoch, 'the observation has a clock')
    for (const [t, p] of samples) {
        const error = distance(p, epoch.sample(t / 1000).position)
        assert.ok(error <= 0.051, `${t}ms: ${error} away`)
    }
}

for (const ratio of [0, -2, -3]) test(`the held point and its replay follow both joints (${ratio})`, () => {
    const { s, at, tip, advance } = dancer(ratio)
    const samples = Array.from({ length: 401 }, (_, i) => [500 + i * 10, at(500 + i * 10)])
    const held = captureHandHoldGhosts(s, tip, 500)
    const focus = held.promoteSpecs.find(g => g.subjectFrameId === tip.id)
    assert.equal(focus?.anchor, 'from-here')
    near(findStandingOrigin(s, tip.id), at(500))
    agrees(focus.epoch, samples)
    const geometry = buildGhostGeometry({ ghosts: s.ghosts, held: true, nowMs: 500, heldFrameId: tip.id })
    assert.ok(geometry.segments.length > 4)
    endHandHoldGhosts(s, held, { cancelled: true })
    advance(4500)
    const replay = capturePreviousWalkSpecs(s).find(g => g.meta.frameId === tip.id)
    assert.equal(replay.origin, focus.origin)
    agrees(replay?.epoch, samples)
    agrees(focus.epoch, samples)
    assert.equal(s.ghosts.size, 0)
})

test('a steering rider on the sphere need not move the tip at all', () => {
    const { s, advance, point } = walk(`let R = 180/pi
jmpto 0 0 R
let rider
home
let distance(rider,origin) = R
as rider do
  as wrist do
    as spear do
      fw 35
      let tip
    end
  end
  let wrist.turn = -my.turn
  speed 90
  turnSpeed 90
  fw 90
  rt 90
end`)
    advance(1500)
    const tip = point('rider').children.get('wrist').children.get('spear').children.get('tip')
    const start = s.poseAt(tip, 1500).position
    const held = captureHandHoldGhosts(s, tip, 1500)
    const { epoch } = held.promoteSpecs.find(g => g.subjectFrameId === tip.id)
    assert.deepEqual([epoch.t0, epoch.t1], [1.5, 2])
    for (const t of [1500, 1700, 1800, 2000]) {
        near(s.poseAt(tip, t).position, start)
        near(epoch.sample(t / 1000).position, start)
    }
    advance(2000)
    const past = capturePreviousWalkSpecs(s).find(g => g.meta.frameId === tip.id)
    near(past.epoch.sample(1.75).position, start)
})

test('an unresolved sweep offers neither an invented timed hold nor a replay track', () => {
    const { s, advance, point } = walk(`as wheel do
  as spoke do
    jmp 100
    let tip
  end
  turnSpeed 46080
  lt 46080
end`)
    const tip = point('wheel').children.get('spoke').children.get('tip')
    const held = captureHandHoldGhosts(s, tip, 0)
    assert.equal(held.promoteSpecs.length, 0)
    assert.ok(s.ghosts.ungrouped().every(g => !g.timed))
    advance(1000)
    assert.ok(!capturePreviousWalkSpecs(s).some(g => g.meta.frameId === tip.id && g.epoch.timed))
})

test('an unmeasurable revolution between two known arcs is not a wait', () => {
    const { s, advance, point } = walk(`as wheel do
  as spoke do
    jmp 100
    let tip
  end
  turnSpeed 90
  lt 90
  turnSpeed 46080
  lt 46080
  turnSpeed 90
  lt 90
end`)
    advance(3000)
    const tip = point('wheel').children.get('spoke').children.get('tip')
    const past = capturePreviousWalkSpecs(s).find(g => g.meta.frameId === tip.id)
    assert.deepEqual(past.epoch.runs.map(r => [r.t0, r.t1]), [[0, 1], [2, 3]])
    assert.equal(past.epoch.sample(1.5), null)
    const id = s.ghosts.add(past)
    assert.deepEqual(s.ghosts.sample(1500, id), [])
    assert.deepEqual(s.ghosts.sampleSpan(1500, 1500, { id }), [])
    assert.deepEqual(buildGhostGeometry({ ghosts: s.ghosts, held: true, nowMs: 3000, hoverMs: 1500 }).beadAnchors, [])
})

function pupil(extra, tail) {
    const { s, point, advance } = walk(`as wheel do
  as arm do
    jmp 35
    as nib do
      jmp 10
    end
    wait 1
    fw 20
    ${tail}
  end
  wait 1/2
  turnSpeed 90
  lt 360
end
${extra}
let track = trace nib world
wait 5
as pupil do
  jmp 45
  path track
end`, { trace: true })
    const arm = point('wheel').children.get('arm')
    const nib = arm.children.get('nib')
    const past = () => capturePreviousWalkSpecs(s).find(g => g.meta.frameId === nib.id && g.epoch.timed).epoch
    advance(750)
    const start = s.poseAt(nib, 750).position
    advance(2000)
    const live = s.poseAt(nib, 2000).position
    const prefix = past()
    agrees(prefix, [[750, start], [2000, live]])
    near([...nib.plots][0].previewOnPaper(2000).at(-1), live)
    advance(5100)
    agrees(past(), [[750, start], [2000, live]])
    near(s.poseAt(point('pupil'), 5100).position, [65, 0, 0])
    assert.equal(arm._flowHistory, null)
    return s.readScalar('track').value.runs
}

test('adding an observer cannot change what a second drawing walks', () => {
    assert.deepEqual(pupil('trace arm world', ''), pupil('', ''))
})

test('waiting or making a child after an extension cannot change an earlier radius', () => {
    for (const tail of ['wait 0.1', 'as extra do\n jmp 1\nend']) pupil('', tail)
})

for (const tail of ['', 'wait 0.25\nfw 5', 'fw 5']) test(`a stroke owns its landing, the clock owns the new carrier: ${tail || 'stop'}`, () => {
    const w = walk(`as arm do
  as tip do
    speed 10
    fw 5
    ${tail}
  end
  wait 0.2
  jmp 10
end
wait 0.5
as arm do
  jmp 7
end
wait 2`, { trace: true })
    const tip = w.point('arm').children.get('tip')
    const past = (targetBirthMs = 0) => capturePreviousWalkSpecs(w.s, { targetBirthMs })
        .find(g => g.meta.frameId === tip.id && g.epoch.timed)
    w.advance(500)
    const atCut = past()
    near(w.s.poseAt(tip, 500).position, [12, 0, 0])
    const observed = []
    for (const t of [500, 501, 620, 749, 750, 900, 1000, 1250]) {
        w.advance(t)
        observed.push([t, w.s.poseAt(tip, t).position])
    }
    const shifted = past(2000)
    const id = w.s.ghosts.add(shifted)
    const left = shifted.epoch.runs.find(run => run.t1 === 2.5)
    near(left.sample(2.5).position, [15, 0, 0])
    near(shifted.epoch.sample(2.499).position, [14.99, 0, 0])
    for (const [t, position] of observed) {
        if (t + 2000 > shifted.epoch.t1 * 1000) break
        near(w.s.ghosts.sample(t + 2000, id)[0].reading.position, position)
    }
    w.s.removeChild('host')
    near(atCut.epoch.sample(0.5).position, [12, 0, 0])
    near(atCut.epoch.runs.at(-1).sample(0.5).position, [15, 0, 0])
})

test('a jump during a dwell changes the clock without adding a stroke or a visit', () => {
    const w = walk('speed 10\nfw 5\nspeed\nwait 0.1\njmp 7\nwait 0.15\nspeed 10\nfw 5')
    w.advance(1300)
    const past = capturePreviousWalkSpecs(w.s).find(g => g.meta.frameId === w.host.id && g.epoch.timed)
    assert.deepEqual(past.epoch.runs.map(r => [r.t0, r.t1]), [[0, 0.5], [0.75, 1.25]])
    for (const t of [0.5, 0.55, 0.599, 0.6, 0.65, 0.749, 0.75]) {
        near(past.epoch.sample(t)?.position, [t < 0.6 ? 5 : 12, 0, 0])
    }
    const id = w.s.ghosts.add(past)
    for (const liveInk of [null, [[[1, 0, 0], [3, 0, 0]]]]) {
        const at = hoverMs => buildGhostGeometry({ ghosts: w.s.ghosts, held: true, nowMs: 900, hoverMs, liveInk }).beadHeads
        near(at(550)[0]?.position, [5, 0, 0])
        near(at(650)[0]?.position, [12, 0, 0])
        if (liveInk) assert.deepEqual(at(200), [])
    }
    assert.throws(() => { past.epoch.sample(0.65).rotation.w = 9 }, TypeError)
    assert.equal(past.epoch.sample(0.65).rotation.w, 1)
    const [walked] = w.s.ghosts.sampleSpan(0, 1250, { id })
    assert.deepEqual(walked.samples.map(s => s.reading.position[0]), [0, 5, 12, 17])
    assert.equal(walked.samples[2].breakBefore, true)
})

test('the resting writer travels with its arm between two strokes even without a named point', () => {
    const w = walk(`as arm do
  as tip do
    speed 10
    fw 5
    wait 0.5
    fw 5
  end
  wait 0.5
  speed 10
  fw 5
end
wait 2`)
    const tip = w.point('arm').children.get('tip')
    const live = [250, 500, 625, 750, 1000, 1500].map(t => {
        w.advance(t)
        return [t, w.s.poseAt(tip, t).position]
    })
    const { epoch } = capturePreviousWalkSpecs(w.s).find(g => g.meta.frameId === tip.id && g.epoch.timed)
    agrees(epoch, live)
})
test('a carrier step smaller than a display pixel still has two ends at the same instant', () => {
    const w = walk('as arm do\nas tip do\nspeed 10\nfw 10\nend\nwait 0.5\njmp 0.0005\nend\nwait 2')
    w.advance(1000)
    const tip = w.point('arm').children.get('tip')
    const past = capturePreviousWalkSpecs(w.s).find(g => g.meta.frameId === tip.id && g.epoch.timed)
    const id = w.s.ghosts.add(past)
    const [{ samples }] = w.s.ghosts.sampleSpan(0, 1000, { id })
    assert.deepEqual(samples.filter(p => p.tMs === 500).map(p => [p.reading.position[0], p.breakBefore]),
        [[5, false], [5.0005, true]])
})
test('a carrier jumping at the observation cut cannot move the last stroke or leave the bead behind', () => {
    const w = walk('as arm do\nas tip do\nspeed 10\nfw 10\nend\nwait 0.5\njmp 7\nend\nwait 2')
    w.advance(500)
    const tip = w.point('arm').children.get('tip')
    const { epoch } = capturePreviousWalkSpecs(w.s).find(g => g.meta.frameId === tip.id && g.epoch.timed)
    w.advance(1000)
    near(epoch.runs[0].sample(0.5).position, [5, 0, 0])
    near(epoch.sample(0.5).position, [12, 0, 0])
})
for (const next of ['jmp 7', 'speed 10\nfw 4']) test(`a surviving rider cannot borrow a new arm's past: ${next.replace('\n', '; ')}`, () => {
    const w = walk(`as arm do
  as tip do
    speed 10
    fw 10
  end
  wait 0.2
  jmp 10
end
wait 0.5
as arm do
  ${next}
end
wait 2`, { trace: true })
    const arm = w.point('arm'), tip = arm.children.get('tip')
    w.advance(300)
    near(basisAt(tip, 100).position, [0, 0, 0])
    near(basisAt(tip, 300).position, [10, 0, 0])
    const live = []
    for (const t of [500, 600, 800, 1000]) {
        w.advance(t)
        live.push([t, w.s.poseAt(tip, t).position])
    }
    assert.ok(arm.children.get('tip') === tip)
    assert.equal(basisAt(tip, 300), null)
    const past = capturePreviousWalkSpecs(w.s).find(g => g.meta.frameId === tip.id && g.origin === 'hand')
    assert.equal(past.anchor, null)
    assert.equal(past.meta.missingPrefix, true)
    assert.equal(past.epoch.t0, 0.5)
    assert.equal(past.epoch.sample(0.3), null)
    agrees(past.epoch, live)
})
test('a handle cannot claim a birth its carrier has forgotten', () => {
    const { s, advance, point } = walk(`as wheel do
  as spoke do
    jmp 10
    let tip
  end
  turnSpeed 90
  lt 90
  lt 90
end`)
    advance(2000)
    const wheel = point('wheel'), tip = wheel.children.get('spoke').children.get('tip')
    wheel._flowHistory.shift()
    wheel._flowHistoryTruncated = true
    const past = capturePreviousWalkSpecs(s).find(g => g.meta.frameId === tip.id)
    assert.equal(past.anchor, null)
    assert.equal(past.meta.missingPrefix, true)
    assert.equal(past.epoch.t0, 1)
})

for (const delay of [0, 0.3]) test(`an instant turn supersedes the paced step after ${delay}s`, () => {
    const { s, point, advance } = walk(`as wheel do
  as arm do
    jmp 35
    as nib do
      jmp 10
    end
    wait 1
    speed 20
    fw 20
    ${delay ? 'wait 0.3' : ''}
    lt 90
    wait 0.1
    fw 10
  end
  wait 1/2
  turnSpeed 90
  lt 360
end
trace nib world`)
    const nib = point('wheel').children.get('arm').children.get('nib')
    const [plot] = nib.plots
    const t = 2050 + delay * 1000
    advance(t)
    const atRest = s.poseAt(nib, t).position
    near(plot.previewOnPaper(t).at(-1), atRest)
    advance(4500)
    const past = capturePreviousWalkSpecs(s).find(g => g.meta.frameId === nib.id && g.epoch.timed)
    agrees(past.epoch, [[t, atRest]])
})

for (const turning of [false, true]) test(`a moving pencil retains both sides of its carrier's jump (turning: ${turning})`, () => {
    const { s, advance, point } = walk(`as wheel do
  as arm do
    jmp 35
    as nib do
      jmp 10
      wait 1/2
      speed 10
      fw 20
    end
    wait 1
    fw 20
  end
  ${turning ? 'turnSpeed 90\n  lt 360' : ''}
end
trace nib world`, { trace: true })
    const nib = point('wheel').children.get('arm').children.get('nib')
    const past = () => capturePreviousWalkSpecs(s).find(g => g.meta.frameId === nib.id && g.epoch.timed).epoch
    advance(750)
    const before = s.poseAt(nib, 750).position
    advance(1500)
    const after = s.poseAt(nib, 1500).position
    agrees(past(), [[750, before], [1500, after]])
    advance(4000)
    const replay = past()
    assert.equal(replay.runs.length, 2)
    agrees(replay, [[750, before], [1500, after]])
})

test('nested rotations cannot alias to a certified stationary handle', () => {
    let src = 'as spoke do\n  jmp 100\n  let tip\nend'
    for (let i = 0; i < 8; i++) src = `as pivot${i} do
  ${src}
  turnSpeed 23040
  lt 23040
end`
    const { s } = walk(src)
    const tip = [...s.registry.values()].find(f => f.name === 'tip')
    const held = captureHandHoldGhosts(s, tip, 0)
    const t = 1000 / (512 * 4)
    near(s.poseAt(tip, t).position, [0, 100, 0])
    const focus = held.promoteSpecs.find(g => g.subjectFrameId === tip.id)
    if (focus) agrees(focus.epoch, [[t, [0, 100, 0]]])
})

test('a shared sheet is not a moving pivot, even when it is an ancestor', () => {
    const { s, tip, body, at } = dancer(0, ' dancer')
    const flow = body.inFlight
    const held = captureHandHoldGhosts(s, tip, 1500)
    assert.ok(!held.promoteSpecs.some(g => g.subjectFrameId === body.id))
    assert.equal(s.cutEpochAt(tip, 1500), null)
    assert.equal(body.inFlight, flow)
    near(at(1500), at(3500))
})

test('observing and cancelling a cut leaves the dance and the paper uninterrupted', () => {
    const plain = dancer(-3, '', false), observed = dancer(-3)
    const { s, tip } = observed
    const t = 2123
    observed.advance(t)
    const held = captureHandHoldGhosts(s, tip, t)
    const close = s.defer(tip)
    assert.ok(s.cutEpochAt(tip, t))
    endHandHoldGhosts(s, held, { cancelled: true })
    close({ armed: false })
    for (const time of [t, 2456, 3100, 4444, 4500]) {
        for (const w of [observed, plain]) w.advance(time)
        near(observed.at(time), plain.at(time))
    }
    const [plot] = tip.plots
    assert.equal(plot.read().runs.length, 1)
    near(plot.read().runs[0].at(-1), plain.at(4500))
})

for (const ratio of [0, -2, -3]) test(`both sides of a cut follow the selected handle (${ratio})`, () => {
    const { s, tip, advance, at } = dancer(ratio)
    advance(1500)
    const old = at(1000), before = at(1500)
    const held = captureHandHoldGhosts(s, tip, 1500)
    const close = s.defer(tip)
    s.cutEpochAt(tip, 1500)
    const pose = { ...held.prePose, position: [20, 0, 0] }
    assert.deepEqual(collectFlowContinuations(s, 1500, { focusId: tip.id }), [])
    assert.equal(s.requestMotion(tip, pose, s.motionRevision).kind, 'accept')
    const [alternative] = collectFlowContinuations(s, 1500, { focusId: tip.id })
    assert.equal(alternative?.frameId, tip.id)
    const after = at(1500)
    near(alternative.segments[0].from, after)
    near(alternative.segments.at(-1).to, [110, 0, 0])
    assert.ok(alternative.segments.length > 12)
    endHandHoldGhosts(s, held, { armed: true })
    close({ armed: true })
    advance(4500)
    const { epoch } = capturePreviousWalkSpecs(s).find(g => g.meta.frameId === tip.id)
    assert.equal(epoch.runs.length, 2)
    agrees(epoch, [[1000, old], [4500, at(4500)]])
    near(epoch.runs[0].sample(1.5).position, before)
    near(epoch.runs[1].sample(1.5).position, after)
    near(findStandingOrigin(s, tip.id), before)
    near(alternative.segments.at(-1).to, at(4500))
})

test('a straight local step cannot erase 24 revolutions in the archive', () => {
    const w = walk(`as wheel do
  as nib do
    jmp 35
    wait 1
    speed 10
    fw 20
  end
  wait 1
  turnSpeed 4320
  lt 8640
end`, { trace: true })
    w.advance(1000)
    const nib = w.point('wheel').children.get('nib')
    const samples = Array.from({ length: 201 }, (_, i) => [1000 + i * 10, w.s.poseAt(nib, 1000 + i * 10).position])
    const future = flowEpoch(nib.inFlight, 1000)
    w.advance(3000)
    agrees(future, samples)
    agrees(capturePreviousWalkSpecs(w.s).find(g => g.meta.frameId === nib.id && g.origin === 'hand').epoch, samples)
})

for (const paced of [false, true]) test(`a carried pencil can start and stop its own step (paced: ${paced})`, () => {
    const { s, point, advance } = walk(`as wheel do
  as nib do
    jmp 35
    wait 1
    ${paced ? 'speed 10' : ''}
    fw 20
  end
  trace nib world
  turnSpeed 90
  lt 360
end`, { trace: true })
    const nib = point('wheel').children.get('nib')
    const replay = () => capturePreviousWalkSpecs(s).find(g => g.meta.frameId === nib.id && g.origin === 'hand').epoch
    advance(500)
    const first = s.poseAt(nib, 500).position
    advance(1500)
    agrees(replay(), [[500, first], [1500, s.poseAt(nib, 1500).position]])
    advance(4000)
    const past = replay()
    assert.equal(past.runs.length, paced ? 1 : 2)
    agrees(past, [[500, first], [4000, [55, 0, 0]]])
})

test('a performance compares simultaneous arrivals, not individual ages', () => {
    const { s, advance } = walk(`as early do
  wait 2
  speed 100
  fw 100
end
wait 2
as late do
  speed 100
  fw 100
end`, { trace: true })
    advance(3000)
    const shifted = capturePreviousWalkSpecs(s, { targetBirthMs: 4000 })
    assert.deepEqual(shifted.map(g => [g.epoch.t0, g.epoch.t1]), [[6, 7], [6, 7]])
    freezeMoonlightForReplay(s, { tMs: 3000 })
    const ghosts = s.ghosts
    assert.deepEqual(ghosts.range({ mode: 'previous-walk', group: null }), { t0Ms: 2000, t1Ms: 3000 })
    const beads = hoverMs => buildGhostGeometry({ ghosts, held: true, nowMs: 0, hoverMs }).beadHeads
    assert.equal(beads(500).length, 0)
    assert.equal(beads(2500).length, 2)
    for (const bead of beads(2500)) near(bead.position, [50, 0, 0])
})
