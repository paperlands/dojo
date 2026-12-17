import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { at, buildWorld, drive, fork, worldOf } from './harness.mjs'
import { takeSync } from '../../../assets/js/turtling/scheduler.js'
import { play as instrument } from './play_rig.mjs'
import { walk } from './walk.mjs'
import { incidence } from '../../../assets/js/turtling/geometry.js'

const star = readFileSync(new URL('../../../scripts/play/rungs/trace.plang', import.meta.url), 'utf8')
const bar = `let A = (0,0)
let M
let B
let M.position - A.position = B.position - M.position
let original = trace B
let small = trace M
`

function play(source, options) {
    const s = buildWorld(options)
    const host = s.hotSwapChild('host', fork('host', source))
    drive(s, { maxTicks: 200 })
    assert.equal(s.done, true)
    assert.deepEqual(s.errors, [])
    const point = name => host.children.get(name)
    const path = name => s.readScalar(name).value
    const move = (name, x, y) => s.requestMotion(point(name), at(x, y), s.motionRevision, 'world').kind
    return { s, host, point, path, move }
}

const near = (a, b) => assert.ok(Math.hypot(...a.map((x, i) => x - b[i])) < 1e-9, `${a} ≠ ${b}`)

test('one midpoint, two traces: the program and either handle share the same bar', () => {
    for (const handle of ['B', 'M']) {
        const { host, path, move } = play(star.replace('drive B star', `drive ${handle} star`))
        const original = path('original'), small = path('small')
        const marks = takeSync(host).filter(e => e.type === 'pathmark')
        assert.equal(marks.length, 2)
        assert.equal(move('B', 8, 10), 'accept')
        assert.equal(move('M', 7, 2), 'accept')
        for (const [i, cut] of [original, small].entries()) {
            assert.equal(cut.runs.length, 1)
            assert.equal(cut.runs[0].length, 6)
            near(cut.runs[0][0], cut.runs[0].at(-1))
            assert.deepEqual(marks[i].runs, cut.runs)
        }
        near(original.runs[0][1], [handle === 'B' ? 140 : 240, 0, 0])
        for (const [i, p] of original.runs[0].entries()) near(small.runs[0][i], p.map(x => x / 2))
        near(path('small').runs[0][6], [4, 5, 0])
        near(path('original').runs[0][7], [14, 4, 0])
    }
})

test('a stop refuses the whole move; no trial or turn leaves a vertex', () => {
    const { path, point } = play(bar + `let M.x <= 6
as B do
  fw 10
  fw 4
  fw 2
end`)
    assert.deepEqual(path('small').runs, [[[0,0,0], [5,0,0], [6,0,0]]])
    assert.deepEqual(worldOf(point('B')), [12,0,0])
})

test('a jump lifts both traces, and the named cut is ordinary path material', () => {
    for (const pace of ['', 'speed 10']) {
        const { path, move, point } = play(bar + `as B do
  ${pace}
  fw 10
  jmp 10
  fw 10
end
wait 5
let saved = small.path
let echo = path saved.path`, { trace: true })
        const runs = [[[0,0,0],[5,0,0]],[[10,0,0],[15,0,0]]]
        assert.deepEqual(path('small').runs, runs)
        assert.equal(move('B', 60, 0), 'accept')
        assert.deepEqual(path('saved').runs, runs)
        assert.deepEqual(point('echo').actorState.traceBuilder.materializeRuns(), runs)
        assert.equal(path('small').runs[1].length, 3)
    }
})

test('a driven readout traces accepted placements after the author finishes', () => {
    const { s, path, move } = play(`let P
let Q
let N = (P.x,Q.y)
let ink = trace N`)
    assert.equal(move('P', 4, 6), 'accept')
    drive(s)
    assert.equal(move('Q', -1, 8), 'accept')
    drive(s)
    assert.deepEqual(path('ink').runs, [[[0,0,0],[4,0,0],[4,8,0]]])
})

test('a free walker can be watched through a recipe; the paper receives local ink', () => {
    const { s, point, path } = play(`def watch p do
  trace p origin
end
jmpto 10 0
let paper
jmpto 30 0
let B
watch B
let line = trace B paper
as B do
  fw 5
  fw 10
end`)
    const mark = f => takeSync(f).find(e => e.type === 'pathmark')
    assert.deepEqual(mark(point('paper')).runs, [[[20,0,0],[25,0,0],[35,0,0]]])
    assert.deepEqual(mark(s.root).runs, path('line').runs)
    assert.deepEqual(path('line').runs, [[[30,0,0],[35,0,0],[45,0,0]]])
})

test('a pencil starts here, not at the last stroke flush', () => {
    const { path } = play(`fw 12
let ink = trace world
fw 4`, { strokeMax: 512, breathEvery: 0 })
    assert.deepEqual(path('ink').runs, [[[12,0,0],[16,0,0]]])
})
test('a free arc contributes its polyline, not just the chord', () => {
    const { path, point } = play(`let P
let ink = trace P
as P do
  arc 100 360
end`, { trace: true })
    assert.ok(path('ink').runs[0].length > 3)
    assert.deepEqual(path('ink').runs, point('P').actorState.traceBuilder.materializeRuns())
})

test('missing subjects and truncated histories cannot masquerade as whole drawings', () => {
    for (const [source, reason] of [
        ['trace unknown', /introduced point/],
        ['let P\ntrace P missing', /receiving frame/],
        [bar + 'as B do\n fw 1\n fw 2\nend\nwait 1\npath small.path', /trace exceeded/],
    ]) {
        const s = buildWorld({ traceMax: 2 })
        s.hotSwapChild('host', fork('host', source))
        drive(s)
        assert.match(s.errors[0]?.message, reason)
    }
})
test('replacing a name or removing the author detaches its pencil', () => {
    const { s, point, move, path } = play(`let B
let C
let ink = trace B origin
let ink = trace C origin`)
    assert.equal(move('B', 4, 6), 'accept')
    assert.deepEqual(path('ink').runs, [])
    assert.equal(move('C', 3, 5), 'accept')
    assert.deepEqual(path('ink').runs, [[[0,0,0],[3,5,0]]])
    const c = point('C')
    s.removeChild('host')
    assert.equal(c.plots.size, 0)
    assert.equal(takeSync(s.root).find(e => e.type === 'pathmark').removed, true)
})

test('a closed walk through two bars becomes the road for a third, not a live wire', () => {
    const relay = readFileSync(new URL('../../../scripts/play/rungs/trace-relay.plang', import.meta.url), 'utf8')
    const { path, move, point } = play(relay)
    const quarter = path('quarter'), folded = path('folded')
    for (const cut of [quarter, folded, path('half')]) {
        assert.deepEqual(cut.runs.map(r => r.length), [49, 2])
        near(cut.runs[0][0], cut.runs[1][0])
    }
    quarter.runs[0].forEach(([x,y], i) => {
        near(path('half').runs[0][i], [2*x, 2*y, 0])
        near(folded.runs[0][i], [112-x, -y, 0])
    })
    near(quarter.runs[0][24], [0,60/Math.PI,0])
    assert.equal(move('Q', 40, 8), 'accept')
    near(worldOf(point('B')), [160,32,0])
    assert.equal(path('quarter').runs[1].length, 3)
    assert.equal(quarter.runs[1].length, 2)
    assert.deepEqual(path('folded').runs, folded.runs)
})

test('an actor and a supplied receiver keep the same circle and the same zero-length lift', () => {
    for (const paced of [false, true]) for (const supplied of [false, true]) {
        const body = `${paced ? 'speed 100' : ''}
arc 100 360
jmp 0
fw 20
fw 10`
        const code = supplied ? `def drive p do
as p do
${body}
end
end
drive B` : `as B do
${body}
end`
        const { path, point } = play(bar + code, { trace: true })
        const driver = path('original').runs, pen = path('small').runs
        for (const runs of [driver, pen]) assert.deepEqual(runs.map(r => r.length), [49,3])
        driver.flat().forEach(([x,y], i) => near(pen.flat()[i], [x/2,y/2,0]))
        if (!supplied) assert.deepEqual(point('B').actorState.traceBuilder.materializeRuns(), driver)
    }
})

test('a wall between the old quarter-turn probes refuses the entire excursion, with or without pencils', () => {
    for (const pace of ['', 'speed 100']) for (const pens of [true, false]) {
        const { path, point } = play((pens ? bar : bar.split('let original')[0]) + `let M.y <= 1
as B do
  ${pace}
  arc 100 1440
  fw 10
end`, { trace: true })
        near(worldOf(point('M')), [5,0,0])
        assert.deepEqual(point('B').actorState.traceBuilder.materializeRuns(), [[[0,0,0],[10,0,0]]])
        if (pens) {
            assert.deepEqual(path('small').runs, [[[0,0,0],[5,0,0]]])
            assert.deepEqual(path('original').runs, [[[0,0,0],[10,0,0]]])
        }
    }
})

test('an unreachable rail inside a turn does not install a flow with a missing sample', () => {
    const { path, point } = play(`let B
jmpto 10 0
let M
let M.y = 0
let M.z = 0
let distance(B,M) = 10
let line = trace M
as B do
  speed 100
  arc (2*pi*6*4) 1440
end`)
    assert.match(point('B').unresolved.reason, /cannot follow/)
    assert.deepEqual(path('line').runs, [])
    assert.equal(point('M').inFlight, null)
})

test('a rail that loses the follower between represented vertices never launches a partial curve', () => {
    for (const [degrees, radius] of [[1439, 5.000002], [92160, 6]]) for (const watch of [false, true]) {
        const { point, path } = play(`let B
jmpto 10 0
let M
let M.y=0
let M.z=0
let distance(B,M)=10
${watch ? 'let ink=trace M' : ''}
as B do
  speed 100
  arc ${Math.PI * radius * degrees / 180} ${degrees}
end`)
        assert.match(point('B').unresolved?.reason ?? '', /cannot follow|continuous/)
        near(worldOf(point('B')), [0,0,0])
        near(worldOf(point('M')), [10,0,0])
        if (watch) assert.deepEqual(path('ink').runs, [])
    }
})

test('a paced follower can travel along a wall without losing its free direction', () => {
    const { point } = play('let B\njmpto 10 0\nlet M\nlet distance(B,M)=10\nlet M.y>=0\nas B do\n speed 100\n fw 2\nend')
    assert.equal(point('B').unresolved, null)
    near(worldOf(point('B')), [2,0,0])
    near(worldOf(point('M')), [12,0,0])
})

test('a named mark moving to a different sheet retracts the previous drawing', () => {
    const { host, point } = play('let A\nlet sheet\nlet q=path((0,0,0),(1,0,0))\nlet p=q\nlet p=trace A sheet')
    const key = `mark:${host.id}:p`
    assert.equal(host.sync[key].removed, true)
    assert.equal(point('sheet').sync[key].name, 'p')
})

test('a zero length has no directional singularity, even on a common rail', () => {
    for (const rail of ['', 'let M.y=0']) {
        const { point } = play(`let B\nlet M\nlet distance(B,M)=0\n${rail}\nas B do\n speed 100\n fw 5\nend`)
        assert.equal(point('B').unresolved, null)
        near(worldOf(point('B')), [5,0,0])
        near(worldOf(point('M')), [5,0,0])
    }
})

test('an antipodal switch in the distance sampler is not a traced journey', () => {
    for (const speed of ['', 'speed 100']) {
        const { path, point } = play(`let B
jmpto 10 0
let M
let distance(B,M) = 10
let ink = trace M
as B do
  ${speed}
  fw 20
end`)
        if (speed) assert.match(point('B').unresolved?.reason ?? '', /continuous/)
        near(worldOf(point('B')), [speed ? 0 : 20,0,0])
        near(worldOf(point('M')), [10,0,0])
        assert.deepEqual(path('ink').runs, [])
    }
})

test('moving the paper changes a fresh reading, not a prior cut or the number of visits', () => {
    const { path, move } = play(`let paper
let P
let ink = trace P paper`)
    move('P',5,0)
    const old = path('ink')
    move('paper',10,0)
    assert.deepEqual(path('ink').runs, [[[10,0,0],[15,0,0]]])
    move('P',7,0)
    assert.deepEqual(path('ink').runs, [[[10,0,0],[15,0,0]], [[5,0,0],[7,0,0]]])
    assert.deepEqual(old.runs, [[[0,0,0],[5,0,0]]])
})

test('retiring a paper or a target detaches a different author without rebinding a namesake', () => {
    for (const name of ['paper','P']) {
        const s = buildWorld()
        const add = (key, code) => {
            const frame = s.hotSwapChild(key, fork(key, code))
            drive(s)
            return frame
        }
        add('other', 'let ' + name)
        const h = add('host', `let ${name === 'P' ? 'paper' : 'P'}
let line = trace P paper`)
        assert.equal(s.readScalar('line').kind, 'value')
        s.removeChild('other')
        add('other', 'let ' + name)
        assert.equal(s.readScalar('line').kind, 'missing')
        assert.equal(h.children.get('P')?.plots.size ?? h.children.get('paper').papers.size, 0)
    }
})

test('an exhausted pencil retracts its mark and reports once, even with no path reader', () => {
    const { s, move, host } = play('let P\ntrace P', { traceMax: 2 })
    move('P',1,0)
    assert.deepEqual(takeSync(host).find(e => e.type === 'pathmark').runs, [[[0,0,0],[1,0,0]]])
    move('P',2,0)
    move('P',3,0)
    assert.equal(takeSync(host).find(e => e.type === 'pathmark').removed, true)
    assert.equal(s.errors.length, 1)
    assert.match(s.errors[0].message, /trace exceeded/)
})

const pole = `let M
let Q=(M.x,1/(M.x-6),0)
let Z=(Q.x,Q.y,0)
let ink=trace M
let shadow=trace Q
let copy=trace Z`

test('an inkless segment carries the same graph as forward travel, even across a cut', () => {
    for (const paced of [false, true]) {
        const trip = command => {
            const w = walk(`${pole}\nas M do\n${paced ? 'speed 12' : ''}\n${command} 12\nend`)
            const preview = name => [...w.point(name).plots][0].preview(300)
            const image = []
            if (paced) {
                w.advance(300)
                if (command !== 'fw') assert.equal(preview('M'), null)
                for (const name of ['Q', 'Z']) {
                    assert.ok(preview(name))
                    image.push(preview(name))
                }
                w.cut('M', 300)({ armed: false })
            }
            w.advance(1200)
            if (command !== 'fw') assert.deepEqual(w.s.readScalar('ink').value.runs, [])
            for (const name of ['shadow', 'copy']) {
                const path = w.s.readScalar(name).value
                assert.equal(path.runs.length, 2)
                assert.ok(!incidence(path, [6,0,0]))
                image.push(path.runs)
            }
            return image
        }
        const control = trip('fw')
        for (const command of ['jmp', 'jmpto']) assert.deepEqual(trip(command), control)
    }
})

test('a lifted mechanism lends its motion to a reading but not ink to either member', () => {
    const w = walk(bar + `let Q=(M.x,M.x^2,0)
let image=trace Q
as B do
  speed 12
  jmp 12
end`)
    w.advance(500)
    for (const name of ['M', 'B']) assert.equal([...w.point(name).plots][0].preview(500), null)
    assert.ok([...w.point('Q').plots][0].preview(500))
    w.advance(1000)
    for (const name of ['small','original']) assert.deepEqual(w.s.readScalar(name).value.runs, [])
    assert.ok(incidence(w.s.readScalar('image').value, [3,9,0]))
})

test('a reset visits home without retracing the graph or erasing an adjacent trip', () => {
    for (const wait of ['', 'wait 0.1']) {
        const { path } = play(`${pole}\nas M do\njmp 12\n${wait}\nhome\nend`)
        assert.deepEqual(path('ink').runs, [])
        for (const name of ['shadow', 'copy']) {
            const graph = path(name)
            assert.equal(graph.runs.length, 3)
            assert.deepEqual(graph.runs.at(-1), [[0,-1/6,0]])
            assert.ok(!incidence(graph, [6,0,0]))
        }
    }
})
test('a projection of position alone cannot copy a lift, even when it gets every position', () => {
    for (const wait of ['', 'wait 0.1']) {
        const { path } = play(`let P
let Q = (P.x,P.y,0)
let journey = trace P
let reading = trace Q
as P do
  fw 5
  ${wait}
  jmp 10
  ${wait}
  fw 5
end`)
        assert.deepEqual(path('journey').runs.map(r => r.length), [2,2])
        assert.deepEqual(path('reading').runs.map(r => r.map(p => p[0])), [[0,5,15,20]])
    }
})

test('the wheel revisits a crossing without losing either passage', () => {
    const wheel = readFileSync(new URL('../../../scripts/play/rungs/footprints-wheel.plang', import.meta.url), 'utf8')
    const { move, reading, seat } = instrument()
    seat(wheel + '\nlet phase = trace tip')
    for (const degrees of [60,90,105,120,180,240,270,285,300,360]) {
        const a = degrees*Math.PI/180
        move('P',3+15*Math.cos(a),24+15*Math.sin(a))
    }
    const [run] = reading('phase').runs
    const crossings = []
    let index = 0
    for (const degrees of [0,60,90,105,120,180,240,270,285,300,360]) {
        const a = degrees * Math.PI / 180
        const expected = [18 * Math.cos(a), 15 * Math.sin(2 * a), 0]
        while (index < run.length && Math.hypot(...run[index].map((x, j) => x - expected[j])) > 1e-8) index++
        assert.ok(index < run.length, 'missing accepted visit at ' + degrees)
        if (degrees === 90 || degrees === 270) crossings.push(index)
        index++
    }
    assert.ok(run.length > 11, 'the pinned center also supplies the interior')
    const [first, second] = crossings
    assert.equal(run.filter(p => Math.hypot(...p) < 1e-8).length, 2)
    assert.ok(run[first + 1][0] < 0 && run[second + 1][0] > 0)
    for (const [x,y] of run) {
        const c = x / 18
        assert.ok(Math.abs(y*y - 900*c*c*(1-c*c)) < 1e-8)
    }
})

test('an affine wall sees extrema between vertices, even when the mesh aliases entire turns', () => {
    for (const [degrees,radius] of [[1439,5.000002],[92160,6]]) {
        for (const speed of ['', 'speed 100']) for (const observe of [true,false]) {
            const { s, point } = play((observe ? bar : bar.split('let original')[0]) + `let M.y <= 5
as B do
  ${speed}
  arc ${Math.PI * radius * degrees / 180} ${degrees}
end`)
            assert.equal(s.root._lastAttempt.verdict, 'refuse')
            assert.equal(point('B').unresolved, null)
            near(worldOf(point('M')), [0,0,0])
        }
    }
})

test('a law places a pencil without inventing a journey to the new arrangement', () => {
    const { path } = play(`let P
let ink = trace P
as P do
  fw 5
end
let P.x = 30
as P do
  rt 90
  fw 5
end`)
    assert.deepEqual(path('ink').runs, [[[0,0,0],[5,0,0]], [[30,0,0],[30,-5,0]]])
})

test('the next step pays for its own travel, never for an earlier sheet displacement', () => {
    const { move, path } = play('let paper\nlet P\nlet ink = trace P paper')
    move('P',5,0)
    move('paper',10,0)
    move('P',5,0)
    move('P',5.001,0)
    move('P',6,0)
    const [old, fresh] = path('ink').runs
    assert.deepEqual(old, [[10,0,0],[15,0,0]])
    assert.equal(fresh.length, 3)
    near(fresh[0], [5,0,0])
    near(fresh[1], [5.001,0,0])
    near(fresh[2], [6,0,0])
})

test('an unchanged hand request cannot paint the displacement of a sheet', () => {
    const { move, path } = play('let paper\nlet P\nlet ink = trace P paper')
    move('P',5,0)
    move('paper',10,0)
    const before = path('ink').runs
    assert.equal(move('P',5,0), 'accept')
    assert.deepEqual(path('ink').runs, before)
})

test('an exact touch is allowed, including a wall on the driver alone', () => {
    for (const wall of ['let M.y <= 5', 'let B.y <= 10']) {
        const { path, s } = play(bar + `${wall}
as B do
  speed 100
  arc (10*pi) 360
end`)
        assert.equal(s.root._lastAttempt.verdict, 'accept')
        near(path('small').runs[0][24], [0,5,0])
    }
})

test('placing the pencil consumes no part of a two-place drawing budget', () => {
    const { path } = play(`let P
let ink = trace P
let P.x = 30
as P do
  rt 90
  fw 5
end`, { traceMax: 2 })
    assert.deepEqual(path('ink').runs, [[[30,0,0],[30,-5,0]]])
})
