import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { createWalkPreview } from '../../../assets/js/hooks/shell/walk-preview.js'
import { findScrubTargetAt } from '../../../assets/js/editor/numeric-scrubber.js'
import { createSourceSnapshot, applyCheckedSplice } from '../../../assets/js/turtling/trial_reading.js'
import { makeChangeFlashCue, makeProposalCue, makeWalkHighlightCue } from '../../../assets/js/turtling/play_cue_paint.js'
import { gestureLight } from '../../../assets/js/turtling/cue_light.js'
import { scrubBeat } from '../../../assets/js/turtling/measure_cue.js'
import { evaluateCandidate } from '../../../assets/js/turtling/detached_eval.js'
import { readingSource } from '../../../assets/js/turtling/witness.js'

function preview(source, needle, insert, { occurrence = 0, ambients = [], reducedMotion = false, light = null, priorFrameId = null } = {}) {
    const handle = findScrubTargetAt(source, source.indexOf(needle))
    assert.ok(handle, needle)
    const { from, to, text: expectedText, handleLine: line } = handle
    const { edit } = applyCheckedSplice(createSourceSnapshot(source), { from, to, expectedText, insert })
    let result
    const walk = createWalkPreview({
        getAmbients: () => ambients, canPreview: () => true, clock: () => 0,
        publish: value => { result = value },
    })
    walk.replace(edit, { handle, line, occurrence })
    assert.equal(result.status, 'ready', result.reason)
    const cue = makeProposalCue({ ...result, scrubbing: true, priorFrameId, light, startedAt: 100, immediate: true, reducedMotion })
    const layer = cue.layers.find(l => l.kind === 'measure-layer')
    assert.equal(layer?.measure ?? null, result.measure ?? null)
    return { cue, layer, measure: layer?.measure }
}

function paint(layer, now = 100, point = ([x, y]) => [x, -y]) {
    const strokes = [], discs = [], stars = []
    layer.paint({ now, projectPoint: point, project: (a, b) => point(a) && point(b) ? [point(a), point(b)] : null,
        sink: {
            strokePolyline: (lines, bands, opts) => strokes.push({ lines, bands, width: bands[0].width, alpha: bands[0].paint.alpha, dash: opts?.dash }),
            fillDisc: (center, radius, { paint }) => discs.push({ center, radius, alpha: paint.alpha }),
            fillPoly: (contour, style) => stars.push({ contour, style }),
        },
    })
    return stars.length ? { strokes, discs, stars } : { strokes, discs }
}

test('measure the selected execution of the whole argument, not the literal, first iteration or terminal head', () => {
    const { measure, cue, layer } = preview('loop 3 do\n fw (20*2)\nend\nfw 5', '20', '30', { occurrence: 1 })
    assert.equal(measure.kind, 'distance')
    assert.deepEqual(measure.from, [60,0,0])
    assert.deepEqual(measure.to, [120,0,0])
    assert.deepEqual(cue.anchors[0].position, measure.from)
    assert.equal(measure.prior, null)
    assert.deepEqual(paint(layer).strokes[0].lines, [[[60,-0],[120,-0]]])
    assert.equal(paint(layer).discs.length, 0)
    assert.deepEqual(cue.layers.map(l => l.kind), ['stroke-layer', 'measure-layer', 'head-layer'])
    assert.deepEqual(cue.layers.at(-1).heads, [measure.head])
    assert.deepEqual(measure.head.position, [120,0,0])
    assert.deepEqual(measure.head.forward, [1,0,0])
    assert.equal(paint(layer).strokes.length, 1, 'the head replaces the stop')
    assert.ok(paint(preview('jmp 10', '10', '30').layer).strokes[0].dash)
    assert.deepEqual(paint(layer, 100, () => null), { strokes: [], discs: [] })
    assert.equal(preview('fw 10', '10', '20', { occurrence: 1 }).measure, undefined)
})

test('the variable handle names its use even when the edited binding changes length, with live plugs mounted', () => {
    const ambients = [{ name: 'target', position: [10,0,0], rotation: { w: 1, x: 0, y: 0, z: 0 }, spawn: false }]
    const { measure } = preview('let size = 8\nfw 20\nfd size\nrt 45', 'size\nrt', '123', { ambients })
    assert.deepEqual(measure.from, [20,0,0])
    assert.deepEqual(measure.prior, [28,0,0])
    assert.deepEqual(measure.to, [143,0,0])
    assert.equal(preview('let size = 8\nfw size', '8', '20').measure, undefined)
})

test('scrubbing a recurrence draws the candidate only where it departs, never over shared ink', () => {
    const source = 'fn angle\nloop 500 do\n  fw 1\n  rt angle\n  fn angle angle+38\nend'
    const { cue } = preview(source, '38', '43')
    assert.equal(cue.turns.length, 500, 'the reading still knows every turn')
    assert.equal(cue.turns[1].axial.degrees, -43)
    assert.deepEqual(cue.layers.map(l => l.tone), ['receding', 'wet'])
    const [prior, candidate] = cue.layers
    assert.equal(prior.segments, cue.coverage.removed)
    assert.equal(candidate.segments, cue.coverage.added)
    assert.equal(cue.segments.length, 500)
    assert.ok(candidate.segments.length < cue.segments.length)
    const ink = paint(candidate).strokes[0]
    assert.equal(ink.dash, undefined)
    assert.equal(ink.lines.reduce((count, line) => count + line.length - 1, 0), cue.coverage.added.length, 'one-pixel steps together make the changed form')
    assert.ok(paint(prior).strokes.length)
    assert.equal(cue.snapshotForExhale(200).turns, undefined)
    const release = cue.yieldLight(300)
    assert.ok(cue.coversVisits && release.coversVisits)
    assert.deepEqual(release.layers.map(l => l.tone), ['wet'])
    assert.equal(release.layers[0].segments, candidate.segments)
    assert.ok(release.layers[0].envelope.intensity(340) < release.layers[0].envelope.intensity(300))
    assert.ok(paint(release.layers[0], 340).strokes.length)
})

test('a shared prefix stays one ink stroke while the changed legs carry the candidate', () => {
    const source = 'loop 4 do\n  fw 100\n  rt 89\nend'
    const { cue } = preview(source, '89', '90')
    const [prior, candidate] = cue.layers
    assert.equal(cue.segments.length, 4)
    const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 1e-4)
    const same = (a, b) => (near(a.from, b.from) && near(a.to, b.to)) || (near(a.from, b.to) && near(a.to, b.from))
    assert.equal(candidate.segments.length, cue.coverage.added.length)
    assert.ok(candidate.segments.every(seg => cue.coverage.added.some(other => same(seg, other))))
    assert.equal(prior.segments, cue.coverage.removed)
    assert.equal(candidate.segments.length, 3)
    assert.equal(prior.segments.length, 3)
    const shared = cue.segments[0]
    assert.ok(!cue.coverage.added.some(seg => same(seg, shared)), 'the unchanged leg is not painted a second time')
    assert.ok(!cue.coverage.removed.some(seg => same(seg, shared)), 'the unchanged leg does not recede')
})

test('without a drawing to compare, a changed heading is still the subject', () => {
    const { cue } = preview('fn a 38\nrt a', '38', '43')
    assert.ok(cue.layers.some(l => l.kind === 'turn-layer'))
    assert.equal(cue.passage, null)
})
test('the earlier facing remains at the actual pivot, not at the last leg', () => {
    const { measure, layer, cue } = preview('fw 80\nright (30+60)\nfw 20', '30', '5')
    const [head] = cue.layers.at(-1).heads
    assert.deepEqual(head.position, [80,0,0])
    assert.ok(Math.abs(head.forward[1] + Math.sin(65 * Math.PI / 180)) < 1e-9)
    assert.equal(measure.kind, 'heading')
    assert.deepEqual(measure.from, [80,0,0])
    assert.ok(Math.abs(measure.prior[1] + 1) < 1e-9)
    const { strokes } = paint(layer)
    assert.ok(strokes.some(s => s.lines[0].length > 8))
    assert.equal(strokes.at(-1).lines[0][0][1], 28)
})

test('backing up moves the head without reversing it; rolling carries its up direction', () => {
    const back = preview('fw 20', '20', '-30').measure.head
    assert.deepEqual(back.position, [-30,0,0])
    assert.deepEqual(back.forward, [1,0,0])
    const roll = preview('roll 30', '30', '90').measure.head
    assert.deepEqual(roll.forward, [1,0,0])
    assert.ok(Math.abs(roll.up[1] + 1) < 1e-9)
})

test('the same pivot and heading do not collapse an extra revolution', () => {
    const { measure } = preview('rt 90\nlt 90\nrt 80', '80', '450')
    assert.equal(measure.turn.axial.degrees, -450)
})

test('the radius follows signed sweep, secondary slots, pitched frames and closed circles; a helix has no such center', () => {
    const { measure, layer } = preview('rt 90\narc 40 -60', '-60', '-90')
    assert.equal(measure.kind, 'sweep')
    assert.deepEqual(measure.head.position, measure.to)
    assert.ok(Math.abs(measure.head.forward[0] + 1) < 1e-9)
    assert.ok(measure.prior)
    assert.ok(Math.abs(measure.center[0] + 40) < 1e-9)
    assert.deepEqual(paint(layer).strokes.slice(1).map(s => s.lines.length), [1, 2, 2])
    const circle = preview('dive 60\narc 10 0 360', '10', '50').measure
    assert.equal(circle.kind, 'radius')
    assert.ok(Math.abs(circle.center[0] + 25 * Math.sqrt(3)) < 1e-8)
    assert.ok(Math.abs(circle.center[2] + 25) < 1e-8)
    assert.equal(preview('arc 10 90 0 30', '10', '20').measure, undefined)
    assert.equal(preview('arc 10 90', '10', '0').measure, undefined)
})

test('width comes from the affected pen, not from a coincident edge, a wait or a superseded setting', () => {
    const { cue, layer, measure } = preview('bold 2\nwait 0.2\nfw 100', '2', '6.5')
    assert.equal(measure.kind, 'width')
    assert.equal(measure.width, 13)
    assert.equal(cue.coverage.changed, false)
    assert.equal(paint(layer).strokes[0].width, 13)
    assert.equal(preview('bold 2\nbold 3\nfw 100', '2', '5').measure, undefined)
    assert.equal(preview('bold 2\nas child do\n fw 50\nend', '2', '7').measure.width, 14)
})

const oneLook = readFileSync(new URL('../../../scripts/play/rungs/one-look.plang', import.meta.url), 'utf8')

test('One Look: the wait and the run share a clock, and the spark stays at the read', () => {
    const { cue, layer, measure } = preview(oneLook, '100', '150')
    const { spark, answer, reading, duration } = measure.meeting
    assert.deepEqual(spark, { position: [195,0,0], atMs: 1300,
        pose: { forward: [1,0,0], up: [0,0,1], size: 10 } })
    assert.deepEqual(answer, [[0,0,0],[0,-195,0]])
    assert.deepEqual(reading, { at: oneLook.indexOf('beacon.x') + 8, value: 195 })
    assert.equal(duration, 1860)
    const before = paint(layer, 100 + 650)
    assert.ok(before.discs.some(({ center }) => center[0] === 97.5))
    assert.ok(before.discs.some(({ center }) => Math.abs(center[0]) < .001 && center[1] > 10))
    assert.equal(paint(layer, 1399).stars, undefined)
    const caught = paint(layer, 1400)
    assert.equal(caught.stars.length, 1)
    assert.ok(Math.abs(caught.stars[0].contour[0][0] - 207.9) < 1e-6, 'hollow Helios nose at the exact read position')
    assert.ok(caught.stars[0].style.fill && caught.stars[0].style.fill.radial.a0 < .25, 'soft body, not opaque')
    assert.ok(caught.strokes.some(s => s.lines[0]?.[1]?.[1] === 195 && s.width > 5))
    const later = paint(layer, 1700)
    assert.ok(Math.abs(later.stars[0].contour[0][0] - 207.9) < 1e-6)
    assert.ok(later.stars[0].style.afterStrokes[0].paint.alpha > 0, 'past position keeps a quiet outline')
    assert.ok(later.discs.some(({ center }) => center[0] === 240))
    assert.equal(paint(layer, 100 + duration + 520).stars, undefined)
    assert.equal(cue.passage.measure, measure)
})

test('One Look: the hand leads until the spark takes the light, then the moving ember leads again', () => {
    const speed = preview(oneLook, '100', '150').layer
    const wait = preview(oneLook, '1.3', '1.7').layer
    const cores = (layer, time) => paint(layer, 100 + time).discs.filter(d => d.radius < 1.2)
    const [runner, ring] = cores(speed, 650)
    const [follower, orbit] = cores(wait, 650)
    assert.ok(runner.alpha > ring.alpha && orbit.alpha > follower.alpha)
    const caught = paint(speed, 1400)
    assert.equal(caught.discs.length, 0, 'no floating receiver dot or four-point flare')
    assert.equal(caught.stars.length, 1, 'one hollow Helios contour at the read')
    assert.ok(caught.strokes.some(s => s.bands.length === 2 && s.lines[0].at(-1)[0] === 195), 'the wake still reaches the read')
    const early = paint(speed, 1500), late = paint(speed, 1900)
    assert.ok(early.stars[0].style.fill.alpha > late.stars[0].style.fill.alpha, 'the Helios body attenuates after the read')
    assert.ok(early.stars[0].style.fill.radial.a0 > late.stars[0].style.fill.radial.a0)
    assert.ok(late.stars[0].style.afterStrokes[0].paint.alpha > 0, 'the past position remains a quiet outline')
    const full = paint(speed, 1500)
    const near = paint(speed, 1500, ([x, y]) => [x / 10, -y / 10])
    assert.equal(near.stars.length, 1, 'the contour follows the same screen projection')
    assert.ok(Math.abs((near.stars[0].contour[0][0] - 19.5) - (full.stars[0].contour[0][0] - 195)) < 1e-6,
        'the projection keeps the contour at the read')
})

test('One Look: changing the look can give the same answer; faster cannot outrun the pier', () => {
    const read = (needle, value) => preview(oneLook, needle, value).measure.meeting.spark
    assert.deepEqual(read('100', '50'), { position: [65,0,0], atMs: 1300,
        pose: { forward: [1,0,0], up: [0,0,1], size: 10 } })
    assert.deepEqual(read('1.3', '0.65'), { position: [65,0,0], atMs: 650,
        pose: { forward: [1,0,0], up: [0,0,1], size: 10 } })
    assert.ok(Math.abs(read('100', '210').position[0] - 273) < 1e-9)
    assert.equal(read('100', '215').position[0], 279)
    assert.equal(read('100', '300').position[0], 279)
    const still = preview(oneLook, '1.3', '2', { reducedMotion: true })
    assert.equal(still.cue.animating(300), false)
    assert.deepEqual(paint(still.layer), paint(still.layer, 1700))
    assert.ok(Math.abs(paint(still.layer).stars[0].contour[0][0] - 212.9) < 1e-6)
    const unlinked = oneLook.replace('beacon.x', '130')
    assert.equal(preview(unlinked, '100', '150').measure.meeting, undefined)
})

test('One Look: playback can pause, and arrival before the read does not restart the journey', () => {
    const { cue, layer } = preview(oneLook, '100', '300')
    assert.equal(paint(layer, 1200).stars, undefined)
    const waiting = paint(layer, 1300)
    assert.ok(waiting.discs.at(-1).alpha > paint(layer, 750).discs.at(-1).alpha, 'the orbit leads once Beacon arrives')
    assert.equal(waiting.stars, undefined, 'arrival alone is not a read')
    let clock = 1100
    const release = cue.yieldLight(600, () => clock)
    const live = release.layers.at(-1)
    assert.equal(paint(live, 800).stars, undefined)
    assert.deepEqual(paint(live, 800), paint(live, 3600))
    clock = 1300
    assert.ok(Math.abs(paint(live, 3800).stars[0].contour[0][0] - 291.9) < 1e-6)
    assert.equal(release.active(4400), false)
})
test('wait holds the first arrival still while the following time expression gains or loses ink', () => {
    const source = 'fw 279\nwait 2.9\nfw time*100'
    const { measure, layer, cue } = preview(source, '2.9', '1.4')
    assert.equal(measure.kind, 'wait')
    assert.deepEqual(measure.center, [279,0,0])
    assert.equal(measure.duration, 1400)
    assert.equal(measure.reference, 2900)
    assert.deepEqual(cue.layers.map(l => l.kind), ['retreat-layer', 'stroke-layer', 'measure-layer'])
    assert.deepEqual(cue.layers[1].segments, [{ from: [279,0,0], to: [419,0,0] }])
    assert.deepEqual(cue.coverage.removed, [{ from: [419,0,0], to: [569,0,0] }])
    const bead = t => paint(layer, t).discs.at(-1).center
    assert.equal(bead(100)[0], 279)
    assert.ok(bead(450)[0] > 279)
    assert.ok(bead(800)[1] > 0)
    assert.deepEqual(bead(1500), bead(100))
    assert.deepEqual(paint(layer, 1500, () => null), { strokes: [], discs: [] })
    const longer = preview(source, '2.9', '4.7')
    assert.deepEqual(longer.cue.coverage.added, [{ from: [569,0,0], to: [749,0,0] }])
    assert.ok(paint(longer.layer).discs.at(-1).center[1] < bead(100)[1])
    assert.deepEqual(paint(longer.layer).discs[0], paint(layer).discs[0], 'the old glint stays put')
    const early = paint(layer, 450), late = paint(layer, 1150)
    assert.ok(early.discs.at(-1).radius > late.discs.at(-1).radius)
    const tail = early.strokes.at(-1).bands[0].paint.linear
    assert.ok(tail.a0 < tail.a1 && tail.a1 < tail.a2)
    assert.deepEqual(tail.to, bead(450))
    assert.deepEqual(paint(layer, 1500), paint(layer, 100), 'the bloom meets itself on the next lap')
    const zero = preview(source, '2.9', '0')
    assert.deepEqual(paint(zero.layer), { strokes: [], discs: [] })
    assert.equal(zero.cue.animating(300), false)
    assert.deepEqual(zero.cue.coverage.removed, [{ from: [279,0,0], to: [569,0,0] }])
})

test('retiming a wait preserves its phase; very short waits and reduced motion are still', () => {
    const source = 'fw 20\nwait 3\nfw 10'
    const { cue, measure } = preview(source, '3', '2')
    assert.deepEqual(cue.layers.map(l => l.kind), ['measure-layer'])
    const start = scrubBeat(null, measure, 200)
    const faster = scrubBeat(start, { ...measure, duration: 1000 }, 2700)
    assert.equal(faster.startedAt, 2450)
    assert.equal(scrubBeat(faster, { ...measure, duration: 0 }, 2800), null)
    for (const trial of [preview(source, '3', '0.1'), preview(source, '3', '2', { reducedMotion: true })]) {
        assert.equal(trial.cue.animating(800), false)
        assert.deepEqual(paint(trial.layer), paint(trial.layer, 800))
        assert.equal(paint(trial.layer).discs.length, 1, 'only the stationary reference glint remains')
        assert.ok(paint(trial.layer).strokes.length > 0)
    }
})

test('a wait on release follows only its actual interval; preview ink fades without drawing the future', () => {
    const { cue, measure } = preview('wait 1\nfw 279\nwait 2.9\nfw time*100', '2.9', '1.4')
    assert.equal(measure.startMs, 1000)
    let ms = 0
    const release = cue.yieldLight(200, () => ms)
    const ring = release.layers.at(-1)
    assert.equal(release.kind, 'wait-landing')
    assert.equal(release.animating(500), false, 'playback supplies the clock')
    assert.ok(release.layers.slice(0, -1).every(l => !l.active(500)))
    assert.deepEqual(paint(ring, 500), { strokes: [], discs: [] })
    ms = 1350
    assert.deepEqual(paint(ring, 500), paint(ring, 4000), 'holding the clock holds the bead')
    assert.ok(paint(ring, 4000).discs.at(-1).center[0] > 279)
    const remaining = () => paint(ring, 4000).strokes[0].lines[0]
    const quarter = remaining()
    ms = 2050
    assert.ok(quarter[0][0] > 279 && remaining()[0][0] < 279, 'the remaining arc unwinds with the bead')
    assert.deepEqual(quarter.at(-1), remaining().at(-1), 'the wake point stays fixed')
    ms = 2400
    assert.equal(release.active(4200), false)
    assert.deepEqual(paint(ring, 4200), { strokes: [], discs: [] })
})
test('speed measures the first trip but lets a later time expression change its reach', () => {
    const source = 'speed 100\nfw 279\nwait 1.3\nfw time*35'
    const fast = preview(source, '100', '200')
    const slow = preview(source, '100', '50')
    assert.equal(fast.measure.startMs, 0)
    assert.equal(fast.measure.duration, 1395)
    assert.equal(paint(fast.layer, 100 + 1395 + 250).discs.length, 0, 'the comparison rests with the ember')
    assert.equal(slow.measure.duration, 5580)
    assert.equal(fast.cue.layers[0].kind, 'retreat-layer')
    assert.ok(Math.abs(fast.cue.coverage.removed[0].from[0] - 373.325) < .0001)
    assert.ok(Math.abs(slow.cue.coverage.added[0].to[0] - 519.8) < .0001)
    for (const [trial, speed] of [[slow, 50], [fast, 200]]) {
        const { strokes, discs } = paint(trial.layer, 600)
        assert.equal(discs[0].center[0], 50, 'the original travels at 100 per second')
        assert.equal(discs.at(-1).center[0], speed / 2)
        const trail = strokes.at(-1).lines[0]
        assert.ok(Math.abs(trail.at(-1)[0] - trail[0][0] - speed * .16) < .0001)
        assert.deepEqual(trail.at(-1), discs.at(-1).center)
    }
})

test('a wake follows the witnessed bend, never joins across a hidden knot or inks a jump', () => {
    const { layer, measure } = preview('speed 10\narc 20 90', '10', '50')
    const now = 100 + .5 * measure.duration
    const wake = paint(layer, now).strokes.at(-1).lines[0]
    assert.ok(wake.length > 2)
    for (const [x, y] of wake) assert.ok(Math.abs(Math.hypot(x, y + 20) - 20) < .02)
    const clipped = paint(layer, now, ([x,y]) => x > 11 && x < 12.5 ? null : [x, -y])
    assert.ok(clipped.strokes.at(-1).lines[0].every(([x]) => x >= 12.5))
    const jump = preview('speed 100\njmp 279', '100', '50')
    const sample = paint(jump.layer, 600)
    assert.equal(sample.strokes.length, 1)
    assert.deepEqual(sample.strokes[0].dash, [3, 4])
    assert.equal(sample.discs.at(-1).center[0], 25)
})
test('live pace waits for the measured trip, follows playback and stops without looping', () => {
    const { measure, cue } = preview('speed 100\nwait 1.3\nfw 279', '100', '200')
    assert.equal(measure.startMs, 1300)
    let clock = 1200
    const landing = cue.yieldLight(400, () => clock)
    assert.equal(landing.kind, 'pace-landing')
    const layer = landing.layers[0]
    assert.deepEqual(paint(layer, 600), { strokes: [], discs: [] })
    clock = 1800
    const sample = paint(layer, 700)
    assert.equal(sample.strokes.length, 1)
    assert.deepEqual(sample.strokes[0].lines[0].at(-1), [100,-0])
    assert.deepEqual(paint(layer, 5000), sample, 'no wall-clock movement while paused')
    clock = 2695
    assert.equal(landing.active(5000), false)
    assert.deepEqual(paint(layer, 5000), { strokes: [], discs: [] })
})
test('pace travels the witnessed path on the cue clock; reduced motion keeps its fixed beat marks', () => {
    const args = ['speed 10\nwait 0.2\nfw 100', '10', '50']
    const { cue, measure, layer } = preview(...args)
    assert.equal(measure.kind, 'pace')
    assert.equal(measure.duration, 2000)
    assert.equal(measure.reference, 10000)
    assert.equal(cue.coverage.changed, false)
    assert.equal(cue.animating(1100), true)
    assert.equal(paint(layer, 1100).discs.at(-1).center[0], 50)
    const still = preview(...args, { reducedMotion: true })
    assert.equal(still.cue.animating(1100), false)
    assert.deepEqual(paint(still.layer, 1100), paint(still.layer, 1700))
    assert.ok(paint(still.layer).strokes.length > 1)
    const arc = preview('speed 10\narc 20 90', '10', '20').measure
    assert.ok(Math.abs(arc.path.sample(.5).position[0] - 10 * Math.sqrt(2)) < 1e-6)
})

test('a changed clock does not transfer a measure to the child that now finishes later', () => {
    const source = 'speed 10\nas child do\n speed 40\n fw 10\nend\nfw 5'
    const { measure } = preview(source, '10', '40')
    assert.equal(measure.duration, 125)
    assert.deepEqual(measure.path.sample(1).position, [5,0,0])
    assert.equal(preview('speed 10\nas child do\n fw 10\nend', '10', '40').measure.duration, 250)
    assert.equal(preview('speed 10\nspeed 30\nfw 10', '10', '40').measure, undefined)
})

test('movement lends light to the same held passage without moving it or restarting its rise', () => {
    const held = gestureLight(null, 100, 10)
    assert.ok(held.intensity(100) > 0 && held.intensity(100) < held.intensity(235))
    const slow = gestureLight(held, 300, 14)
    const fast = gestureLight(held, 300, 150)
    assert.equal(fast.intensity(300), held.intensity(300))
    assert.ok(fast.intensity(360) > slow.intensity(360))
    assert.equal(gestureLight(fast, 360, 170).intensity(360), fast.intensity(360))
    assert.equal(fast.animating(360), true)
    assert.equal(fast.animating(1500), false)
    assert.ok(Math.abs(fast.intensity(1500) - held.intensity(1500)) < .001)
    const { cue, layer } = preview('fw 10', '10', '100', { light: fast })
    const moving = paint(layer, 360).strokes[0], resting = paint(layer, 1500).strokes[0]
    assert.deepEqual(moving.lines, resting.lines)
    assert.ok(moving.width > resting.width && moving.alpha > resting.alpha)
    assert.equal(cue.envelope.intensity(360), fast.intensity(360))
    assert.equal(cue.animating(1500), false)
})

test('the Tab pulse starts at the held light and answers with only the added ink and attended head', () => {
    const light = gestureLight(gestureLight(null, 100, 30), 300, 150)
    const { cue, layer } = preview('loop 5 do\n fw 100\n rt 90\nend', '90', '72', { light })
    const out = cue.yieldLight(360)
    const tab = makeChangeFlashCue({ startedAt: 360, coverage: cue.coverage })
    assert.equal(out.kind, tab.kind)
    assert.equal(out.durationMs, 700)
    assert.ok(cue.coverage.removed.length)
    assert.deepEqual(out.layers.map(l => l.kind), ['stroke-layer', 'measure-layer', 'head-layer'])
    const [ink, guide, head] = out.layers
    assert.equal(ink.segments, cue.passage.wet)
    assert.equal(ink.tone, 'wet')
    assert.equal(head.tone, 'kindle')
    assert.deepEqual(head.heads, [layer.measure.head])
    assert.equal(guide.aim, null)
    assert.equal(ink.envelope, head.envelope)
    const pulse = head.envelope.intensity
    assert.equal(pulse(360), cue.envelope.intensity(360))
    assert.deepEqual(paint(guide, 360), paint(layer, 360))
    assert.ok(pulse(400) > pulse(360))
    assert.equal(pulse(451), 1)
    for (const t of [451, 640, 920, 1060]) assert.equal(pulse(t), tab.layers[0].envelope.intensity(t))
    assert.equal(out.animating(1060), false)
    assert.equal(out.active(1060), false)
    assert.equal(pulse(1060), 0)
    assert.deepEqual(paint(guide, 1060), { strokes: [], discs: [] })
})

test('shortening keeps a single neutral hairline until the hand lets go', () => {
    const { cue } = preview('fw 100', '100', '50')
    const retreat = cue.layers[0]
    assert.equal(retreat.kind, 'retreat-layer')
    const { strokes } = paint(retreat)
    assert.equal(strokes.length, 1)
    const [gap] = strokes
    assert.deepEqual(gap.lines, [[[50,-0],[100,-0]]])
    const [mask, trace] = gap.bands
    assert.equal(mask.paint.alpha, 1)
    assert.equal(trace.width, 1)
    assert.equal(gap.dash, undefined)
    assert.equal(new Set(trace.paint.rgb).size, 1)
    assert.ok(trace.paint.alpha > 0 && trace.paint.alpha < .4)
    assert.equal(paint(retreat, 100, () => null).strokes.length, 0)

    const released = cue.yieldLight(300).layers[0]
    const [fading] = paint(released, 300).strokes
    assert.deepEqual(fading.bands, [trace], 'release drops the mask, not the neutral trace')
    assert.ok(paint(released, 410).strokes[0].alpha < trace.paint.alpha)
    assert.equal(released.active(520), false)
})

test('only a visible head at the old endpoint lends its silhouette, with its own facing', () => {
    const { cue } = preview('fw 100', '100', '50', { priorFrameId: 7 })
    const silhouettes = []
    const env = {
        now: 100, project: (a, b) => [a, b], projectPoint: ([x, y]) => [x, y],
        sink: { strokePolyline() {}, fillPoly: (contour, paint) => silhouettes.push({ contour, paint }) },
        visibleHeadAt: () => null,
    }
    const retreat = cue.layers[0]
    retreat.paint(env)
    assert.equal(silhouettes.length, 0)
    env.visibleHeadAt = (id, at) => {
        assert.equal(id, 7)
        assert.deepEqual(at, [100, 0, 0])
        return { scale: 2, rotation: { rotateVec: (x, y, z) => [-y, x, z] } }
    }
    retreat.paint(env)
    assert.equal(silhouettes.length, 1)
    assert.deepEqual(silhouettes[0].contour[0], [100, 12])
    const [outline] = silhouettes[0].paint.afterStrokes
    assert.equal(new Set(outline.paint.rgb).size, 1)
    assert.ok(outline.paint.alpha < .5)
    retreat.paint({ ...env, projectPoint: ([x, y]) => [x / 10, y / 10] })
    cue.yieldLight(100).layers[0].paint(env)
    assert.equal(silhouettes.length, 1, 'no overlapping or lingering head')
})
test('scrubbing time*35 keeps the same hairline across float32 ink rounding', () => {
    const source = 'fw 279\nwait 1.3\nfw time*35'
    for (let n = 34; n >= 1; n--) {
        const { measure, cue } = preview(source, '35', String(n))
        assert.equal(cue.layers[0].kind, 'retreat-layer', `time*${n}`)
        assert.equal(measure.to[0], 279 + 1.3 * n)
        assert.deepEqual(paint(cue.layers[0]).strokes[0].lines, [[[measure.to[0],-0],[324.5,-0]]])
    }
    const longer = preview(source, '35', '36')
    assert.equal(longer.cue.passage.retreat, null)
})
test('the gap follows lost ink, not just two different endpoints', () => {
    const reverse = preview('fw -100', '-100', '-50', { reducedMotion: true }).cue
    assert.equal(reverse.layers[0].kind, 'retreat-layer')
    assert.deepEqual(paint(reverse.layers[0]).strokes[0].lines, [[[-50,-0],[-100,-0]]])
    assert.equal(reverse.animating(200), false)
    assert.equal(reverse.yieldLight(300), null)
    for (const [code, value] of [['fw 100', '150'], ['fw 100', '-50'], ['jmp 100', '50'], ['fw 100\nfw 60', '50']]) {
        assert.ok(!preview(code, '100', value).cue.layers.some(l => l.kind === 'retreat-layer'), code)
    }
    const corner = preview('fw 100\nrt 90\nfw 20', '100', '50').cue
    assert.equal(corner.layers[0].kind, 'retreat-layer')
    assert.equal(corner.layers[1].tone, 'receding')
    assert.equal(corner.layers[1].segments.length, 1)
})
test('shortening, gliding and turning keep the measured movement alive without restoring old ink', () => {
    const light = gestureLight(null, 100, 30)
    for (const code of ['fw 80', 'jmp 80', 'rt 80']) {
        const { cue, measure } = preview(code, '80', '30', { light })
        const out = cue.yieldLight(300)
        const expected = code.startsWith('fw') ? ['retreat-layer', 'measure-layer', 'head-layer'] : ['measure-layer', 'head-layer']
        assert.deepEqual(out.layers.map(l => l.kind), expected)
        assert.equal(out.layers.at(-1).heads[0], measure.head)
        assert.equal(out.layers.at(-1).envelope.intensity(391), 1)
        if (code.startsWith('jmp')) assert.ok(paint(out.layers[0], 391).strokes[0].dash)
    }
    const still = preview('fw 10', '10', '100', { light, reducedMotion: true })
    assert.equal(still.cue.envelope.intensity(100), 1)
    assert.equal(still.cue.animating(100), false)
    assert.equal(still.cue.yieldLight(360), null)
})

test('pace and width answer on the passage itself without inventing a head or resetting the beat', () => {
    const light = gestureLight(null, 500, 10)
    const { cue, layer } = preview('speed 10\nfw 100', '10', '50', { light })
    assert.equal(paint(layer, 1100).discs.at(-1).center[0], 50)
    assert.equal(cue.yieldLight(1100), null, 'no imaginary travel when playback has no clock')
    let ms = 1000
    const release = cue.yieldLight(1100, () => ms)
    assert.deepEqual(release.layers.map(l => l.kind), ['measure-layer'])
    const wake = paint(release.layers[0], 1100)
    assert.equal(wake.discs.length, 1, 'soft light only, no second bead')
    assert.equal(wake.discs[0].center[0], 50)
    assert.deepEqual(wake.strokes[0].lines, [[[42,-0],[50,-0]]])
    assert.equal(release.animating(1500), false)
    assert.deepEqual(paint(release.layers[0], 4000), wake)
    ms = 2000
    assert.equal(release.active(4100), false)
    const width = preview('bold 2\nfw 100', '2', '4', { light }).cue.yieldLight(1100)
    assert.deepEqual(width.layers.map(l => l.kind), ['measure-layer'])
    assert.equal(paint(width.layers[0], 1191).strokes[0].width, 8)
    assert.equal(paint(width.layers[0], 1800).strokes.length, 0)
})

test('a new speed preserves phase in flight and the remaining rest at the far end', () => {
    const slow = { kind: 'pace', duration: 1000 }, fast = { kind: 'pace', duration: 500 }
    const start = scrubBeat(null, slow, 100)
    assert.equal(scrubBeat(start, fast, 600).startedAt, 350)
    assert.equal(scrubBeat(start, fast, 1200).startedAt, 600)
    assert.equal(scrubBeat(start, null, 700), null)
})

test('sampled pose draws Helios contours for directed and hd reads, while undirected reads stay a quiet glint', () => {
    const sparkOf = source => {
        const result = evaluateCandidate(source, { witness: { terms: true, maxSightings: 4096 } })
        assert.equal(result.status, 'ready')
        for (const row of result.witness.sightings) {
            const sample = row.terms?.find(t => t.facetStep && t.argument)
            if (!sample) continue
            const term = { from: sample.from, to: sample.to, text: source.slice(sample.from, sample.to) }
            return readingSource(result.witness, row, term)?.spark
        }
        assert.fail('no sampled source')
    }
    const directed = sparkOf(oneLook)
    assert.deepEqual(directed.pose, { forward: [1, 0, 0], up: [0, 0, 1], size: 10 })
    assert.ok(Object.isFrozen(directed.pose) && Object.isFrozen(directed.pose.forward))
    const hidden = sparkOf(oneLook.replace('as beacon do\n  speed 100', 'as beacon do\n  hd\n  speed 100'))
    assert.equal(hidden.pose.size, false)

    const paintSpark = (spark, age) => {
        const cue = makeWalkHighlightCue({ spark, receiver: { age: () => age }, reducedMotion: true })
        const layer = cue.layers.find(l => l.measure?.kind === 'spark')
        const strokes = [], discs = [], stars = []
        layer.paint({
            now: 0, view: { height: 600 }, projectPoint: ([x, y]) => [x, -y],
            project: (a, b) => [[a[0], -a[1]], [b[0], -b[1]]],
            sink: {
                strokePolyline: (lines, bands) => strokes.push({ lines, bands }),
                fillDisc: (center, radius, { paint }) => discs.push({ center, radius, alpha: paint.alpha }),
                fillPoly: (contour, style) => stars.push({ contour, style }),
            },
        })
        return { strokes, discs, stars }
    }

    const fresh = paintSpark(directed, 0)
    assert.equal(fresh.stars.length, 1, 'directed read draws one contour')
    assert.equal(fresh.discs.length, 0, 'no glowing point or four-point star')
    assert.equal(fresh.stars[0].contour.length, 8)
    assert.ok(fresh.stars[0].style.fill.radial.a0 > 0, 'softly luminous body')
    const past = paintSpark(directed, 900)
    assert.equal(past.stars.length, 1, 'past position keeps a quiet outline')
    assert.equal(past.stars[0].style.fill.radial.a0, 0, 'body fades from the past outline')
    assert.ok(past.stars[0].style.afterStrokes[0].paint.alpha > 0)
    assert.ok(past.stars[0].style.afterStrokes[0].paint.alpha < fresh.stars[0].style.afterStrokes[0].paint.alpha,
        'past outline is quieter than the fresh rim')
    assert.ok(past.stars[0].style.beforeStrokes[0].width < fresh.stars[0].style.beforeStrokes[0].width,
        'past halo is thinner')

    const hiddenFresh = paintSpark(hidden, 0)
    assert.equal(hiddenFresh.stars.length, 1, 'hd read still draws a momentary contour')
    assert.equal(hiddenFresh.discs.length, 0)
    assert.ok(hiddenFresh.stars[0].contour[0][0] < fresh.stars[0].contour[0][0], 'hidden contour covers less area')
    assert.ok(hiddenFresh.stars[0].style.afterStrokes[0].width < fresh.stars[0].style.afterStrokes[0].width,
        'hidden rim is thinner')
    const hiddenHeld = paintSpark(hidden, 180)
    assert.equal(hiddenHeld.stars.length, 1, 'held age keeps the contour')
    assert.deepEqual(hiddenHeld.stars[0].contour, paintSpark(hidden, 180).stars[0].contour)
    assert.equal(paintSpark(hidden, 400).stars.length, 0, 'hd contour is momentary')

    const undirected = paintSpark({ position: [65, 0, 0], atMs: 1300 }, 0)
    assert.equal(undirected.stars.length, 0, 'no invented direction contour')
    assert.equal(undirected.discs.length, 1, 'only an in-place glint')
    assert.equal(undirected.discs[0].center[0], 65)
    assert.ok(Math.abs(undirected.discs[0].center[1]) < 1e-9)
})
