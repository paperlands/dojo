import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHandPreview } from '../../../assets/js/turtling/hand_preview.js'
import { evaluateCandidate } from '../../../assets/js/turtling/detached_eval.js'
import { makeProposalCue } from '../../../assets/js/turtling/play_cue_paint.js'
import { at, buildWorld, drive, fork, settleThrough } from '../laws/harness.mjs'

const eye = readFileSync(new URL('../../../scripts/play/shapes/shut-eye.plang', import.meta.url), 'utf8')
const stroke = `jmp 76
let B
home
color coral
def stroke p do
  goto p
end
let ink = stroke B`

function grab(source) {
    const scheduler = buildWorld({ trace: true, capacity: 8192, clock: () => 0 })
    const seat = scheduler.hotSwapChild('host', {
        ...fork('host', source), source: { docId: 'test', sourceRev: 1 },
    }, { deferStart: true })
    drive(scheduler)
    assert.deepEqual(scheduler.errors, [])
    const point = seat.children.get('B')
    const close = scheduler.defer(point)
    scheduler.cutEpochAt(point, 0)
    let shown = null, current = true, time = 0
    const tasks = new Set(), turns = []
    const queue = kind => fn => {
        turns.push(kind)
        tasks.add(fn)
        return () => tasks.delete(fn)
    }
    const preview = createHandPreview({
        scheduler, current: () => current,
        clock: () => time += 5,
        beforeDraw: queue('draw'), schedule: queue('timer'),
        publish: cue => { shown = cue },
    })
    const advance = () => {
        assert.equal(tasks.size, 1)
        const [task] = tasks
        tasks.delete(task)
        task()
    }
    return {
        scheduler, tasks, turns, advance,
        get shown() { return shown },
        move(x, y) {
            assert.equal(scheduler.requestMotion(point, at(x, y), scheduler.motionRevision).kind, 'accept')
            preview.move(point)
            assert.ok(settleThrough(scheduler, 0).settled)
        },
        finish() {
            for (let i = 0; tasks.size && i < 500; i++) advance()
            assert.equal(tasks.size, 0)
            return shown
        },
        retire() { current = false },
        release(land) {
            preview.clear(land)
            close()
            drive(scheduler)
        },
        runs: name => scheduler.readPlace(['host', name], 'path').value.runs,
    }
}

test('hand ink follows the latest accepted action without executing the live figure', () => {
    const w = grab(stroke)
    w.move(8, 0)
    w.move(18, 0)
    const cue = w.finish()
    assert.equal(cue.kind, 'hand-proposal')
    assert.deepEqual(cue.segments, [{ from: [76,0,0], to: [94,0,0], color: 'coral', thickness: 2 }])
    assert.deepEqual(w.runs('ink')[0].at(-1), [76,0,0])
    assert.ok(w.scheduler.readouts.hasPending())
    assert.equal(w.scheduler.readouts.stats().builds, 0)
    w.release(true)
    assert.equal(w.scheduler.readouts.stats().builds, 1)
    assert.deepEqual(w.runs('ink')[0].at(-1), [94,0,0])
    assert.equal(w.shown.layers[0].tone, 'wet')
    assert.ok(!w.shown.active(1e6))
})

test('the hoop stays quiet; the proposed stitches agree with release, with both coordinates changed', () => {
    const w = grab(eye)
    w.move(-30, 20)
    w.advance()
    assert.ok(w.shown?.partial)
    assert.ok(w.shown.segments.length < 193)
    const sketch = w.shown
    assert.deepEqual(sketch.layers.map(layer => layer.tone), ['receding', 'wet'])
    assert.equal(sketch.removed.length, 0)
    assert.ok(sketch.segments.some(s => s.from[1] < -12))
    assert.ok(sketch.segments.some(s => s.from[1] > 12))
    assert.equal(w.shown.yieldLight(100), null)
    w.move(-18, 15)
    const cue = w.finish()
    assert.ok(cue.segments.length > 100)
    assert.ok(cue.segments.every(s => s.color === 'teal'))
    assert.ok(cue.removed.length > 100)
    assert.deepEqual(w.runs('lace')[0][0], [88,0,0])
    w.release(true)
    const runs = w.runs('lace')
    assert.equal(runs.length, cue.segments.length)
    for (const [i, [a, b]] of runs.entries()) {
        const { from, to } = cue.segments[i]
        assert.ok(a.every((v,j) => Math.abs(v-from[j]) < 1e-4))
        assert.ok(b.every((v,j) => Math.abs(v-to[j]) < 1e-4))
    }
})

const comb = `hide
jmp 76
let B
home
fn rail(t) (t,0,0)
let line = path(rail,steps(0..256,256))
def comb teeth top do
  loop q in teeth do
    jmpto q
    goto q.x top.x 0
  end
end
let ink = comb line B`

test('the first draw spans an open path; only a surviving revision can refine in the background', () => {
    const w = grab(comb)
    w.move(-10, 0)
    w.advance()
    const first = w.shown.segments
    assert.ok(first.length < 257)
    assert.ok(first[0].from[0] < 10 && first.at(-1).from[0] > 240)
    assert.ok(first.every(s => s.from[0] === s.to[0] && s.to[1] === 66))
    assert.deepEqual(w.turns, ['draw', 'draw'])
    w.advance()
    assert.equal(w.turns.at(-1), 'timer')
    w.move(-18, 0)
    assert.equal(w.turns.at(-1), 'draw')
    assert.equal(w.tasks.size, 1)
    w.advance()
    assert.ok(w.shown.segments.every(s => s.to[1] === 58))
    assert.equal(w.turns.at(-1), 'draw')
    const sample = w.shown.segments
    w.finish()
    w.release(true)
    const runs = w.runs('ink')
    assert.equal(runs.length, 257)
    assert.ok(runs.every(([a],i) => a[0] === i))
    for (const { from, to } of sample) assert.deepEqual(runs[from[0]], [from, to])
})

test('an evenly spaced comb gets more attention where neighbouring teeth diverge', () => {
    const w = grab(comb.replace('top.x 0', '(top.x+q.x^4/1000000) 0'))
    w.move(10, 0)
    w.advance()
    const sketch = w.shown
    const starts = sketch.segments.map(s => s.from[0])
    assert.equal(starts[0], 0)
    assert.equal(starts.at(-1), 256)
    assert.ok(starts.every((x, i) => !i || x > starts[i-1]))
    assert.ok(starts.filter(x => x >= 192).length > starts.length / 2)
    assert.equal(sketch.yieldLight(100), null)
    w.release(true)
    assert.equal(w.shown, null)
    assert.equal(w.tasks.size, 0)
})

test('an order-sensitive walk never borrows visits from the far end', () => {
    for (const [start, stroke] of [
        ['', 'goto q.x top.x 0'],
        ['jmpto q', 'goto q.x (top.x+count) 0'],
        ['jmpto q', 'goto q.x later(top.x+count) 0'],
        ['jmpto q.x 0', 'goto q.x top.x q.x'],
        ['when q.start do\n      jmpto q\n    end', 'goto q.x top.x 0'],
    ]) {
        const source = comb.replace('def comb', 'fn later(h) h+1\ndef comb')
            .replace('jmpto q\n    goto q.x top.x 0', start + '\n    ' + stroke)
        const w = grab(source)
        w.move(8, 0)
        w.advance()
        assert.ok(w.shown?.partial, stroke)
        assert.ok(w.shown.segments.every(s => s.to[0] < 160), stroke)
        assert.equal(w.shown.layers.length, 1)
        w.release(false)
    }
})

test('retired inputs, cancellation and returning home leave no prospective paint', () => {
    const w = grab(stroke)
    w.move(22, 10)
    assert.ok(w.finish())
    w.move(0, 0)
    assert.equal(w.finish(), null)
    w.move(32, 10)
    w.retire()
    assert.equal(w.finish(), null)
    w.release(false)
    const next = grab(stroke)
    next.move(-8, 5)
    next.release(false)
    assert.equal(next.tasks.size, 0)
    assert.equal(next.shown, null)
})

test('rehearse the held question, including lexical bindings and explicit arguments', () => {
    for (const [height, expected] of [['d', 76], ['height(0)', 76], ['p.x', 94], ['h', 94]]) {
        const extra = height === 'h'
        const w = grab(`jmp 76
let B
home
let d = B.x
fn height(k) d+k
def stroke p${extra ? ' h' : ''} do
  goto p
  lt 90
  fw ${height}
end
let ink = stroke B${extra ? ' d' : ''}`)
        w.move(18, 0)
        const tip = w.finish().segments.at(-1).to
        assert.deepEqual(tip, [94, expected, 0], height)
        w.release(true)
        assert.deepEqual(w.runs('ink')[0].at(-1), tip)
    }
})

test('bystanders cannot delay or mask a stroke, even on the very same line', () => {
    const w = grab(stroke + `
as other do
  color coral
  fw 94
  wait 1
  loop 800 do
    jmp random
  end
end`)
    w.move(18, 0)
    w.advance()
    assert.deepEqual(w.shown.segments[0].to, [94, 0, 0])
    w.release(false)
})

test('same endpoints with new pressure are still wet', () => {
    const w = grab(stroke.replace('goto p', 'bold p.x/10\n  fw 50'))
    w.move(18, 0)
    const cue = w.finish()
    assert.equal(cue.segments[0].thickness, 18.8)
    assert.equal(cue.removed[0].thickness, 15.2)
    w.release(false)
})

test('a new revision cannot land a previously shown figure', () => {
    const w = grab('jmpto 0 50\nlet C\nhome\n' + stroke.replace('stroke p', 'stroke p q')
        .replace('goto p', 'goto p\n  goto q').replace('stroke B', 'stroke B C'))
    w.move(18, 0)
    assert.ok(w.finish())
    const s = w.scheduler
    const c = s.root.children.get('host').children.get('C')
    assert.equal(s.requestMotion(c, at(20,0), s.motionRevision).kind, 'accept')
    settleThrough(s, 0)
    w.release(true)
    assert.equal(w.shown, null)
    assert.deepEqual(w.runs('ink')[0].at(-1), [20,50,0])
})

test('two strokes on alternate visits do not make one stroke per visit', () => {
    function sample(height) {
        const source = comb.replace('0..256,256', '0..127,127')
            .replace('jmpto q\n    goto q.x top.x 0', `when cos(180*q.x) > 0 do
      jmpto q
      goto q.x top.x 0
      goto (q.x+1) (${height}) 0
    end`)
        const w = grab(source)
        const prior = w.runs('ink')
        assert.equal(prior.length, 64)
        assert.ok(prior.every(run => run.length === 3))
        w.move(10, 0)
        w.advance()
        const sketch = w.shown
        assert.ok(sketch.partial)
        const starts = sketch.segments.filter(s => s.from[1] === 0).map(s => s.from[0])
        assert.ok(starts.length > 1)
        w.release(false)
        return starts
    }
    assert.deepEqual(sample('top.x'), sample('top.x+q.x^3/100'))
})

test('no future or random stroke is invented for a deferred walk', () => {
    for (const line of ['wait 1', 'fw random']) {
        const w = grab(stroke.replace('  goto p', '  ' + line + '\n  goto p'))
        w.move(5, 10)
        assert.equal(w.finish(), null)
        w.release(false)
    }
})

test('wet ink preserves distinct pigments, pen widths and the gap between strokes', () => {
    const { cue } = evaluateCandidate('color rgb(32,128,128)\nfw 40\njmp 10\ncolor rgb(224,112,80)\nbold 2\nfw 30')
    const sample = makeProposalCue({ cue, scrubbing: true, immediate: true })
    const strokes = []
    sample.paint({
        now: 0, project: (a, b) => [a.slice(0,2), b.slice(0,2)],
        sink: { strokePolyline(runs, bands, options) { strokes.push({ runs, bands, options }) } },
    })
    assert.equal(sample.tone, 'wet')
    assert.equal(strokes.length, 2)
    assert.deepEqual(strokes.map(s => s.runs), [[[[0,0],[40,0]]], [[[50,0],[80,0]]]])
    assert.deepEqual(strokes.map(s => s.bands[1].paint.rgb), [[32,128,128],[224,112,80]])
    assert.ok(strokes[0].bands[1].width < strokes[1].bands[1].width)
    assert.ok(strokes.every(s => !s.options?.dash && s.bands.at(-1).paint.linear))
})
