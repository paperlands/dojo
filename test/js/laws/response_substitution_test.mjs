import test from 'node:test'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { frameWorldTransform, takeSync } from '../../../assets/js/turtling/scheduler.js'
import { flowEpoch } from '../../../assets/js/turtling/epoch.js'
import { captureHandHoldGhosts, collectFlowContinuations } from '../../../assets/js/turtling/hand_ghost.js'
import { fork, worldOf } from './harness.mjs'
import { near, walk } from './walk.mjs'

const loop = readFileSync(new URL('../../../scripts/play/rungs/pencil-loop.plang', import.meta.url), 'utf8')

test('one straight trip makes a loop: cutting the trip is not issuing two trips', () => {
    const whole = walk(loop), paused = walk(loop)
    const direct = walk(loop.replace('middle O B D', '').replace('as D', 'as B').replace('speed 48', 'speed 24'))
    const twice = walk(loop.replace('goto 0 0', 'goto 0 -144\n  goto 0 0'))
    const read = (w, name, t) => frameWorldTransform(w.point(name), t).position
    for (const t of [0, 353, 1000, 1341, 2000, 4000]) {
        for (const w of [whole, paused, direct, twice]) w.advance(t)
        for (const name of ['B', 'M', 'Q', 'R']) {
            const at = read(whole, name, t)
            near(read(direct, name, t), at, 'substitute B')
            near(read(paused, name, t), at, 'restrict through R')
            if (name !== 'R' || t <= 1000) near(read(twice, name, t), at, 'same input trip')
        }
        if (t === 1000) paused.cut('R', t)({ armed: false })
    }
    const [run] = path(whole, 'looped')
    near(run[0], [128, 54, 0], 'departure')
    near(run.at(-1), run[0], 'closed loop')
    assert.ok(run.some(p => p[0] > 140) && run.some(p => p[0] < 116))
    const b = read(twice, 'R', 4000)
    assert.ok(Math.hypot(b[0] - 128, b[1] - 54) > 17)
    assert.ok(Math.abs(Math.hypot(b[0] - 200, b[1]) - 90) < 1e-8)
})
function loopAt(u) {
    const x = 2 * Math.sqrt(10000 - (96 * (1 - u)) ** 2)
    const scale = 90 / Math.hypot(128 - x, 54)
    return [x + (128 - x) * scale, 54 * scale, 0]
}

function loopError(run) {
    let worst = 0
    for (let i = 0; i <= 4096; i++) {
        const [x, y] = loopAt(i / 4096)
        let gap = Infinity
        for (let j = 1; j < run.length; j++) {
            const [ax, ay] = run[j - 1], dx = run[j][0] - ax, dy = run[j][1] - ay
            const fraction = ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)
            const t = Math.min(1, Math.max(0, fraction))
            gap = Math.min(gap, Math.hypot(x - ax - t * dx, y - ay - t * dy))
        }
        worst = Math.max(worst, gap)
    }
    return worst
}

function drawLoop(source, cuts = []) {
    const w = walk(source, { traceMax: 64 })
    for (const t of cuts) {
        w.advance(t)
        w.cut('R', t)({ armed: false })
    }
    w.advance(4000)
    const runs = path(w, 'looped')
    const mark = takeSync(w.host).find(m => m.type === 'pathmark' && m.name === 'looped')
    assert.deepEqual(mark.runs, runs)
    assert.equal(runs.length, 1)
    return runs[0]
}

test('the pencil resolves its own bend even when the handle is a single straight edge', () => {
    const original = drawLoop(loop)
    const gap = loopError(original)
    assert.ok(gap < 0.051, `largest missed excursion: ${gap}`)
    near(original[0], loopAt(0), 'departure')
    near(original.at(-1), loopAt(1), 'return')
    const straightArc = loop.replace('goto 0 0', 'lt 90\n  arc 192 0')
    for (const source of [straightArc, straightArc.replace('speed 48', ''), loop.replace('speed 48', 'speed 192')]) {
        const other = drawLoop(source)
        assert.equal(other.length, original.length)
        original.forEach((p, i) => near(other[i], p, 'same geometric response'))
    }
})

test('cuts insert only the actual contacts, not a fresh approximation of each piece', () => {
    const whole = drawLoop(loop)
    const cuts = [37, 199, 773, 2321]
    const split = drawLoop(loop, cuts)
    assert.equal(split.length, whole.length + cuts.length)
    for (const p of [...whole, ...cuts.map(t => loopAt(t / 4000))]) {
        assert.ok(split.some(q => Math.hypot(...p.map((x, i) => x - q[i])) < 1e-8))
    }
    assert.ok(loopError(split) < 0.051)
})

test('a finer pencil can exhaust its own places but cannot change the movement or another observation', () => {
    const bare = walk(loop.replace('let looped = trace R', ''))
    const w = walk(loop.replace('beColour teal', 'let rail = trace M'), { traceMax: 25 })
    for (const t of [80, 251, 1500, 4000]) {
        bare.advance(t)
        w.s.tick(t)
        for (const name of ['D', 'B', 'M', 'Q', 'R']) {
            near(frameWorldTransform(w.point(name), t).position,
                frameWorldTransform(bare.point(name), t).position, name)
        }
        assert.equal(w.s.motionRevision, bare.s.motionRevision)
    }
    assert.ok(w.s.done)
    assert.equal(w.s.errors.length, 1)
    assert.match(w.s.errors[0].message, /trace exceeded/)
    const marks = takeSync(w.host).filter(m => m.type === 'pathmark')
    assert.equal(marks.find(m => m.name === 'looped').removed, true)
    const [rail] = marks.find(m => m.name === 'rail').runs
    assert.deepEqual(rail, [[28,0,0], [100,0,0]])
})
function machine({ derived = true, sign = 1, vertical = 1, origin = 'shared', depth = 2, extra = '', pencils = true, end = 6 } = {}) {
    const anchor = origin === 'shared' ? 'O' : 'A'
    return `let O = (0,0)
${derived ? 'jmpto 0 -12\nlet D' : ''}
jmpto 0 -6
let B
${derived ? 'let B.position - O.position = D.position - B.position' : ''}
jmpto ${8 * sign} 0
let M
let M.y = 0
let M.z = 0
let distance(B,M) = 10
${depth >= 2 ? `${origin === 'shared' ? '' : 'let A = (0,0)'}
jmpto ${4 * sign} 0
let Q
let Q.position - ${anchor}.position = M.position - Q.position` : ''}
${depth >= 3 ? `jmpto ${4 * sign} ${3 * vertical}
let R
let R.x = ${4 * sign}
let R.z = 0
let distance(Q,R) = 3` : ''}
${extra}
${pencils ? 'let ink = trace M' : ''}
${pencils && depth >= 2 ? 'let shadow = trace Q' : ''}
${pencils && depth >= 3 ? 'let tip = trace R' : ''}
as ${derived ? 'D' : 'B'} do
  speed ${derived ? 24 : 12}
  goto 0 ${derived ? end * 2 : end}
end`
}

function expected(t, sign = 1) {
    const y = -6 + 12 * t / 1000
    const x = Math.sqrt(100 - y * y)
    return {
        D: [0, 2 * y, 0], B: [0, y, 0], M: [sign * x, 0, 0], Q: [sign * x / 2, 0, 0],
        R: [sign * 4, Math.sqrt(9 - (x / 2 - 4) ** 2), 0],
    }
}

function check(w, t, sign, committed = false) {
    for (const [name, pose] of Object.entries(expected(t, sign))) {
        const f = w.point(name)
        if (f) near(committed ? worldOf(f) : frameWorldTransform(f, t).position, pose, `${name} @ ${t}`)
    }
}

const path = (w, name) => w.s.readScalar(name).value.runs

function* orders(rows, exhaustive) {
    for (const [i, row] of rows.entries()) {
        const rest = [...rows.slice(i + 1), ...rows.slice(0, i)]
        if (!exhaustive || !rest.length) yield [row, ...rest]
        else for (const tail of orders(rest, true)) yield [row, ...tail]
    }
}

test('the order of already satisfied rows and pencils cannot select a new trajectory', () => {
    const lines = machine().split('\n')
    const rows = lines.filter(line => line.includes(' = ') && !line.startsWith('let O = '))
    assert.equal(rows.length, 7)
    const bare = lines.filter(line => !rows.includes(line)).join('\n')
    const exhaustive = process.env.DOJO_ALL_RESPONSE_ORDERS === '1'
    let count = 0
    for (const order of orders(rows, exhaustive)) {
        const w = walk(bare.replace('as D do', order.join('\n') + '\nas D do'))
        for (const t of [0, 137, 351, 500, 737, 999, 1000]) {
            w.advance(t)
            check(w, t, 1)
        }
        for (const name of ['ink', 'shadow']) {
            const runs = path(w, name)
            assert.equal(runs.length, 1)
            const [start, turn, finish] = runs[0]
            assert.equal(runs[0].length, 3)
            const scale = name === 'ink' ? 1 : 0.5
            near(start, [8 * scale, 0, 0], 'departure')
            near(turn, [10 * scale, 0, 0], 'reversal')
            near(finish, start, 'return')
        }
        count++
    }
    assert.equal(count, exhaustive ? 5040 : 7)
})

for (const sign of [-1, 1]) for (const depth of [1, 2, 3]) {
    test(`substitute a midpoint for the handle: branch ${sign}, downstream stages ${depth}`, () => {
        const direct = walk(machine({ derived: false, sign, depth }))
        const builds = [direct, walk(machine({ sign, depth }))]
        if (depth > 1) builds.push(walk(machine({ sign, depth, origin: 'separate' })))
        for (const t of [0, 137, 333, 500, 769, 1000]) {
            for (const w of builds) {
                w.advance(t)
                check(w, t, sign)
            }
        }
        for (const name of ['ink', 'shadow', 'tip'].slice(0, depth)) {
            const [original] = path(direct, name)
            assert.ok(original.length > 2)
            for (const w of builds.slice(1)) {
                const runs = path(w, name)
                assert.equal(runs.length, 1)
                assert.equal(runs[0].length, original.length)
                runs[0].forEach((p, i) => near(p, original[i], `${name} #${i}`))
            }
        }
    })
}

test('interruption through any stage preserves the same movement without observation becoming a write', () => {
    const w = walk(machine({ depth: 3 }))
    for (const [name, t] of [['Q', 137], ['B', 279], ['D', 393], ['R', 500], ['M', 807]]) {
        w.advance(t)
        const release = w.cut(name, t)
        check(w, t, 1, true)
        const rev = w.s.motionRevision
        const saved = path(w, 'tip')
        assert.deepEqual(collectFlowContinuations(w.s, t), [])
        assert.equal(w.s.cutEpochAt(w.point(name), t), null)
        assert.equal(w.s.motionRevision, rev)
        assert.deepEqual(path(w, 'tip'), saved)
        release({ armed: false })
        w.advance(t + 11)
        check(w, t + 11, 1)
    }
    w.advance(1000)
    check(w, 1000, 1, true)
    assert.ok(w.s.done)
})

test('the interior obligation reaches the last dependent even without a pencil', () => {
    for (const pencils of [false, true]) {
        const w = walk(machine({ pencils, depth: 3, end: 4, extra: 'let R.y >= 2.829' }))
        assert.match(w.point('D').unresolved?.reason ?? '', /continuous/)
        for (const name of ['D', 'B', 'M', 'Q', 'R']) assert.equal(w.point(name).inFlight, null)
        w.advance(1000)
        check(w, 0, 1, true)
        if (pencils) for (const name of ['ink', 'shadow', 'tip']) assert.deepEqual(path(w, name), [])
    }
})

test('a severed tail stays still; a detached reading keeps the old future without publishing it', () => {
    const w = walk(machine({ depth: 3 }))
    w.advance(243)
    const tip = w.point('R')
    const held = flowEpoch(tip.inFlight, 243)
    const release = w.cut('R', 243)
    const cut = worldOf(tip)
    w.s.laws.retractIdentity(tip.id)
    release({ armed: false })
    w.advance(500)
    near(worldOf(tip), cut, 'freed tip')
    near(frameWorldTransform(w.point('Q'), 500).position, expected(500).Q, 'retained midpoint')
    near(held.sample(0.5).position, expected(500).R, 'old evaluation')
    w.advance(1000)
    near(worldOf(tip), cut, 'still free')
    near(worldOf(w.point('D')), expected(1000).D, 'handle finished')
})

test('retiring an assembly while a derived point is held revokes only its publication rights', () => {
    const w = walk(machine({ depth: 3 }))
    w.advance(357)
    const held = flowEpoch(w.point('R').inFlight, 357)
    const release = w.cut('R', 357)
    const old = ['D', 'B', 'M', 'Q', 'R'].map(name => w.point(name))
    const fresh = w.s.hotSwapChild('host', fork('host', 'jmpto 92 0\nlet R'), { fresh: true, deferStart: true })
    release({ armed: false })
    w.advance(1000)
    for (const f of old) {
        assert.equal(w.s.registry.has(f.id), false)
        assert.equal(f.inFlight, null)
        near(worldOf(f), expected(357)[f.name], 'retired ' + f.name)
    }
    near(worldOf(fresh.children.get('R')), [92, 0, 0], 'new R')
    near(held.sample(0.5).position, expected(500).R, 'retained mathematical reading')
})

test('the final rail may touch a wall from either side but not cross it between probes', () => {
    for (const vertical of [-1, 1]) {
        for (const gap of [-2e-6, 0, 0.5e-6, 2e-6]) {
            const wall = vertical * (Math.sqrt(8) + gap)
            const extra = `let R.y ${vertical > 0 ? '>=' : '<='} ${wall}`
            const w = walk(machine({ depth: 3, end: 4, vertical, extra }))
            if (gap > 1e-6) {
                assert.match(w.point('D').unresolved?.reason ?? '', /continuous/)
                assert.deepEqual(path(w, 'tip'), [])
            } else {
                w.advance(500)
                near(frameWorldTransform(w.point('R'), 500).position, [4, vertical * Math.sqrt(8), 0], 'contact')
            }
        }
    }
})

const twins = shared => `let O = (0,0)
${shared ? '' : 'let P = (0,0)'}
let X
let Y
let U
let V
let U.position - O.position = X.position - U.position
let V.position - ${shared ? 'O' : 'P'}.position = Y.position - V.position
let ink = trace U
let shadow = trace V
as X do
 speed 100
 arc 100 360
end
as Y do
 speed 50
 arc 50 360
end`

test('a shared pin is a dependency, not a reason to cut or defer the other handle', () => {
    for (const shared of [false, true]) {
        const w = walk(twins(shared))
        w.advance(225)
        const [x, u, y, v] = ['X', 'U', 'Y', 'V'].map(w.point)
        const independent = y.inFlight
        const ghost = captureHandHoldGhosts(w.s, u, 225)
        assert.deepEqual(new Set(ghost.promoteSpecs.map(spec => spec.subjectFrameId)), new Set([x.id, u.id]))
        const release = w.cut('U', 225)
        const held = worldOf(u)
        assert.ok(y.inFlight === independent)
        assert.equal(v.inFlight.group, independent.group)
        w.advance(1000)
        near(worldOf(u), held, 'held handle')
        assert.equal(y.inFlight, null)
        assert.equal(y._flowHistory.length, 1)
        assert.equal(path(w, 'shadow')[0].length, 49)
        release({ armed: false })
        w.advance(2000)
        assert.equal(path(w, 'ink')[0].length, 50)
    }
})

test('a cut at the common input reaches both dependents, not just the first owner', () => {
    const w = walk(twins(true))
    w.advance(225)
    const release = w.cut('O', 225)
    for (const name of ['X', 'Y', 'U', 'V']) assert.equal(w.point(name).inFlight, null)
    w.advance(350)
    for (const name of ['X', 'Y']) assert.equal(w.point(name)._flowHistory.length, 1)
    release({ armed: false })
    w.advance(1500)
    for (const name of ['X', 'Y']) assert.equal(w.point(name)._flowHistory.length, 2)
})
