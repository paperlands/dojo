import { test } from 'node:test'
import assert from 'node:assert/strict'
import { at, buildWorld, drive, fork } from '../laws/harness.mjs'
import { createSeatCueObserver } from '../../../assets/js/turtling/cue_ledger.js'
import { capturePreviousWalkSpecs } from '../../../assets/js/turtling/hand_ghost.js'
import { flowHistoryEpoch } from '../../../assets/js/turtling/epoch.js'
import { indexWalkCursor, resolveSelection } from '../../../assets/js/hooks/shell/walk-cursor.js'

const source = { docId: 'seams', sourceRev: 1 }
const intervals = epoch => epoch.runs.map(r => [r.t0, r.t1])
const options = [{}, { trace: false }, { traceMax: 2 }]

function play(code, opts = {}, host = null) {
    const s = buildWorld({ clock: () => 0, breathEvery: 0, trace: true, strokeMax: 512, ...opts })
    const tick = t => {
        s.tick(t)
        for (const f of s.registry.values()) f.channel.drain()
        assert.deepEqual(s.errors, [])
    }
    if (host) {
        s.hotSwapChild('host', fork('host', host))
        tick(0)
        tick(0)
        code = `def attach receiver do\n as receiver do\n  ${code.replaceAll('\n', '\n  ')}\n end\nend\nattach A`
    }
    const spec = fork('seat', code)
    const frame = s.hotSwapChild('seat', { ...spec, source }, { deferStart: true })
    tick(0)
    const target = host ? s.installationsOf(frame)[0].receiver : frame
    const past = tMs => capturePreviousWalkSpecs(s, { tMs }).find(p => p.epoch.timed)
    const observe = (line = null) => createSeatCueObserver(s, 'seat', source, {
        ...(line ? resolveSelection(indexWalkCursor(spec.code.ast), line) : { whole: true }), topology: true,
    })
    return { s, frame, target, tick, past, observe }
}

test('a live cue follows the observed position without advancing or truncating the flight', () => {
    const { tick, s, observe, frame } = play('speed 10\nfw 10')
    tick(800)
    const flight = frame.inFlight, observer = observe()
    const tip = at => observer.read({ at }).segments.at(-1).to[0]
    assert.deepEqual([tip(), tip(300), tip(600), tip()], [8, 3, 6, 8])
    assert.equal(s.lastTickTime, 800)
    assert.equal(frame.inFlight, flight)
})
test('a lift on either side of a timed turn survives settlement independently of trace retention', () => {
    for (const opts of options) for (const first of [true, false]) {
        const body = first ? 'jmp 0\nrt 90' : 'rt 90\njmp 0'
        const w = play(`speed 10\nturnSpeed 90\nfw 10\n${body}\nfw 10`, opts)
        w.tick(1500)
        assert.deepEqual(intervals(w.past(1500).epoch), first ? [[0,1],[1,1.5]] : [[0,1.5]])
        w.tick(2500)
        const seam = first ? 1 : 2
        assert.deepEqual(intervals(w.past(2500).epoch), [[0,seam],[seam,2.5]])
        w.tick(3000)
        assert.deepEqual(intervals(flowHistoryEpoch(w.frame._flowHistory)), [[0,seam],[seam,3]])
    }
})

test('a clock reading can name two sides of an omitted step, even below the display tolerance', () => {
    for (const opts of options) {
        const w = play('speed 10\nfw 10\nspeed\njmp 0.0005\nspeed 10\nfw 10', opts)
        w.tick(3000)
        w.s.ghosts.add(w.past(3000))
        const [{ samples }] = w.s.ghosts.sampleSpan(0, 3000)
        assert.deepEqual(samples.filter(p => p.tMs === 1000).map(p => [p.reading.position[0], p.breakBefore]),
            [[10, false],[10.0005, true]])
    }
})

test('only an omitted trip or lift separates timed legs; a timed glide and a stationary step do not', () => {
    for (const opts of options) for (const [middle, runs] of [['speed\nfw 2\nfw -2', 2], ['jmp 0', 2], ['fw 0', 1], ['jmp 1', 1], ['wait 0.1', 1]]) {
        const w = play(`speed 10\nfw 10\n${middle}\nspeed 10\nfw 10`, opts)
        w.tick(3500)
        assert.equal(w.past(3500).epoch.runs.length, runs, middle)
    }
})

function shape(cue) {
    return { breaks: cue.segments.map(e => e.breakBefore), heads: cue.heads.map(h => h.position[0]) }
}

test('the live departure meets the retained endpoint in sheet precision before world projection', () => {
    const d = 1000.001
    for (const offset of [0, 0.3333]) {
        const w = play(`speed ${d}\nfw ${d}\nfw ${d}`, {}, offset ? `jmp ${offset}\nlet A` : null)
        const all = w.observe()
        for (const t of [0, 1000, 1000, 1500]) w.tick(t)
        const [first, tip] = all.read().segments
        assert.equal(first.to[0], Math.fround(d) + offset)
        assert.deepEqual(tip.from, first.to)
        assert.equal(tip.breakBefore, false)
        w.s.cutEpochAt(w.target, 1500, { continue: true })
        assert.deepEqual(all.read().segments[1].from, tip.from)
    }
})

test('the selected tip has the same predecessor before and after a cut, including a real lift', () => {
    for (const middle of ['bold 1', 'jmp 0', 'rt 0']) {
        const w = play(`speed 10\nfw 10\n${middle}\nfw 10`)
        const all = w.observe(), only = w.observe(4)
        w.tick(1500)
        const lift = middle === 'jmp 0'
        const expected = { breaks: [true, lift], heads: lift ? [10, 15] : [15] }
        for (const cut of [false, true]) {
            if (cut) w.s.cutEpochAt(w.frame, 1500, { continue: true })
            assert.deepEqual(shape(all.read()), expected, middle)
            assert.deepEqual(shape(only.read()), { breaks: [true], heads: [15] })
            assert.deepEqual(shape(all.read({ includeSegments: false })).heads, expected.heads)
        }
    }
})

test('a live turn updates an arrival and a live glide replaces it without adding a stroke', () => {
    for (const command of ['rt 90', 'jmp 10']) {
        const w = play(`speed 10\nturnSpeed 90\nfw 10\n${command}`)
        const all = w.observe(), single = w.observe(4)
        w.tick(1500)
        const before = shape(all.read()), focused = shape(single.read())
        assert.deepEqual(before, { breaks: [true], heads: [command === 'rt 90' ? 10 : 15] })
        w.s.cutEpochAt(w.frame, 1500, { continue: true })
        assert.deepEqual(shape(all.read()), before)
        assert.deepEqual(shape(single.read()), focused)
    }
})

test('refreshing an unchanged installation does not spend a fourth trace place or start a second stroke', () => {
    for (const middle of ['yield', 'wait 0', 'wait 1']) {
        const w = play(`fw 10\n${middle}\nfw 10`, { traceMax: 3, capacity: 1, strokeMax: 2 }, 'let A')
        drive(w.s)
        const [{ frame: writer }] = w.s.installationsOf(w.frame)
        const trace = writer.actorState.traceBuilder
        assert.equal(trace.truncatedAtTail, false, middle)
        assert.deepEqual(trace.materializeRuns(), [[[0,0,0],[10,0,0],[20,0,0]]])
        assert.deepEqual(shape(w.observe().read()), { breaks: [true, false], heads: [20] })
    }
})

test('after a cut the installed writer distinguishes an excursion and return from an unrelated motion', () => {
    for (const edits of [[], ['A0'], ['B7'], ['A7', 'A0']]) {
        const w = play('speed 10\nfw 20', {}, 'let A\nlet B')
        const { s, target } = w
        const [{ frame: writer }] = s.installationsOf(w.frame)
        w.tick(1000)
        const original = target.inFlight.interval, release = s.defer(writer)
        s.cutEpochAt(target, 1000, { continue: true })
        for (const [who, dy] of edits) {
            const f = target.parent.children.get(who)
            assert.equal(s.requestMotion(f, at(10, Number(dy)), s.motionRevision, 'world', { drag: true }).kind, 'accept')
        }
        release({ armed: false })
        w.tick(1000)
        if (!target.inFlight) w.tick(1000)
        const interrupted = edits.length === 2
        assert.equal(target.inFlight.interval === original, !interrupted)
        w.tick(1500)
        assert.deepEqual(shape(w.observe().read()), { breaks: [true, interrupted], heads: interrupted ? [10,15] : [15] })
        w.tick(2000)
        assert.equal(writer.actorState.traceBuilder.materializeRuns().length, interrupted ? 2 : 1)
        assert.equal(flowHistoryEpoch(target._flowHistory).runs.length, interrupted ? 2 : 1)
    }
})

test('a carried receiver remembers an excursion but not a stationary parent waking up', () => {
    for (const [trip, interrupted] of [['wait 0.25\n  wait 0.25', false], ['fw 5\n  fw -5', true], ['speed 20\n  fw 5\n  fw -5', true]]) {
        const w = play('speed 10\nfw 10\nwait 1\nfw 10', { capacity: 1, strokeMax: 2 }, `as carrier do
  as A do
  end
  let ink = trace A world
  wait 1
  ${trip}
end`)
        for (const t of [0, 1000, 1100, 1250, 1500, 1750, 2000, 3000, 4000]) w.tick(t)
        const [{ frame: writer }] = w.s.installationsOf(w.frame)
        const [pencil] = w.target.plots
        const xs = runs => runs.map(r => r.map(p => p[0]))
        assert.deepEqual(xs(pencil.read().runs), interrupted ? [[0,10,15,10,20]] : [[0,10,20]], trip)
        assert.deepEqual(xs(writer.actorState.traceBuilder.materializeRuns()), interrupted ? [[0,10],[10,20]] : [[0,10,20]], trip)
    }
})
