import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { takeSync } from '../../../assets/js/turtling/scheduler.js'
import { distance, near, walk } from './walk.mjs'
import { at, buildWorld, drive, fork, worldOf } from './harness.mjs'
import { incidence } from '../../../assets/js/turtling/geometry.js'

const circle = move => `let A = (0,0)
let M
let H
let H.position - A.position = M.position - H.position
let Q = (M.x/2,M.y/2,0)
let original = trace M
let half = trace H
let reading = trace Q
as M do
  ${move}
end`

const runs = (w, name = 'reading') => w.s.readScalar(name).value.runs
const travel = run => run.slice(1).reduce((sum, p, i) => sum + distance(p, run[i]), 0)

function compare(w, n) {
    const [original] = runs(w, 'original'), [half] = runs(w, 'half')
    const reading = runs(w)
    assert.equal(reading.length, 1)
    assert.equal(half.length, n)
    assert.equal(reading[0].length, n)
    for (const [i, p] of reading[0].entries()) {
        near(p, half[i], 'midpoint ' + i)
        near(p, original[i].map(x => x / 2), 'half of source ' + i)
    }
    assert.ok(travel(reading[0]) > 59.9)
}

for (const [move, n] of [['arc (120/(2*pi)) 360', 49], ['speed 120\n  arc (120/(2*pi)) 360', 49],
    ['loop 4 do\n    arc (60/pi) 90\n  end', 97],
    ['loop 4 do\n    arc (60/pi) 90\n    wait 0.1\n  end', 97]]) {
    test(`a coordinate and a mechanical midpoint see the same trip: ${move.replaceAll(/\s+/g, ' ')}`, () => {
        const w = walk(circle(move))
        w.advance(1000)
        compare(w, n)
        assert.ok(w.s.done)
    })
}

test('a cut through the linkage records both readings once and restricts the original grid', () => {
    const w = walk(circle('speed 120\n  arc (120/(2*pi)) 360'))
    w.advance(377)
    assert.deepEqual(runs(w), [])
    const release = w.cut('H', 377)
    release({ armed: false })
    w.advance(378)
    assert.equal(runs(w)[0].length, runs(w, 'half')[0].length)
    w.advance(1000)
    compare(w, 50)
})

test('the same larger image calls for the same extra inspection regardless of its definition', () => {
    for (const move of ['arc (120/(2*pi)) 360', 'speed 120\n  arc (120/(2*pi)) 360']) {
        const w = walk(circle(move)
            .replace('H.position - A.position = M.position - H.position', 'M.position - A.position = H.position - M.position')
            .replace('M.x/2,M.y/2', 'M.x*2,M.y*2')
            .replace('let half', 'let twice'))
        w.advance(1000)
        const [twice] = runs(w, 'twice'), [reading] = runs(w)
        assert.ok(twice.length > runs(w, 'original')[0].length)
        assert.equal(reading.length, twice.length)
        twice.forEach((p, i) => near(reading[i], p, 'same large circle'))
    }
})
test('the receiving chart comes from the trace argument or its enclosing as route', () => {
    for (const [route, pencil, name] of [
        ['as pen do', 'trace Q', 'pen'],
        ['as pen world do', 'trace Q', 'host'],
        ['as pen paper do', 'trace Q', 'paper'],
        ['as pen world do', 'trace Q paper', 'paper'],
    ]) {
        const w = walk(`jmpto 10 0
let paper
jmpto 0 0
let M
let Q = (M.x/2,M.y/2)
${route}
  ${pencil}
end
as M do
  arc (120/(2*pi)) 360
end`)
        const [trace] = w.point('Q').plots
        assert.equal(trace.paper.name, name)
        const [world] = trace.read().runs
        const [mark] = takeSync(trace.paper).filter(m => m.type === 'pathmark')
        assert.equal(world.length, 49)
        near(mark.runs[0][0], [name === 'paper' ? -10 : 0, 0, 0], 'local departure')
        near(world[0], [0, 0, 0], 'common world departure')
    }
})
test('factoring through named scalars and a coordinate does not change the observation', () => {
    for (const move of ['arc (120/(2*pi)) 360', 'speed 120\n  arc (120/(2*pi)) 360']) {
        const w = walk(circle(move).replace('let Q = (M.x/2,M.y/2,0)', `let scaleBy = 2
let horizontal = M.x/scaleBy
let foot = (horizontal,0,0)
let vertical = M.y/scaleBy
let Q = (foot.x,vertical,0)`))
        w.advance(1000)
        compare(w, 49)
    }
})
test('the observer needs neither a mechanical follower nor a pencil on the source', () => {
    for (const speed of ['', 'speed 120']) {
        const w = walk(`let M
let Q = (M.x/2,M.y/2,0)
let reading = trace Q
as M do
  ${speed}
  arc (120/(2*pi)) 360
end`)
        w.advance(1000)
        assert.equal(runs(w)[0].length, 49)
    }
})

test('a fixed center stops the hand response, regardless of spelling, neighboring arms or pencils', () => {
    const centers = ['let O=(0,0,0)', 'let O\nlet O.y=0\nlet O.x=0\nlet O.z=0',
        'let O\nlet O.x>=0\nlet O.z=0\nlet O.y=0\nlet O.x<=0']
    let reference
    for (const center of centers) for (const branch of ['', 'let F\nlet distance(O,F)=3']) {
        for (const ink of ['', 'let original=trace M\nlet reading=trace Q']) {
            const w = walk([center, 'jmpto 5 0', 'let M', 'let distance(M,O)=5', 'let M.z=0', branch,
                'let Q=(M.x,M.y,M.z)', ink].join('\n'))
            const answer = w.s.requestMotion(w.point('M'), at(0,9), w.s.motionRevision, 'world', { drag: true })
            assert.equal(answer.kind, 'accept', center)
            w.advance(0)
            near(worldOf(w.point('M')), [0,5,0])
            assert.deepEqual(answer.motion.followed, [])
            if (!ink) continue
            reference ??= runs(w, 'original')
            assert.ok(reference[0].length > 2)
            for (const name of ['original', 'reading']) {
                const path = runs(w, name)
                assert.deepEqual(path.map(r => r.length), reference.map(r => r.length), center + branch)
                path[0].forEach((p, i) => near(p, reference[0][i]))
            }
        }
    }
})

test('a drag lends its departure frame to the graph, with or without a pencil on the hand', () => {
    for (const pencil of ['', 'let ink=trace P']) {
        const w = walk(`jmpto 3 0
lt 90
let P
home
let P.z=0
${pencil}
let Q=(P.x,P.x*P.x/10,0)
let reading=trace Q`)
        for (const x of [13,23]) {
            assert.equal(w.s.requestMotion(w.point('P'), at(x), w.s.motionRevision, 'world', { drag: true }).kind, 'accept')
            w.advance(0)
        }
        const graph = runs(w)
        assert.equal(graph.length, 1)
        near(graph[0][0], [3,0.9,0])
        near(graph[0].at(-1), [23,52.9,0])
        for (const x of [8,18]) assert.ok(incidence(w.s.readScalar('reading').value, [x,x*x/10,0]))
        for (const [x,y] of graph[0]) assert.ok(Math.abs(y-x*x/10) < 1e-9)
    }
})

test('a drag and a walk through the same half turn trace the same outer circle of a torus', () => {
    const source = `let P
let P.z=0
let u=P.x
let v=P.y
let Q=((3+cos(v))*cos(u),(3+cos(v))*sin(u),sin(v))
let reading=trace Q`
    const hand = walk(source)
    const step = walk(source + '\nas P do\n  fw 180\nend')
    assert.equal(hand.s.requestMotion(hand.point('P'), at(180), hand.s.motionRevision, 'world', { drag: true }).kind, 'accept')
    hand.advance(0)
    const expected = runs(step), actual = runs(hand)
    assert.equal(expected.length, 1)
    assert.equal(actual.length, 1)
    assert.equal(actual[0].length, expected[0].length)
    expected[0].forEach((p,i) => near(actual[0][i], p))
    const ink = hand.s.readScalar('reading').value
    assert.ok(incidence(ink, [0,4,0]))
    assert.equal(incidence(ink, [0,0,0]), false)
})

test('reset visits home without lending a return arc to either pencil', () => {
    for (const cut of ['', 'let M.z=0']) {
        const w = walk(`let O=(0,0)
jmpto 5 0
let M
home
let distance(M,O)=5
${cut}
let Q=(M.x,M.y,M.z)
let ink=trace M
let reading=trace Q`)
        const { s } = w, m = w.point('M')
        assert.equal(s.requestMotion(m, at(-5,5), s.motionRevision, null, { drag: true }).kind, 'accept')
        w.advance(0)
        const outward = ['ink','reading'].map(name => [name, runs(w, name)])
        for (const [, prefix] of outward) assert.equal(prefix.length, cut ? 1 : 2)
        assert.equal(s.requestMotion(m, s.handHome(m), s.motionRevision, null, { reset: true }).kind, 'accept')
        w.advance(0)
        for (const [name, prefix] of outward) assert.deepEqual(runs(w, name), [...prefix, [[5,0,0]]])
    }
})

test('a sphere drag with no certified interior gives the same contacts to a point and its copy', () => {
    for (const pencils of [['M'], ['Q'], ['M', 'Q']]) {
        const w = walk(['let O=(0,0)', 'jmpto 5 0', 'let M', 'let distance(M,O)=5', 'let Q=(M.x,M.y,M.z)',
            ...pencils.map(n => 'let ink' + n + '=trace ' + n)].join('\n'))
        const answer = w.s.requestMotion(w.point('M'), at(0,5), w.s.motionRevision, 'world', { drag: true })
        assert.equal(answer.kind, 'accept')
        w.advance(0)
        for (const n of pencils) assert.deepEqual(runs(w, 'ink' + n), [[[5,0,0]], [[0,5,0]]])
    }
})
test('the two sides of the hand circle carry the shadow and its graph through both returns', () => {
    const w = walk(readFileSync(new URL('../../../scripts/play/rungs/pencil-shadow.plang', import.meta.url), 'utf8'))
    for (const side of [1, -1]) {
        w.move('M', side * 30, side * -40)
        w.advance(0)
        const prefix = runs(w, 'shadow')[0].length
        w.move('M', side * 30, side * 40)
        w.advance(0)
        const visit = runs(w, 'shadow')[0].slice(prefix - 1)
        assert.ok(Math.abs(travel(visit) - 40) < 1e-8)
        near(visit[0], visit.at(-1), 'return')
        assert.ok(runs(w, 'graph')[0].some(p => distance(p, [side * 50, -65, 0]) < 1e-8))
    }
})
test('a short hand arc has one seed cell, not a whole turn of probes', () => {
    const w = walk(`let M
let M.distance = 50
let M.z = 0
let Q = (M.x/2,M.y/2,0)
let original = trace M
let reading = trace Q`)
    w.move('M', 50 * Math.cos(0.05), 50 * Math.sin(0.05))
    w.advance(0)
    assert.equal(runs(w, 'original')[0].length, 2)
    assert.equal(runs(w)[0].length, 2)
})
test('equal hand endpoints do not erase the middle of a circular projection', () => {
    const w = walk(`jmpto 30 -40
let M
jmpto 0 0
let M.distance = 50
let M.z = 0
let S = (M.x,0,0)
let reading = trace S`)
    const before = w.s.motionRevision
    assert.equal(w.s.requestMotion(w.point('M'), {
        ...w.point('M').transform.deref(), position: [30, 40, 0],
    }, before, 'world').kind, 'accept')
    w.advance(0)
    const [run] = runs(w)
    near(run[0], [30, 0, 0], 'departure')
    near(run.at(-1), run[0], 'return')
    assert.ok(run.some(p => Math.abs(p[0] - 50) < 1e-8))
    assert.ok(Math.abs(travel(run) - 40) < 1e-8)
    const bare = walk('jmpto 30 -40\nlet M\njmpto 0 0\nlet M.distance = 50\nlet M.z = 0\nlet S = (M.x,0,0)')
    bare.s.requestMotion(bare.point('M'), {
        ...bare.point('M').transform.deref(), position: [30, 40, 0],
    }, bare.s.motionRevision, 'world')
    bare.advance(0)
    assert.equal(w.s.motionRevision, bare.s.motionRevision)
})

test('an identity reading cannot join two isolated choices, even through a scalar and a second point', () => {
    for (const cut of ['let M.x = 30', '']) {
        const w = walk(`jmpto 30 -40
let M
jmpto 0 0
let M.distance = 50
let M.z = 0
${cut}
let ordinate = M.y
let R = (M.x,ordinate,0)
let Q = (R.x,R.y,0)
let reading = trace Q`)
        for (const y of [40, -40]) {
            assert.equal(w.s.requestMotion(w.point('M'), at(30, y), w.s.motionRevision, 'world').kind, 'accept')
            w.advance(0)
        }
        const path = w.s.readScalar('reading').value
        assert.equal(incidence(path, [30, 0, 0]), false)
        if (cut) assert.deepEqual(path.runs, [[[30,-40,0]], [[30,40,0]], [[30,-40,0]]])
        else assert.ok(path.runs.length === 1 && path.runs[0].length > 3)
    }
})

const graph = (expression, move) => `let M
let Q = (M.x,${expression},0)
let reading = trace Q
as M do
  ${move}
end`

test('a straight drawing step supplies the same graph with or without a clock', () => {
    const expected = runs(walk(graph('M.x^2', 'fw 12')))
    for (const move of ['fw 12', 'goto 12 0', 'speed 12\n  fw 12', 'speed 12\n  goto 12 0']) {
        const source = graph('M.x^2', move)
        const w = walk(source), bare = walk(source.replace('let reading = trace Q', ''))
        w.advance(1000)
        bare.advance(1000)
        assert.equal(w.s.motionRevision, bare.s.motionRevision)
        assert.deepEqual(runs(w), expected, move)
        const ink = w.s.readScalar('reading').value
        assert.ok(incidence(ink, [6,36,0]))
        assert.ok(!incidence(ink, [6,72,0]))
    }
})

test('a legal instant landing does not license a coordinate to interpolate an unsupported trip', () => {
    const source = `jmpto -6 0
let M
let A = (0,8)
let distance(M,A) = 10
let Q = (M.x,M.x^2,0)
let reading = trace Q
as M do
  jmp 12
end`
    const w = walk(source), bare = walk(source.replace('let reading = trace Q', ''))
    near(worldOf(w.point('M')), [6,0,0], 'legal landing')
    assert.equal(w.s.motionRevision, bare.s.motionRevision)
    assert.deepEqual(runs(w), [[[-6,36,0]], [[6,36,0]]])
})

test('a missing reading survives factoring and a second step without an intermediate publication', () => {
    for (const move of ['fw 6\n  fw 6', 'fw 12\n  jmp 1', 'fw 12\n  jmp 1\n  fw 1']) {
        const source = graph('R.y', move).replace('let Q', 'let h = 1/(M.x-6)\nlet R = (M.x,h,0)\nlet Q')
        const w = walk(source)
        const ink = w.s.readScalar('reading').value
        assert.ok(!incidence(ink, [6,0,0]))
        assert.ok(ink.runs.length >= 2, move)
        assert.ok(ink.runs.every(run => run.every(p => p[1] * run[0][1] > 0)))
    }
})
test('a function replacement withdraws a borrowed view through a named intermediate', () => {
    const w = walk('fn half(t) t/2\n' + circle('speed 120\n  arc (120/(2*pi)) 360')
        .replace('let Q = (M.x/2,M.y/2,0)', 'let h = half(M.x)\nlet Q = (h,M.y/2,0)') +
        '\nwait 0.25\nfn half(t) t/3')
    const [trace] = w.point('Q').plots
    w.advance(100)
    assert.ok(trace.preview(100))
    w.advance(300)
    assert.equal(trace.preview(300), null)
    w.advance(1000)
    assert.deepEqual(runs(w), [])
})
test('a literal pin and a pure function are substitutable in a coordinate, including inside a closed passage', () => {
    for (const move of ['arc (120/(2*pi)) 360', 'speed 120\n  arc (120/(2*pi)) 360']) {
        const w = walk('fn half(t) t/2\n' + circle(move).replace('(M.x/2,M.y/2,0)', '(half(A.x+M.x),half(A.y+M.y),0)'))
        w.advance(1000)
        compare(w, 49)
    }
})
test('a cut just before or after a step does not split the same tread twice', () => {
    for (const t of [41.2, 41.5, 41.7, 350]) {
        const w = walk(graph('round(M.x)', 'speed 12\n  fw 12'))
        w.advance(t)
        w.cut('M', t)({ armed: false })
        w.advance(1001)
        const pieces = runs(w)
        assert.equal(pieces.length, 13, String(t))
        pieces.forEach((r, i) => assert.ok(r.every(([,y]) => y === i)))
    }
})
test('a staircase has horizontal treads, not short ramps, regardless of the height of a step', () => {
    for (const move of ['fw 12', 'speed 12\n  fw 12', 'fw 12']) {
        for (const expr of ['round(M.x)', 'round(M.x)/1000', 'round(M.x,2)']) {
            const w = walk(graph(expr, move))
            w.advance(1000)
            const stairs = runs(w)
            assert.equal(stairs.length, expr.includes(',2') ? 7 : 13, expr)
            assert.ok(stairs.every(r => r.every(p => p[1] === r[0][1])))
            assert.equal(incidence(w.s.readScalar('reading').value, [0.46875,0.5,0]), false)
        }
    }
})

test('a discrete reading remembers each visited value once, even when no tread has length', () => {
    for (const move of ['fw 12', 'speed 12\n  fw 12']) {
        const w = walk(graph('round(M.x)', move).replace('(M.x,round', '(0,round'), { traceMax: 13 })
        w.advance(1000)
        assert.deepEqual(runs(w), Array.from({ length: 13 }, (_, i) => [[0,i,0]]))
    }
    const w = walk(graph('mod(M.x,3)', 'fw 12'))
    assert.deepEqual(runs(w).at(-1), [[12,0,0]], 'the last exact wrap still visits zero')
})
test('the quotient chooses the branch for mod and integer division in either direction', () => {
    for (const expr of ['mod(M.x,3)', 'M.x//3', 'mod(-M.x,3)', 'M.x//-3']) {
        const w = walk(graph(expr, 'speed 12\n  fw 11'))
        w.advance(1000)
        const pieces = runs(w)
        const negative = expr.includes('-')
        assert.equal(pieces.length, negative ? 5 : 4, expr)
        if (negative) assert.deepEqual(pieces[0], [[0,0,0]], 'zero precedes the first negative quotient')
        for (const piece of pieces) {
            const [[x,y]] = piece
            for (const [u,v] of piece) {
                if (expr.includes('//')) assert.equal(y, v)
                else assert.ok(Math.abs(Math.abs(v-y) - (u-x)) < 1e-9)
            }
        }
    }
})

test('a named vector lends the same curve, guard and hole as its inline components', () => {
    for (const [y, guard, move, counts] of [
        ['M.y', '', 'arc (120/pi) 180', [49]],
        ['M.y', 'let A.x<=1', 'arc (120/pi) 180', [1,1]],
        ['1/(M.x-6)', '', 'fw 12', null],
    ]) {
        const w = walk(`let M
let v=[M.x,${y},0]
let A=(0,0,0)+v
${guard}
let ink=trace A
let Q=(A.x,A.y,A.z)
let reading=trace Q
as M do
  speed 120
  ${move}
end`)
        w.advance(1000)
        for (const name of ['ink','reading']) {
            const paths = runs(w,name)
            if (counts) assert.deepEqual(paths.map(r=>r.length), counts)
            else {
                assert.equal(paths.length, 2)
                assert.ok(paths[0].every(([x]) => x < 6) && paths[1].every(([x]) => x > 6))
            }
        }
    }
})

test('a discarded dimension cannot split a projected line, even through a vector, a coauthor and a cut', () => {
    for (const extra of ['M.x//4','round(M.x/4)','1/(M.x-6)','0/(M.x-6)','tan(15*M.x)']) {
        const point = `(M.x,0,0,${extra})`
        for (const form of [
            `let A=${point}`, `let v=[M.x,0,0,${extra}]\nlet A=(0,0,0,0)+v`,
            `let d=${extra}\nlet A=(M.x,0,0,0,d)`,
            `let A=${point}\nas another do\nlet A.position=(M.x,0,0)\nend`,
            `let A=(M.x,0,0)\nas another do\nlet A.position=${point}\nend`,
        ]) {
            const w = walk(`let M
${form}
let ink=trace A
let Q=(A.x,A.y,A.z)
let reading=trace Q
as M do
  speed 12
  fw 12
end`)
            w.advance(500)
            w.cut('M',500)({ armed: false })
            w.advance(501)
            const placement = w.s.inspectPlacement(w.point('A'))
            assert.equal(placement.revisions[0].status,'satisfied',form)
            assert.deepEqual(placement.accepted,[6,0,0])
            w.advance(1000)
            for (const name of ['ink','reading'])
                assert.deepEqual(runs(w,name),[[[0,0,0],[6,0,0],[12,0,0]]],form)
        }
    }
})
test('a fourth component is still evidence when a comparison brings it back into view', () => {
    const w = walk(`let M
let v=[0,0,0,M.x//4]
let u=[0,0,0,1]
let hidden=(M.x,0,0,0)+v
let visible=(M.x,v==u,0)
let first=trace hidden
let second=trace visible
as M do
  speed 12
  fw 12
end`)
    w.advance(1000)
    assert.deepEqual(runs(w,'first'),[[[0,0,0],[12,0,0]]])
    const pieces = runs(w,'second')
    assert.deepEqual(pieces.map(r=>r[0][1]), [0,1,0,0])
    for (const piece of pieces) assert.ok(piece.every(p=>p[1]===piece[0][1]))
})
test('a removable hole survives a scalar, a coordinate and a second projection without cutting a sibling', () => {
    const w = walk(`let M
let d = M.x-6.1
let h = d/d
let R = (M.x,h,0)
let Q = (R.x,R.y,0)
let S = (M.x,abs(d),0)
let reading = trace Q
let other = trace S
as M do
  speed 12
  fw 12
end`)
    w.advance(1000)
    const [left, right] = runs(w)
    assert.equal(runs(w).length, 2)
    assert.ok(left.at(-1)[0] < 6.1 && right[0][0] > 6.1)
    assert.equal(incidence(w.s.readScalar('reading').value, [6.1,1,0]), false)
    assert.equal(runs(w, 'other').length, 1)
})

test('the chosen function body owns the domain, not the spelling at the call site', () => {
    for (const [definition, expression, n] of [
        ['fn bucket(t) round(t)', 'bucket(M.x)', 13],
        ['fn round(t) t*t', 'round(M.x)', 1],
        ['fn hole(t) t/t', 'hole(M.x-6.1)', 2],
    ]) {
        const w = walk(definition + '\n' + graph(expression, 'speed 12\n  fw 12'))
        w.advance(1000)
        assert.equal(runs(w).length, n, expression)
        if (n === 1) assert.ok(incidence(w.s.readScalar('reading').value, [6,36,0]))
    }
})
test('returning to the old position ends the absence before the next step', () => {
    const w = walk(`let rail = path((-5,0,0),(5,0,0))
jmpto -2 -2
let A
jmpto -2 2
let B
jmpto 0 0
let guide = path A B
let X = intersect(rail.path,guide.path)
let ink = trace X
let Y = (X.x,X.y,0)
let reading = trace Y`, { trace: true })
    for (const [x,y] of [[-2,-1], [-2,2], [0,2]]) {
        assert.equal(w.s.requestMotion(w.point('B'), at(x, y), w.s.motionRevision, 'world').kind, 'accept')
        w.advance(0)
    }
    for (const name of ['ink', 'reading']) assert.deepEqual(runs(w, name), [[[-2,0,0],[-1,0,0]]])
})
test('when an intersection disappears, neither it nor its image draws a bridge on return', () => {
    const w = walk(`let rail = path((-5,0,0),(5,0,0))
jmpto -2 -2
let A
jmpto -2 2
let B
jmpto 0 0
let guide = path A B
let X = intersect(rail.path,guide.path)
let ink = trace X
let Y = (X.x,X.y,0)
let reading = trace Y
wait 1
let screen = path((0,-1,0),(0,1,0))
let witness = intersect(ink.path,screen.path)`, { trace: true })
    for (const [name,x,y] of [['B',-2,-1], ['B',2,-1], ['A',2,-2], ['B',2,2]]) {
        assert.equal(w.s.requestMotion(w.point(name), at(x, y), w.s.motionRevision, 'world').kind, 'accept')
        w.advance(0)
    }
    w.advance(1001)
    for (const name of ['ink', 'reading']) {
        assert.deepEqual(runs(w, name), [[[-2,0,0]], [[2,0,0]]])
        assert.equal(incidence(w.s.readScalar(name).value, [0,0,0]), false)
    }
    assert.deepEqual(w.s.readScalar('witness').value.points, [])
})
test('gaps cost no places and cannot hide a truncated tail', () => {
    const source = graph('1/((M.x-3)*(M.x-6)*(M.x-9))', 'fw 12')
    const whole = runs(walk(source))
    assert.equal(whole.length, 4)
    const max = whole.flat().length
    assert.deepEqual(runs(walk(source, { traceMax: max })), whole)
    const s = buildWorld({ clock: () => 0, traceMax: max - 1 })
    s.hotSwapChild('host', fork('host', source))
    drive(s)
    assert.throws(() => s.readScalar('reading').value.runs, /trace exceeded/)
})
test('a pole separates two observed branches; another pencil keeps its own continuous reading', () => {
    for (const pole of [6, 6.1]) for (const move of ['fw 12', 'speed 12\n  fw 12', 'fw 12']) {
        const source = graph(`1/(M.x-${pole})`, move)
            .replace('as M do', 'let R = (M.x,M.x^2,0)\nlet other = trace R\nas M do')
        const w = walk(source)
        w.advance(1000)
        const ink = w.s.readScalar('reading').value
        assert.equal(ink.runs.length, 2, move + ' at ' + pole)
        const [left, right] = ink.runs
        assert.ok(left.length > 1 && right.length > 1)
        assert.ok(left.every(([x,y]) => x < pole && y < 0))
        assert.ok(right.every(([x,y]) => x > pole && y > 0))
        assert.ok(!incidence(ink, [pole,0,0]))
        assert.equal(runs(w, 'other').length, 1)
        assert.ok(incidence(w.s.readScalar('other').value, [6,36,0]))
    }
})
test('a straight source draws a parabola without publishing intermediate answers', () => {
    const source = `let M
let Q = (M.x,M.x^2,0)
let reading = trace Q
as M do
  speed 12
  fw 12
end`
    const w = walk(source), bare = walk(source.replace('let reading = trace Q', ''))
    const events = []
    w.s.readouts.watch(event => events.push(event))
    for (const t of [100, 250, 500, 750, 1000]) {
        w.advance(t)
        bare.advance(t)
        assert.equal(w.s.motionRevision, bare.s.motionRevision)
        near(worldOf(w.point('Q')), worldOf(bare.point('Q')), 'no borrowed writes')
    }
    const [run] = runs(w)
    assert.ok(run.length > 24)
    for (const [x, y] of run) assert.ok(Math.abs(x * x - y) < 1e-8)
    assert.equal(events.filter(e => e.drives?.kind === 'place').length, 1)
    const mark = takeSync(w.host).find(m => m.name === 'reading')
    assert.deepEqual(mark.runs, runs(w))
})

test('a cut inside the first refinement cell of a straight source preserves the original probes', () => {
    const source = `let M
let Q = (M.x,M.x^2,0)
let reading = trace Q
as M do
  speed 12
  fw 12
end`
    const whole = walk(source), split = walk(source)
    split.advance(9)
    split.cut('M', 9)({ armed: false })
    split.advance(1000)
    whole.advance(1000)
    const [before] = runs(whole), [after] = runs(split)
    assert.equal(after.length, before.length + 1)
    near(after[1], [0.108, 0.108 ** 2, 0], 'cut')
    for (const p of before) assert.ok(after.some(q => distance(p, q) < 1e-8))
})

test('two inputs on a common passage and an intermediate coordinate compose on translated paper', () => {
    const w = walk(`jmpto 10 0
let paper
jmpto 0 0
` + circle('speed 120\n  arc (120/(2*pi)) 360')
        .replace('let reading = trace Q', 'let R = (Q.x,H.y,0)\nlet reading = trace R paper'))
    w.advance(1000)
    compare(w, 49)
    const mark = takeSync(w.point('paper')).find(m => m.name === 'reading')
    const [local] = mark.runs, [world] = runs(w)
    local.forEach(([x,y,z], i) => near([x + 10,y,z], world[i], 'paper chart'))
})

test('a replacement or a new restriction revokes the borrowed view before landing', () => {
    for (const edit of ['let Q = (9,3,0)', 'let Q.x <= 1']) {
        const w = walk(circle('speed 120\n  arc (120/(2*pi)) 360') + '\nwait 0.25\n' + edit)
        const [trace] = w.point('Q').plots
        w.advance(100)
        assert.ok(trace.preview(100).length > 1)
        w.advance(300)
        assert.equal(trace.preview(300), null)
        w.advance(1000)
        assert.deepEqual(runs(w), [])
        assert.equal(runs(w, 'half')[0].length, 49)
    }
})
test('a scalar keeps its name but not an old right to speak for the passage', () => {
    const source = circle('speed 120\n  arc (120/(2*pi)) 360')
        .replace('let Q = (M.x/2,M.y/2,0)', 'let k = 2\nlet Q = (M.x/k,M.y/k,0)')
    const w = walk(source + '\nwait 0.25\nlet k = 4')
    const [trace] = w.point('Q').plots
    w.advance(100)
    assert.ok(trace.preview(100))
    w.advance(300)
    assert.equal(trace.preview(300), null)
    w.advance(1000)
    assert.deepEqual(runs(w), [])
})
const guardedArc = (guard, edit = '') => walk(`let M
let A=(M.x,M.y,0)
${guard}
let ink=trace A
let Q=(A.x,A.y,0)
let reading=trace Q
as M do
  speed 120
  arc (120/pi) 180
end
${edit}`)

test('a redundant guard preserves the orbit and its image, privately and at landing', () => {
    const plain = guardedArc('')
    const preview = [...plain.point('A').plots][0].preview(500)
    plain.advance(1000)
    const expected = runs(plain)
    assert.equal(expected[0].length, 49)
    for (const guard of ['let A.x<=1000', 'let A.x=M.x', 'let A.x<=M.x',
        'let top=M.y+1\nlet A.y<=top\nlet A.x=M.x']) {
        const w = guardedArc(guard)
        w.advance(500)
        for (const name of ['A', 'Q']) {
            assert.deepEqual([...w.point(name).plots][0].preview(500), preview, guard)
            assert.deepEqual(worldOf(w.point(name)), [0, 0, 0])
        }
        assert.deepEqual(runs(w), [])
        w.advance(1000)
        for (const name of ['ink', 'reading']) assert.deepEqual(runs(w, name), expected, guard)
    }
})

test('every live coauthor must agree along the borrowed arc, not just at its ends', () => {
    for (const [row, lengths] of [
        ['A.x<=M.x+1', [49]], ['A.position=(M.x,M.y,0)', [49]],
        ['A.x<=M.y', [1, 1]], ['A.position=(-M.x,M.y,0)', [1, 1]],
    ]) {
        const w = guardedArc(`as second do\nlet ${row}\nend`)
        w.advance(1000)
        assert.deepEqual(worldOf(w.point('A')), worldOf(w.point('M')))
        for (const name of ['ink', 'reading']) assert.deepEqual(runs(w, name).map(run => run.length), lengths, row)
    }
})

test('the absence of either point reading interrupts the shared trace and its image', () => {
    const x = ['B.x', 'B.x+0/(B.x-2)']
    for (const [first, second] of [x, x.toReversed()]) {
        const w = walk(`let B
let A
let A.position=(${first},0)
as other do
  let A.position=(${second},0)
end
let ink=trace A
let Q=(A.x,A.y,0)
let reading=trace Q`)
        for (const at of [2, 4]) {
            w.move('B', at, 0)
            w.advance(0)
        }
        for (const name of ['ink', 'reading']) assert.deepEqual(runs(w, name), [[[0,0,0]], [[4,0,0]]])
    }
})

test('legal endpoints cannot turn a forbidden or unknown interior into an arc or a chord', () => {
    for (const guard of ['let A.x<=1', 'let A.x=0', 'let A.x<=M.y', 'let A.x<=M.x+random']) {
        const w = guardedArc(guard)
        w.advance(500)
        for (const name of ['A', 'Q']) assert.equal([...w.point(name).plots][0].preview(500), null, guard)
        w.advance(1000)
        const end = worldOf(w.point('A'))
        assert.ok(end[1] > 70)
        for (const name of ['ink', 'reading']) assert.deepEqual(runs(w, name), [[[0, 0, 0]], [end]], guard)
    }
})

test('replacing a live or literal guard withdraws the preview without leaving a fallback chord', () => {
    for (const initial of ['let A.x<=1000', 'let A.x<=M.x+1']) {
        const w = guardedArc(initial, 'wait 0.25\nlet A.x<=1')
        const [trace] = w.point('A').plots
        assert.ok(trace.preview(100))
        w.advance(300)
        assert.equal(trace.preview(300), null)
        w.advance(1000)
        for (const name of ['ink', 'reading']) assert.deepEqual(runs(w, name).map(run => run.length), [1, 1])
    }
})

test('a later wall cannot erase a lawful prefix, even after looking beyond the wall', () => {
    const plain = guardedArc(''), capped = guardedArc('let A.y<=20')
    for (const w of [plain,capped]) {
        w.advance(200)
        for (const name of ['A','Q']) {
            const [trace] = w.point(name).plots
            if (w === capped) assert.equal(trace.preview(900), null)
            assert.deepEqual(trace.preview(200), [...plain.point(name).plots][0].preview(200))
        }
    }
    for (const w of [plain,capped]) {
        w.cut('M',200)({ armed: false })
        w.advance(201)
    }
    for (const name of ['ink','reading']) {
        assert.ok(runs(plain,name)[0].length > 2)
        assert.deepEqual(runs(capped,name), runs(plain,name))
    }
    capped.advance(1000)
    assert.deepEqual(runs(capped,'ink'), runs(plain,'ink'))
})
test('cuts can resume a permitted suffix without reconnecting the withheld prefix in an image', () => {
    for (const [guard, expected] of [['let A.x=M.x', [49]], ['let A.x<=M.y', [1, 25]]]) {
        const w = guardedArc(guard)
        for (const ms of [125, 500, 750]) {
            w.advance(ms)
            w.cut('M', ms)({ armed: false })
            w.advance(ms)
        }
        w.advance(1000)
        assert.deepEqual(runs(w).map(run => run.length), expected)
        assert.deepEqual(runs(w), runs(w, 'ink'))
    }
})

test('look for the minimum clearance even when the projected arc itself needs no more vertices', () => {
    for (const [op, sign] of [['<=', '+'], ['>=', '-']]) {
        for (const [margin, lengths] of [[-0.2, [1, 1]], [0, [49]], [0.2, [49]]]) {
            const w = guardedArc(`let d=M.y-40\nlet A.x${op}M.x${sign}(d*d+(${margin}))`)
            w.advance(1000)
            for (const name of ['ink', 'reading']) assert.deepEqual(runs(w, name).map(run => run.length), lengths)
        }
    }
})

const narrow = 'let A.x<=M.x+1-2/(1+((M.y-40)*100)^2)'

test('a second pencil cannot lend its private clearance probes to an unrelated curve', () => {
    const plain = guardedArc(narrow)
    const pair = guardedArc(narrow + '\nlet R=(M.x,M.y,0)\nlet R.y<=M.y+(M.y-40)^2\nlet extra=trace R')
    plain.advance(1000)
    pair.advance(1000)
    for (const name of ['ink', 'reading']) assert.deepEqual(runs(pair, name), runs(plain, name))
    assert.equal(runs(pair, 'extra')[0].length, 49)
})

test('a preview can discover a narrow forbidden sample without changing a later reading', () => {
    const w = guardedArc(narrow)
    const [trace] = w.point('A').plots
    const earlier = trace.preview(500)
    assert.ok(earlier)
    assert.equal(trace.preview(515), null)
    assert.deepEqual(trace.preview(500), earlier)
    w.cut('M', 515)({ armed: false })
    w.advance(515)
    for (const name of ['ink', 'reading']) assert.deepEqual(runs(w, name), [])
})

test('returning to an old but still refused position cannot close a gap', () => {
    const w = walk(`let B
let N
let A=(B.x,1/(B.x-2),0)
let A.x<=1/(N.x-1)+10
let ink=trace A
let Q=(A.x,0,0)
let reading=trace Q`)
    w.move('B', 2, 0)
    w.advance(0)
    w.move('B', 0, 0)
    w.move('N', 1, 0)
    w.advance(0)
    w.move('N', 2, 0)
    w.move('B', 1, 0)
    w.advance(0)
    for (const name of ['ink', 'reading']) assert.deepEqual(runs(w, name).map(run => run.length), [1, 1])
})

test('a retired ceiling restricts the whole passage at its last installed value', () => {
    for (const [margin, lengths] of [[1, [1, 1]], [1000, [49]]]) {
        const w = walk(`let M
let A=(M.x,M.y,0)
let A.x<=M.x+${margin}
let ink=trace A
wait 0.2
as M do
  speed 120
  arc (120/pi) 180
end`)
        const ceiling = w.s.laws.active().find(law => law.feature === 'coordinate')
        assert.ok(w.s.readouts.retire(w.host.id, ceiling.address))
        w.advance(1200)
        assert.deepEqual(runs(w, 'ink').map(run => run.length), lengths)
    }
})

test('an obstructed coordinate cannot borrow the input’s excursion as permission', () => {
    const w = walk(circle('speed 120\n  arc (120/(2*pi)) 360').replace('let reading', 'let Q.x <= 1\nlet reading'))
    w.advance(500)
    assert.equal([...w.point('Q').plots][0].preview(500), null)
    w.advance(1000)
    assert.deepEqual(runs(w), [])
    assert.equal(runs(w, 'half')[0].length, 49)
})
