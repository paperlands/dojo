import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createWalkPreview } from '../../../assets/js/hooks/shell/walk-preview.js'
import { findScrubTargetAt } from '../../../assets/js/editor/numeric-scrubber.js'
import { createSourceSnapshot, applyCheckedSplice } from '../../../assets/js/turtling/trial_reading.js'
import { makeChangeFlashCue, makeProposalCue } from '../../../assets/js/turtling/play_cue_paint.js'
import { gestureLight } from '../../../assets/js/turtling/cue_light.js'
import { scrubBeat } from '../../../assets/js/turtling/measure_cue.js'

function preview(source, needle, insert, { occurrence = 0, ambients = [], reducedMotion = false, light = null } = {}) {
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
    const cue = makeProposalCue({ ...result, scrubbing: true, light, startedAt: 100, immediate: true, reducedMotion })
    const layer = cue.layers.find(l => l.kind === 'measure-layer')
    assert.equal(layer?.measure ?? null, result.measure ?? null)
    return { cue, layer, measure: layer?.measure }
}

function paint(layer, now = 100, point = ([x, y]) => [x, -y]) {
    const strokes = [], discs = []
    layer.paint({ now, projectPoint: point, project: (a, b) => point(a) && point(b) ? [point(a), point(b)] : null,
        sink: {
            strokePolyline: (lines, bands, opts) => strokes.push({ lines, width: bands[0].width, alpha: bands[0].paint.alpha, dash: opts?.dash }),
            fillDisc: (center, radius) => discs.push({ center, radius }),
        },
    })
    return { strokes, discs }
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

test('scrubbing a recurrence shows the whole candidate, not a guide at every turn', () => {
    const source = 'fn angle\nloop 500 do\n  fw 1\n  rt angle\n  fn angle angle+38\nend'
    const { cue } = preview(source, '38', '43')
    assert.equal(cue.turns.length, 500, 'the reading still knows every turn')
    assert.equal(cue.turns[1].axial.degrees, -43)
    assert.deepEqual(cue.layers.map(l => l.tone), ['receding', 'continuation'])
    const [prior, candidate] = cue.layers
    assert.equal(prior.segments, cue.coverage.removed)
    assert.equal(candidate.segments, cue.segments)
    const ink = paint(candidate).strokes[0]
    assert.equal(ink.dash, undefined)
    assert.equal(ink.lines.length, 500, 'one-pixel steps together make the visible form')
    assert.ok(paint(prior).strokes.length)
    assert.equal(cue.snapshotForExhale(200).turns, undefined)
    const release = cue.yieldLight(300)
    assert.ok(cue.coversVisits && release.coversVisits)
    assert.deepEqual(release.layers.map(l => l.tone), ['kindle'])
    assert.equal(release.layers[0].segments, cue.coverage.added)
    assert.ok(paint(release.layers[0], 340).strokes.length)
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
    assert.equal(cue.focusLight(360), fast.intensity(360))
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
    assert.equal(ink.segments, cue.coverage.added)
    assert.equal(ink.tone, 'kindle')
    assert.equal(head.tone, 'kindle')
    assert.deepEqual(head.heads, [layer.measure.head])
    assert.equal(guide.aim, null)
    assert.equal(ink.envelope, head.envelope)
    assert.equal(out.focusLight, head.envelope.intensity)
    assert.equal(out.focusLight(360), cue.focusLight(360))
    assert.deepEqual(paint(guide, 360), paint(layer, 360))
    assert.ok(out.focusLight(400) > out.focusLight(360))
    assert.equal(out.focusLight(451), 1)
    for (const t of [451, 640, 920, 1060]) assert.equal(out.focusLight(t), tab.layers[0].envelope.intensity(t))
    assert.equal(out.animating(1060), false)
    assert.equal(out.active(1060), false)
    assert.equal(out.focusLight(1060), 0)
    assert.deepEqual(paint(guide, 1060), { strokes: [], discs: [] })
})

test('shortening, gliding and turning keep the measured movement alive without restoring old ink', () => {
    const light = gestureLight(null, 100, 30)
    for (const code of ['fw 80', 'jmp 80', 'rt 80']) {
        const { cue, measure } = preview(code, '80', '30', { light })
        const out = cue.yieldLight(300)
        assert.deepEqual(out.layers.map(l => l.kind), ['measure-layer', 'head-layer'])
        assert.equal(out.layers[1].heads[0], measure.head)
        assert.equal(out.focusLight(391), 1)
        if (code.startsWith('jmp')) assert.ok(paint(out.layers[0], 391).strokes[0].dash)
    }
    const still = preview('fw 10', '10', '100', { light, reducedMotion: true })
    assert.equal(still.cue.focusLight(100), 1)
    assert.equal(still.cue.animating(100), false)
    assert.equal(still.cue.yieldLight(360), null)
})

test('pace and width answer on the passage itself without inventing a head or resetting the beat', () => {
    const light = gestureLight(null, 500, 10)
    const { cue, layer } = preview('speed 10\nfw 100', '10', '50', { light })
    assert.equal(paint(layer, 1100).discs.at(-1).center[0], 50)
    const release = cue.yieldLight(1100)
    assert.equal(paint(release.layers[0], 1100).discs.at(-1).center[0], 50)
    assert.equal(release.animating(1500), true)
    assert.equal(release.animating(1800), false)
    const width = preview('bold 2\nfw 100', '2', '4', { light }).cue.yieldLight(1100)
    assert.deepEqual(width.layers.map(l => l.kind), ['measure-layer'])
    assert.equal(paint(width.layers[0], 1191).strokes[0].width, 8)
    assert.equal(width.focusLight(1191), 1)
})

test('a new speed preserves phase in flight and the remaining rest at the far end', () => {
    const slow = { kind: 'pace', duration: 1000 }, fast = { kind: 'pace', duration: 500 }
    const start = scrubBeat(null, slow, 100)
    assert.equal(scrubBeat(start, fast, 600).startedAt, 350)
    assert.equal(scrubBeat(start, fast, 1200).startedAt, 600)
    assert.equal(scrubBeat(start, null, 700), null)
})
