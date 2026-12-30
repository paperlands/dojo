import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { buildWorld, fork } from '../laws/harness.mjs'
import { settle } from '../laws/walk.mjs'
import { startObservatory } from '../../../assets/js/turtling/profile/observatory.js'
import { complete, cross, differentiate } from './inquiry.mjs'

const rung = name => readFileSync(new URL('../../../scripts/play/rungs/the-keepers-' + name + '.plang', import.meta.url), 'utf8')
const wager = rung('wager')
const bearing = ([x, y], origin) => (360 + Math.round(Math.atan2(y, x - origin) * 180 / Math.PI)) % 360

function play({ lesson = 0, river = 1, hops = 1, score = wager } = {}) {
    const source = score.replace('lesson 0', 'lesson ' + lesson).replace('river 1', 'river ' + river)
        .replace('hops 1', 'hops ' + hops)
    const log = []
    const s = buildWorld({ clock: () => 0, trace: true, capacity: 512,
        onShout: (_, key, value) => {
            const number = Number(value)
            assert.ok(Number.isFinite(number))
            log.push([key, number])
        } })
    const obs = startObservatory({ scheduler: s })
    const at = time => {
        const cut = settle(s, time)
        assert.deepEqual(cut.errors, [])
        assert.ok(cut.settled)
    }
    const ink = (...path) => s.readPlace(['host', ...path], 'path').value.runs
    const messages = key => log.filter(([name]) => name === key).map(([, value]) => value)
    const read = key => s.readScalar(key).value
    try {
        s.hotSwapChild('host', fork('host', source), { deferStart: true })
        const commits = []
        for (let time = 0; time <= 5250; time += 125) {
            at(time)
            if (messages('predict').length === commits.length) continue
            const fresh = commits.length === 1
            const angle = messages('predict').at(-1)
            assert.equal(bearing(ink().at(-1)[0], fresh ? 78 : -78), angle)
            assert.equal(messages('read').length, commits.length)
            const hidden = fresh ? ['result', 'reveal'] : ['learned']
            for (const key of hidden) assert.equal(s.readScalar(key).kind, 'missing')
            commits.push({ time, angle, before: log.slice(), strokes: ink(), gold: ink('pencil') })
            time += 1000
            at(time - 1)
            assert.equal(messages('read').length, commits.length - 1)
            for (const key of hidden) assert.equal(s.readScalar(key).kind, 'missing')
            at(time)
            assert.equal(messages('read').length, commits.length)
            for (const key of hidden) assert.equal(s.readScalar(key).kind, 'value')
        }
        complete(obs.read())
        return { commits, log, spacing: read('spacing'), forecast: read('forecast'), result: read('result'),
            tries: messages('try'), marks: messages('remember'), checks: messages('read') }
    } finally {
        obs.stop()
    }
}

test('the two remembered strokes, not their requested bearings, set the next question', () => {
    for (const lesson of [0, 1]) {
        const { commits, spacing, marks, tries, checks, forecast } = play({ lesson })
        assert.deepEqual(tries, lesson ? [15,45,75,105,135,165] : [15,45,75,105])
        assert.deepEqual(marks, lesson ? [45,165] : [45,105])
        assert.deepEqual(commits[0].gold.map(([p]) => bearing(p, -78)), marks)
        assert.equal(spacing, lesson ? 120 : 60)
        assert.deepEqual(commits.map(c => c.angle), lesson ? [285,195] : [165,135])
        assert.equal(forecast, commits[1].angle)
        assert.ok(!tries.includes(commits[0].angle))
        assert.equal(checks[0], 1000)
    }
    const parked = play({ score: wager.replace('stroke -78 a 36 66', 'stroke -78 a 36 66\n  jmpto -78 0') })
    assert.ok(parked.commits[0].gold.some(run => run.length === 1))
    assert.equal(parked.spacing, 60)
    assert.equal(parked.forecast, 135)
    const crooked = play({ score: wager.replace('stroke -78 a 36', 'stroke -78 (a+15*(a>90)) 36') })
    assert.deepEqual(crooked.marks, [45,105])
    assert.equal(crooked.spacing, 75)
    assert.deepEqual(crooked.commits.map(c => c.angle), [195])
    assert.deepEqual(crooked.checks, [-1000])
    assert.equal(crooked.forecast, undefined)
})

test('the same one-probe budget can favour a reliable prediction or a discriminating question', () => {
    const rows = []
    for (const { hops, river } of cross({ hops: [1, 2], river: [0, 1] })) {
        const { commits, result, log, checks } = play({ hops, river })
        const promise = commits[1]
        if (river === 1) assert.deepEqual(promise, rows.at(-1).seen.promise)
        assert.equal(promise.angle, hops === 1 ? 135 : 195)
        assert.deepEqual(promise.before.filter(([k]) => k === 'baseline').map(([, n]) => n), Array(24).fill(0))
        assert.deepEqual(promise.before.filter(([k]) => k === 'gift'), [['gift', 1000]])
        assert.deepEqual(log.slice(promise.before.length), [['read', result]])
        assert.deepEqual(checks, [1000, hops === 1 && river ? -1000 : 1000])
        rows.push({ label: hops + '/' + river, seen: { promise, result }, answers: { river } })
    }
    const study = differentiate(rows, ['promise'], 'river')
    assert.equal(study.pairs, 2)
    assert.equal(study.conflicts, 2)
    assert.equal(study.choices[0].separated, 1)
    assert.deepEqual(study.choices[0].witness.map(r => r.label), ['2/0', '2/1'])
})

test('an unfamiliar rotation moves the wager with the supplied bearing, not the old paper', () => {
    const score = wager.replace('turn 30', 'turn 11').replace('gift 75', 'gift 56')
    for (const river of [0, 1]) {
        const row = play({ score, river })
        assert.equal(row.forecast, 116)
        assert.equal(row.result, river ? -1000 : 1000)
    }
})

test('another participant cannot recover the hidden river from the sign of a blank reading', () => {
    const ear = `let ear = when "baseline" v do
  shout "ear" atan2(v,-1)
end
`
    const listen = (score, river) => play({ score: ear + score, river }).commits[1].before
        .filter(([key]) => key === 'ear').map(([, angle]) => angle)
    const raw = wager.replace('0+depth*', 'depth*')
    assert.notDeepEqual(listen(raw, 0), listen(raw, 1))
    for (const river of [0, 1]) assert.deepEqual(listen(wager, river), Array(24).fill(180))
})

test('the dial must first look blank and the offered anchor must actually be wet', () => {
    const tilted = play({ score: wager.replace('spokes 12', 'spokes 11') })
    assert.deepEqual(tilted.tries, [])
    const dry = play({ score: wager.replace('gift 75', 'gift 60') })
    assert.equal(dry.commits.length, 1)
    assert.equal(dry.result, undefined)
})

test('the Observatory reaches the last tide and separates a committed forecast from a later answer', () => {
    const cli = fileURLToPath(new URL('./observe.mjs', import.meta.url))
    const see = (input, time, keys) => execFileSync(process.execPath, [cli, '--stdin', '--trace',
        '--at=' + time, '--measure=' + keys], { input, encoding: 'utf8' })
    assert.match(see(rung('dial'), 17875, 'tide,beat'), /tide = 9 +beat = 15/)
    assert.match(see(wager, 3625, 'spacing,forecast'), /spacing = 60 +forecast = 135/)
    assert.match(see(wager, 4625, 'forecast,result'), /forecast = 135 +result = -1000/)
})
