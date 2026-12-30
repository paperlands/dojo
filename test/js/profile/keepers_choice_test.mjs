import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { walk } from '../laws/walk.mjs'
import { startObservatory } from '../../../assets/js/turtling/profile/observatory.js'
import { complete, discern } from './inquiry.mjs'
import { quantities } from './quantities.mjs'

const paper = readFileSync(new URL('../../../scripts/play/rungs/the-keepers-choice.plang', import.meta.url), 'utf8')

function play({ model = 0, rival = 3, spokes = 12, extra = 1, anchor = 75, world = 3, score = paper, step = Infinity } = {}) {
    const settings = { model, rival, spokes, extra, anchor, world }
    const source = score.replace(/fn (model|rival|spokes|extra|anchor|world) \d+/g, (_, k) => 'fn ' + k + ' ' + settings[k])
    const log = [], draws = []
    const { s, advance } = walk(source, { trace: true, onShout: (who, key, v) => {
        if (key === 'draw') draws.push(Number(v))
        else log.push([who, key, Number(v)])
    } })
    const observe = startObservatory({ scheduler: s })
    const ink = (...names) => s.readPlace(['host', ...names], 'path').value.runs
    let choice = 125 * (spokes + 1)
    try {
        for (let t = step; t < choice; t += step) advance(t)
        advance(choice - 1)
        assert.deepEqual(log, [])
        assert.equal(s.readScalar('bearing').kind, 'missing')
        assert.deepEqual(draws, [spokes])
        advance(choice)
        if (draws.length === 2) {
            assert.deepEqual(draws, [spokes, spokes + extra])
            assert.deepEqual(log, [])
            choice += 125 * (spokes + extra + 1)
            advance(choice - 1)
            assert.deepEqual(log, [])
            advance(choice)
        }
        const contrast = s.readScalar('contrast').value
        if (contrast === 0) {
            advance(choice + 4000)
            assert.deepEqual(log, [['host','save',1]])
            assert.equal(s.readScalar('bearing').kind, 'missing')
            return { saved: true, draws }
        }
        const prediction = quantities(s, ['bearing', 'predictedA', 'predictedB', 'contrast'])
        const angle = Number(s.readScalar('bearing').value)
        const promise = { prediction, draws, lines: ink('ruler'), pointer: ink(), log: log.slice() }
        assert.deepEqual(log, [['host','commit',angle]])
        advance(choice + 999)
        assert.deepEqual(log, promise.log)
        advance(choice + 1000)
        assert.deepEqual(log[1], ['host','ask',angle])
        advance(choice + 1999)
        assert.equal(log.length, 2)
        advance(choice + 2000)
        assert.deepEqual(quantities(s, ['bearing', 'predictedA', 'predictedB', 'contrast']), prediction)
        assert.deepEqual(log.slice(2).map(([who, key]) => [who,key]), [
            ['water','answer'], ['judge','first'], ['judge','second'],
        ])
        advance(choice + 4000)
        assert.equal(log.length, 5)
        return { promise, angle, contrast, reading: log[2][2], fits: log.slice(3).map(row => row[2]) }
    } finally {
        complete(observe.read())
        observe.stop()
    }
}

test('the drawing and commitment are identical before a single reading distinguishes the rivals', () => {
    const rows = [0, 3, 1].map(world => {
        const { promise, angle, reading, fits } = play({ world })
        assert.equal(angle, 135)
        assert.deepEqual(promise.prediction, { bearing: '135', predictedA: '1000', predictedB: '-1000', contrast: '2000' })
        assert.deepEqual(fits, [Number(world === 0), Number(world === 3)])
        assert.ok(Math.abs(reading - ({ 0: 1000, 3: -1000, 1: 500 })[world]) < 1e-8)
        return { label: String(world), seen: { promise, reading }, answers: { world } }
    })
    for (const row of rows) assert.deepEqual(row.seen.promise, rows[0].seen.promise)
    const study = discern(rows, ['promise'], 'world')
    assert.equal(study.conflicts, 3)
    assert.deepEqual(study.additions, ['reading'])
})

test('vary the rival, grid and orientation; each stroke connects the two predictions, first longest wins', () => {
    for (const [rival, spokes, anchor] of [[1,12,75], [3,12,75], [3,12,56], [2,7,331], [4,13,17]]) {
        const { promise, angle, contrast } = play({ rival, spokes, anchor, world: rival, step: 113 })
        const rad = Math.PI/180
        const distances = Array.from({ length: spokes }, (_, i) => {
            const u = 2*Math.PI*i/spokes
            const d = 1000*Math.cos(6*u)
            const e = d*Math.cos(rival*u)
            const [start, end] = promise.lines[i]
            assert.ok(Math.abs(Math.hypot(...start) - (65+d/40)) < 1e-8)
            assert.ok(Math.abs(Math.hypot(...end) - (65+e/40)) < 1e-8)
            return Math.abs(d-e)
        })
        const best = Math.max(...distances)
        const index = distances.findIndex(d => best-d < 1e-7)
        const expected = (anchor+index*360/spokes)%360
        assert.ok(Math.abs(contrast-best) < 1e-7)
        assert.ok(Math.abs(angle-expected) < 1e-7)
        const [[x,y]] = promise.pointer.at(-1)
        assert.ok(Math.hypot(x-12*Math.cos(expected*rad), y-12*Math.sin(expected*rad)) < 1e-7)
    }
    assert.equal(play({ rival: 1 }).angle, 255)
    assert.deepEqual(play({ step: 125 }), play())
})

test('change only what the ruler writes: the next tied question takes precedence', () => {
    const score = paper.replace('goto red(ray)', 'when count!=2 do\n      goto red(ray)\n    end')
    const cut = play({ score })
    assert.equal(cut.angle, 255)
    assert.ok(Math.abs(cut.contrast-2000) < 1e-7)
    assert.deepEqual(cut.fits, [0,1])
})

test('the keeper changes the dial before spending his question; a finer grid can still be blind', () => {
    const pair = { model: 3, rival: 9 }
    for (const extra of [0, 12]) {
        const held = play({ ...pair, extra })
        assert.ok(held.saved)
        assert.deepEqual(held.draws, extra ? [12,24] : [12])
    }
    const a = play({ ...pair, world: 3 })
    const b = play({ ...pair, world: 9, step: 137 })
    assert.deepEqual(a.promise, b.promise)
    assert.deepEqual(a.promise.draws, [12,13])
    assert.ok(Math.abs(a.angle - (75 + 3*360/13)) < 1e-8)
    assert.deepEqual(a.fits, [1,0])
    assert.deepEqual(b.fits, [0,1])
    assert.ok(play({ rival: 0 }).saved)
    assert.ok(play({ spokes: 3, extra: 0 }).saved)
})

test('the water itself refuses a second measurement after the answer has landed', () => {
    const score = paper.replace('shout "ask" pick', 'shout "ask" pick\n  wait 2\n  shout "ask" 195')
    const log = []
    const { advance } = walk(score, { trace: true, onShout: (_, key, v) => {
        if (key === 'ask' || key === 'answer') log.push([key, Number(v)])
    } })
    for (let time = 125; time <= 6000; time += 125) advance(time)
    assert.deepEqual(log, [['ask',135], ['answer',-1000], ['ask',195]])
})

test('fitting one reading need not establish which river supplied it', () => {
    const same = play({ world: 3 })
    const impostor = play({ world: 9 })
    assert.deepEqual(same, impostor)
    const otherDial = play({ world: 9, spokes: 13 })
    assert.deepEqual(otherDial.fits, [0,0])
})
