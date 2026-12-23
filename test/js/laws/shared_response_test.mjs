import test from 'node:test'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { frameWorldTransform, lawWorld } from '../../../assets/js/turtling/scheduler.js'
import { lawViolation } from '../../../assets/js/turtling/laws/verdict.js'
import { flowEpoch } from '../../../assets/js/turtling/epoch.js'
import { buildWorld, drive, fork, worldOf } from './harness.mjs'
import { near, walk } from './walk.mjs'

const rung = name => readFileSync(new URL(`../../../scripts/play/rungs/${name}.plang`, import.meta.url), 'utf8')

test('a horizontal slider and a vertical handle give their midpoint a circle without a circle command', () => {
    const w = walk(rung('two-ends'))
    for (const t of [0, 771, 2000, 3217, 4000]) {
        w.advance(t)
        const y = -96 + 48 * t / 1000
        near(frameWorldTransform(w.point('M'), t).position, [Math.sqrt(10000 - y * y) / 2, y / 2, 0], 'joined mark')
    }
    const [run] = w.s.readScalar('arcInk').value.runs
    assert.ok(run.length > 2)
    for (const p of run) assert.ok(Math.abs(Math.hypot(...p) - 50) < 1e-8)
})

test('equal speed and equal distance do not make one, two and eight departures equivalent', () => {
    const w = walk(rung('three-trips'))
    for (const t of [0, 500, 1250, 2000, 2431, 4000]) {
        w.advance(t)
        const at = name => frameWorldTransform(w.point(name), t).position
        for (const name of ['A', 'B', 'C']) near(at(name), [-80 + t / 25, 0, 0], name)
        if (t <= 2000) near(at('P'), at('Q'), 'before the second departure')
        if (t === 2000) w.cut('P', t)({ armed: false })
    }
    for (const [name, n] of [['once', 1], ['twice', 2], ['often', 8]]) {
        let x = 0, y = 60
        for (let i = 1; i <= n; i++) {
            const centre = -80 + 160 * i / n
            const scale = 100 / Math.hypot(x - centre, y)
            x = centre + scale * (x - centre)
            y *= scale
        }
        const [run] = w.s.readScalar(name).value.runs
        near(run.at(-1), [x, y, 0], name)
    }
})

const seats = `jmpto -4 0
let X
jmpto 4 0
let Y
jmpto 0 0
let M`
const middle = 'let M.position - X.position = Y.position - M.position'
const go = (name, speed) => `as ${name} do
  speed ${speed}
  goto ${name === 'X' ? -4 : 4} 8
end`
const pair = [go('X', 8), go('Y', 4)]
const check = s => assert.equal(lawViolation(s.laws.active(), null, s.registry, lawWorld).status, 'valid')

for (const order of [pair, pair.toReversed()]) {
    test(`a second body cannot take a follower away from ${order[0].slice(3, 4)}'s trip`, () => {
        const first = [seats, middle, order[0]].join('\n')
        const control = walk(first)
        for (const delay of ['', 'wait 0.25']) {
            const s = buildWorld({ clock: () => 0, capacity: 512 })
            const source = [first, delay, order[1], 'let Z', go('Z', 8)].join('\n')
            const host = s.hotSwapChild('host', fork('host', source))
            for (const t of [0, 250, 500, 1000, 1500, 2000]) {
                for (let i = 0; i < 32; i++) {
                    s.tick(t)
                    for (const f of s.registry.values()) f.channel.drain()
                    if (s.isSettledThrough(t)) break
                }
                assert.ok(s.isSettledThrough(t))
                for (const name of ['X', 'Y', 'M']) {
                    const at = frame => frameWorldTransform(frame, t).position
                    near(at(host.children.get(name)), at(control.point(name)), `${name} at ${t}`)
                }
                check(s)
            }
            assert.deepEqual(s.errors.map(e => e.type), ['notice'])
            assert.match(host.notices[0].message, /already moving/)
            near(worldOf(host.children.get('Z')), [4, 8, 0], 'independent body')
        }
    })
}

test('a new obligation must not borrow the old path just because its departure passes', () => {
    for (const [source, count] of [
        [[seats, ...pair, middle], 0],
        [[seats, ...pair, 'wait 1', middle], 0],
        [[seats, middle, pair[0], 'let M.y = 0'], 1],
    ]) {
        const s = buildWorld({ clock: () => 0 })
        const host = s.hotSwapChild('host', fork('host', source.join('\n')))
        drive(s)
        check(s)
        assert.equal(s.laws.count(), count)
        assert.equal(host.error?.kind, 'unsupported')
        assert.match(host.error.message, /moving/)
        near(worldOf(host.children.get('X')), [-4, 8, 0], 'prior trip lands')
    }
    const after = walk([seats, ...pair, 'wait 2.1', middle].join('\n'))
    after.advance(2200)
    check(after.s)
    near(worldOf(after.point('M')), [0, 8, 0], 'settled join')
})

test('two clocks supply one reading per committed configuration, not a blend of live heads', () => {
    for (const rate of [4, 8]) for (const reverse of [false, true]) {
        const moves = [go('X', 8), go('Y', rate)]
        if (reverse) moves.reverse()
        const w = walk([seats, 'let M = ((X.x + Y.x) / 2, (X.y + Y.y) / 2)', 'let ink = trace M',
            ...moves].join('\n'))
        for (const t of [500, 1000, 1500, 2000]) {
            w.advance(t)
            const y = name => worldOf(w.point(name))[1]
            assert.equal(y('M'), (y('X') + y('Y')) / 2)
        }
        const runs = w.s.readScalar('ink').value.runs
        assert.deepEqual(runs.map(run => run.map(p => p[1])), rate === 4 ? [[0], [4], [8]] : [[0], [8]])
    }
})

const rail = (name, x, radius) => `jmpto ${x} 0
let ${name}
let ${name}.y = 0
let ${name}.z = 0
let distance(${name},D) = ${radius}`

function diamond(extra = '', end = 12, reverse = false) {
    const branches = [rail('A', 5, 13), rail('B', -9, 15)]
    return `jmpto 0 -12
let D
${(reverse ? branches.reverse() : branches).join('\n')}
jmpto -2 0
let M
let M.position - A.position = B.position - M.position
jmpto -2 3
let P
let P.x = -2
let P.z = 0
let distance(M,P) = 3
${extra}
let ink = trace M
as D do
  speed 24
  goto 0 ${end}
end`
}

test('one trip feeds both sides of a midpoint and its downstream slider', () => {
    for (const reverse of [false, true]) {
        const w = walk(diamond('', 12, reverse))
        for (const t of [0, 117, 346, 500, 701, 1000]) {
            w.advance(t)
            const y = 24 * t / 1000 - 12
            const a = Math.sqrt(169 - y * y), b = -Math.sqrt(225 - y * y), m = (a + b) / 2
            const expected = { D: [0, y, 0], A: [a, 0, 0], B: [b, 0, 0], M: [m, 0, 0],
                P: [-2, Math.sqrt(9 - (m + 2) ** 2), 0] }
            for (const [name, p] of Object.entries(expected)) {
                near(frameWorldTransform(w.point(name), t).position, p, `${name} at ${t}`)
            }
            if (t === 346) {
                const release = w.cut('M', t)
                check(w.s)
                release({ armed: false })
            }
        }
        const [run] = w.s.readScalar('ink').value.runs
        near(run[0], [-2, 0, 0], 'start')
        near(run.at(-1), run[0], 'return')
        assert.ok(run.some(p => Math.abs(p[0] + 1) < 1e-8))
    }
})

test('two unknown thirds are solved together, not read in declaration order', () => {
    const rows = ['let M.position - A.position = N.position - M.position',
        'let N.position - M.position = B.position - N.position']
    for (const order of [rows, rows.toReversed()]) {
        const w = walk(`jmpto 0 -12
let D
${rail('A', 5, 13)}
${rail('B', -16, 20)}
jmpto -2 0
let M
jmpto -9 0
let N
${order.join('\n')}
as D do
  speed 24
  goto 0 12
end`)
        for (const t of [250, 500, 1000]) {
            w.advance(t)
            const y = 24 * t / 1000 - 12
            const a = Math.sqrt(169 - y * y), b = -Math.sqrt(400 - y * y)
            near(frameWorldTransform(w.point('M'), t).position, [(2 * a + b) / 3, 0, 0], 'first third')
            near(frameWorldTransform(w.point('N'), t).position, [(a + 2 * b) / 3, 0, 0], 'second third')
        }
    }
})

test('the two slider ranges meet a wall only when read on the same time interval', () => {
    for (const wall of [-1, -1.0000005, -0.99999]) {
        const w = walk(diamond(`let M.x <= ${wall}`, 8))
        w.advance(500)
        near(frameWorldTransform(w.point('M'), 500).position, [-1, 0, 0], 'turning point')
    }
})

test('a join does not waive a hidden crossing or solve a closed constraint', () => {
    for (const src of [diamond('let M.x <= -1.0001', 8), diamond('let distance(D,M) = sqrt(148)')]) {
        const w = walk(src)
        assert.match(w.point('D').unresolved?.reason ?? '', /continuous/)
        for (const name of ['D', 'A', 'B', 'M', 'P']) assert.equal(w.point(name).inFlight, null)
        assert.deepEqual(w.s.readScalar('ink').value.runs, [])
    }
})

const trip = `let U = (50,50)
let Q
jmpto 4 3
let R
let distance(Q,R) = 5
as Q do
  speed 8
  goto 8 0
end`

test('a cut, an unrelated replacement and an identical reinstall at the joint have different rights', () => {
    const twice = walk(trip.replace('goto 8 0', 'goto 4 0\n  goto 8 0'))
    twice.advance(1000)
    const second = [8 - 20 / Math.sqrt(41), 25 / Math.sqrt(41), 0]
    near(worldOf(twice.point('R')), second, 'new departure')
    for (const change of ['none', 'position', 'distance', 'release']) {
        const w = walk(trip)
        w.advance(500)
        const r = w.point('R'), old = flowEpoch(r.inFlight, 500)
        const release = w.cut('R', 500)
        const law = w.s.laws.active().find(l => l.feature === change)
        if (law) w.s.laws.apply(law)
        if (change === 'release') w.s.laws.retractIdentity(r.id)
        near(worldOf(r), [4, 5, 0], 'same present')
        check(w.s)
        release({ armed: false })
        w.advance(1000)
        near(old.sample(1).position, [4, 3, 0], 'original reading')
        near(worldOf(r), change === 'release' ? [4, 5, 0] : change === 'distance' ? second : [4, 3, 0], change)
        check(w.s)
    }
})
