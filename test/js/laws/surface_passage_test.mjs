import test from 'node:test'
import assert from 'node:assert/strict'
import { buildWorld, drive, fork, worldOf } from './harness.mjs'
import { distance, near, walk } from './walk.mjs'
import { bendFromVariations } from '../../../assets/js/turtling/laws/stride.js'
import { createCurveFlow, flowPolyline, splitFlow } from '../../../assets/js/turtling/flow.js'
import { bakeFlowSamples } from '../../../assets/js/turtling/epoch.js'

const radius = 100 / Math.PI
const turn = 2 * Math.PI
const page = move => `hide
let R=100/pi
let span=90
jmpto 0 0 R
let rider
home
let rider.distance=R
let ink=trace rider
as rider do
  ${move}
end`

function ride(move) {
    const s = buildWorld({ clock: () => 0, strokeMax: 512, capacity: 512, breathEvery: 256 })
    const host = s.hotSwapChild('host', fork('host', page(move)), { deferStart: true })
    const paths = drive(s, { maxTicks: 200 }).get('rider').filter(e => e.type === 'path')
    const rider = host.children.get('rider')
    assert.ok(s.done)
    near(worldOf(rider), [0,0,radius])
    near(rider.transform.deref().rotation.rotateVec(1,0,0), [1,0,0])
    return { errors: s.errors, paths, runs: s.readScalar('ink').value.runs }
}

function checkChords(line, at) {
    const n = line.length - 1
    assert.ok(n > 0)
    for (let i = 1; i <= n; i++) {
        const mid = line[i].map((x, j) => (x + line[i-1][j]) / 2)
        assert.ok(distance(mid, at((i - 0.5) / n)) <= 0.05 + 1e-9)
    }
}

function checkLaps(line, laps) {
    let sweep = 0
    for (let i = 1; i < line.length; i++) {
        const [x,,z] = line[i-1], [a,,b] = line[i]
        sweep += Math.atan2(z*a - x*b, x*a + z*b)
    }
    assert.ok(Math.abs(sweep - laps * turn) < 1e-8)
    checkChords(line, u => [radius * Math.sin(turn*laps*u), 0, radius * Math.cos(turn*laps*u)])
}

test('one long stride, fifty laps and an authored screw leave the same ink, paced or instant', () => {
    let whole
    for (const move of ['fw 10000', 'loop 50 do\n    fw 200\n  end', 'arc (100/pi) 0 18000', 'speed 1000\n  fw 10000']) {
        const { errors, paths, runs } = ride(move)
        assert.deepEqual(errors, [])
        assert.equal(runs.length, 1)
        const [line] = runs
        checkLaps(line, 50)
        whole ??= line
        assert.equal(line.length, whole.length)
        let i = 0
        for (const path of paths) {
            for (const [x,y,z] of path.points) {
                near([x,y,z+radius], line[i])
                near(line[i], whole[i++])
            }
            i--
        }
        assert.equal(i, line.length-1)
    }
})

test('a diameter or a full turn between old probes cannot erase the winding', () => {
    for (const laps of [-128, 256]) {
        const w = walk(page(`fw ${200*laps}`), { strokeMax: 512 })
        checkLaps(w.s.readScalar('ink').value.runs[0], laps)
    }
})

test('a plane and a second sphere cut the same long walk out of the first sphere', () => {
    let reference
    for (const cut of ['let A.z=30', 'let B=(0,0,60)\nlet distance(A,B)=50']) {
        const w = walk(`jmpto 0 40 30
let A
home
let A.distance=50
${cut}
let ink=trace A
as A do
  fw (4000*pi)
end`, { strokeMax: 512 })
        const [line] = w.s.readScalar('ink').value.runs
        checkChords(line, u => [40*Math.sin(50*turn*u), 40*Math.cos(50*turn*u), 30])
        reference ??= line
        assert.equal(line.length, reference.length)
        line.forEach((p,i) => near(p, reference[i]))
    }
})

test('an unaffordable grid fails before publishing a pose or a partial stroke', () => {
    const { errors, paths, runs } = ride('fw 99999999')
    assert.match(errors[0].message, /split the journey/)
    assert.deepEqual(paths, [])
    assert.deepEqual(runs, [])
})

test('a cone and a torus share a latitude but neither alone prescribes its bend', () => {
    const velocity = [0,1,0]
    const cone = { gradient: [-3,0,20], second: -3/20 }
    const torus = { gradient: [4/5,0,3/5], second: 4/100 }
    const plane = { gradient: [0,0,1], second: 0 }
    const bend = (...rows) => bendFromVariations(rows, velocity).acceleration
    const circle = [-1/20,0,0]
    for (const surface of [cone,torus]) {
        assert.ok(distance(bend(surface), circle) > 0.001)
        near(bend(surface,plane), circle)
    }
    near(bend(cone,torus), circle)
    near(bend(torus,cone,plane), circle)
    assert.ok(bendFromVariations([{ gradient: [0,0,0], second: 2 }], velocity).reason)
})

test('variable bends use whole-interval bounds, even when all the old probes coincide', () => {
    const angle = 24 * turn
    const cone = t => [15+25*Math.cos(t), 20*Math.sin(t), 25+15*Math.cos(t)]
    const torus = t => [8, Math.sqrt((16+5*Math.cos(t))**2 - 64), 5*Math.sin(t)]
    for (const [curve, bound] of [[cone, 30], [torus, 16]]) {
        const at = u => curve(u * angle)
        const flow = createCurveFlow({ t0: 0, t1: 1000, sample: t => ({ position: at(t/1000) }),
            bounds: { angularRate: 0, acceleration: bound * angle**2 } })
        const line = flowPolyline(flow)
        checkChords(line, at)
        const { closed, remainder } = splitFlow(flow, 371)
        const prefix = flowPolyline(closed), suffix = flowPolyline(remainder)
        near(prefix.at(-1), at(0.371))
        near(suffix[0], at(0.371))
        assert.deepEqual([...prefix.slice(0,-1), ...suffix.slice(1)], line)
        assert.deepEqual(bakeFlowSamples(flow, 0, 371).map(s => s.position), prefix)
    }
})
