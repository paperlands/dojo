import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { incidence } from '../../../assets/js/turtling/geometry.js'
import { walk } from './walk.mjs'
import { worldOf } from './harness.mjs'

const axes = y => `let A
let A.x=M.x
let A.y=${y}
let A.z=0`
const together = y => `let A=(M.x,${y},0)`

function draw(rows, { move = 'speed 12\nfw 12', edit = '', ink = true } = {}) {
    const w = walk(`let M
${rows}
let Q=(A.x,A.y,A.z)
${ink ? 'let direct=trace A\nlet copy=trace Q' : ''}
as M do
  ${move}
end
${edit}`)
    const point = w.point('A')
    const positions = []
    w.s.onAcceptedChange(() => {
        const p = worldOf(point)
        if (!positions.length || p.some((x, i) => x !== positions.at(-1)[i])) positions.push(p)
    })
    const preview = (t, name = 'A') => [...w.point(name).plots][0].preview(t)
    const path = (name = 'direct') => w.s.readScalar(name).value
    const land = () => {
        w.advance(1000)
        return { positions, revision: w.s.motionRevision, place: worldOf(point), image: worldOf(w.point('Q')) }
    }
    return { ...w, preview, path, land }
}

test('a pencil on the rounded image sees thirteen treads while neither ordinate changes at the ends', () => {
    const code = readFileSync(new URL('../../../scripts/play/rungs/wave-and-steps.plang', import.meta.url), 'utf8')
    const w = walk(code + '\nas M do\n  speed 90\n  fw 360\nend')
    w.advance(2000)
    for (const name of ['blue', 'goldSteps']) assert.deepEqual(w.s.readScalar(name).value.runs, [])
    w.advance(4000)
    const blue = w.s.readScalar('blue').value.runs
    const gold = w.s.readScalar('goldSteps').value.runs
    assert.equal(blue.length, 1)
    assert.ok(blue[0].some(([,y]) => y > 71) && blue[0].some(([,y]) => y < -71))
    assert.deepEqual(gold.map(run => run[0][1]), [0,-24,-48,-72,-48,-24,0,24,48,72,48,24,0])
    assert.ok(gold.every(run => run.every(([,y]) => y === run[0][1])))
})
test('independent coordinates can read one parabola without publishing one joint replacement', () => {
    const rows = axes('M.x^2')
    const bare = draw(rows, { ink: false })
    const point = draw(together('M.x^2'))
    const w = draw(rows)
    for (const t of [160, 500, 890]) {
        w.advance(t)
        point.advance(t)
        bare.advance(t)
        for (const name of ['A', 'Q']) assert.deepEqual(w.preview(t, name), point.preview(t), name)
        assert.deepEqual(w.path().runs, [])
    }
    point.land()
    const receipt = w.land()
    assert.deepEqual(receipt, bare.land())
    assert.deepEqual(receipt.positions, [[0,0,0],[12,0,0],[12,144,0]])
    for (const name of ['direct', 'copy']) {
        assert.deepEqual(w.path(name).runs, point.path().runs)
        assert.ok(incidence(w.path(name), [6,36,0]))
        assert.ok(!incidence(w.path(name), [12,0,0]))
    }
})

test('axis order, a scalar and a second declaring scope do not decide the path', () => {
    for (const rows of [
        'let A\nlet A.z=0\nlet A.y=M.x^2\nlet A.x=M.x',
        'let A\nlet a=M.x\nlet A.x=a\nas other do\nlet A.y=a^2\nend\nlet A.z=0',
        axes('M.x^2') + '\nlet A.y<=M.x^2+1',
    ]) {
        const w = draw(rows, { move: 'fw 12' })
        const point = draw(together('M.x^2'), { move: 'fw 12' })
        w.land(); point.land()
        assert.deepEqual(w.path().runs, point.path().runs, rows)
        assert.deepEqual(w.path('copy').runs, point.path().runs, rows)
    }
})

test('an extra point may delay an axis without turning a private corner into the journey', () => {
    for (const rows of [
        'let B=(M.x,0,0)\n' + axes('B.x^2'),
        'let B=(M.x,0,0)\nlet D=(B.x,0,0)\n' + axes('D.x^2'),
    ]) {
        const w = draw(rows), plain = draw(together('M.x^2'))
        assert.deepEqual(w.land(), draw(rows, { ink: false }).land())
        plain.land()
        for (const name of ['direct', 'copy']) assert.deepEqual(w.path(name).runs, plain.path().runs)
    }
})

test('cuts and adjacent steps restrict a coordinate picture on the same grid', () => {
    for (const move of ['speed 12\nfw 12', 'fw 6\nfw 6']) {
        const w = draw(axes('round(M.x)'), { move })
        const plain = draw(together('round(M.x)'), { move })
        for (const scene of [w, plain]) {
            if (move.startsWith('speed')) {
                scene.advance(350)
                scene.cut('M', 350)({ armed: false })
            }
            scene.land()
        }
        for (const name of ['direct', 'copy']) assert.deepEqual(w.path(name).runs, plain.path().runs)
    }
})

test('replacement of even the fixed axis revokes the entire borrowed picture', () => {
    const w = draw(axes('M.x^2'), { edit: 'wait 0.25\nlet A.z=2' })
    assert.ok(w.preview(100))
    w.advance(300)
    for (const name of ['A', 'Q']) assert.equal(w.preview(300, name), null)
    assert.deepEqual(w.land().place, [12,144,2])
    assert.ok(!incidence(w.path(), [6,36,0]))
})
test('a pole and a staircase survive separate equalities and a second observer', () => {
    for (const y of ['1/(M.x-6)', 'round(M.x)']) {
        const w = draw(axes(y)), point = draw(together(y))
        w.land(); point.land()
        for (const name of ['direct', 'copy']) assert.deepEqual(w.path(name).runs, point.path().runs, y)
    }
})

test('a refused or absent ordinate cannot veto the abscissa or lend it a fictitious interior', () => {
    for (const rows of [axes('M.x^2') + '\nlet A.y<=1', axes('1/(M.x-12)')]) {
        const w = draw(rows)
        const result = w.land()
        assert.deepEqual(result, draw(rows, { ink: false }).land())
        assert.equal(result.place[0], 12)
        assert.equal(result.place[1], result.positions[0][1])
        assert.deepEqual(result.image, result.place)
        for (const name of ['direct', 'copy']) {
            assert.equal(w.path(name).runs.at(-1)?.at(-1)?.[0], 12)
            assert.ok(!incidence(w.path(name), [6,36,0]))
            assert.ok(!incidence(w.path(name), [6,result.place[1],0]))
        }
    }
})

test('the curve includes a closed excursion even when its coordinate writers owe no new landing', () => {
    const options = { move: 'speed 120\narc (120/(2*pi)) 360' }
    const w = draw(axes('M.y'), options), point = draw(together('M.y'), options)
    w.land(); point.land()
    assert.ok(point.path().runs[0].length > 24)
    assert.deepEqual(w.path().runs, point.path().runs)
    assert.deepEqual(w.path('copy').runs, point.path().runs)
})

test('three fixed equalities can supply a literal origin to another curve', () => {
    const w = draw('let O\nlet O.x=0\nlet O.y=0\nlet O.z=0\nlet A=(M.x,M.x^2+O.y,0)')
    const plain = draw(together('M.x^2'))
    assert.deepEqual(w.preview(500), plain.preview(500))
    w.land(); plain.land()
    assert.deepEqual(w.path().runs, plain.path().runs)
})

test('two independent clocks do not lend the pencil one parameter', () => {
    const w = draw('let N\n' + axes('N.x^2'), { edit: 'as N do\n speed 6\n fw 6\nend' })
    w.advance(400)
    assert.equal(w.preview(400), null)
    assert.equal(w.preview(400, 'Q'), null)
    assert.deepEqual(w.land().place, [12,36,0])
})

test('two pencils cannot vote a refused ordinate into the world', () => {
    const rows = axes('M.x^2') + '\nlet A.y<=1'
    const w = draw(rows + '\nlet extra=trace A')
    const noInk = draw(rows, { ink: false })
    assert.deepEqual(w.land(), noInk.land())
    assert.deepEqual(w.path('extra').runs, w.path().runs)
    assert.deepEqual(w.path().runs, [[[0,0,0]], [[12,0,0]]])
})
test('a depth fixed by two limits preserves both a legal stroke and a forbidden interior', () => {
    for (const z of [0, -2]) for (const sign of ['<=', '>=']) {
        const other = sign === '<=' ? '>=' : '<='
        const limits = `let A.z${sign}${z}\nlet A.z${other}${z}`
        for (const ceiling of ['M.x^2/12', '2*M.x-M.x^2/12']) {
            const rows = depth => `let A\nlet A.x=0\nlet A.y=M.x\n${depth}\nlet A.y<=${ceiling}`
            const w = draw(rows(limits)), control = draw(rows(`let A.z=${z}`))
            for (const name of ['A', 'Q']) assert.deepEqual(w.preview(500, name), control.preview(500, name))
            assert.deepEqual(w.land().place, [0,12,z])
            control.land()
            for (const name of ['direct', 'copy']) {
                assert.deepEqual(w.path(name).runs, control.path(name).runs)
                assert.equal(incidence(w.path(name), [0,6,z]), ceiling.startsWith('2*'))
            }
        }
    }
})

test('an open, thin or driven depth cannot supply the middle of a trip', () => {
    for (const depth of ['', 'let A.z<=0', 'let A.z>=0\nlet A.z<=0.000000001',
        'let A.z>=M.y\nlet A.z<=0', 'let N\nlet A.z>=M.y\nlet A.z<=N.x']) {
        const w = draw('let A\nlet A.x=0\nlet A.y=M.x\n' + depth)
        assert.equal(w.preview(500), null, depth)
        w.land()
        for (const name of ['direct', 'copy']) {
            assert.deepEqual(w.path(name).runs, [[[0,0,0]], [[0,12,0]]], depth)
        }
    }
})

test('replacing a static depth contributor with an equal limit ends the loan', () => {
    const w = draw('let A\nlet A.x=0\nlet A.y=M.x\nlet A.z<=0\nlet A.z>=0',
        { edit: 'wait 0.25\nlet A.z<=0' })
    assert.ok(w.preview(100))
    w.advance(300)
    for (const name of ['A', 'Q']) assert.equal(w.preview(300, name), null)
    w.land()
    for (const name of ['direct', 'copy']) assert.ok(!incidence(w.path(name), [0,6,0]))
})
test('a travelling limit can release a point without supplying a journey for its ordinate', () => {
    for (const rows of [axes('M.x^2'), together('M.x^2')]) {
        const w = draw('let H\n' + rows + '\nlet A.y<=100+H.x', {
            edit: 'wait 2\nas H do\n  speed 100\n  fw 100\nend',
        })
        w.advance(1000)
        w.advance(3000)
        assert.deepEqual(worldOf(w.point('A')), [12,144,0])
        for (const name of ['direct', 'copy']) {
            assert.ok(!incidence(w.path(name), [12,72,0]))
            assert.ok(!incidence(w.path(name), [6,72,0]))
            assert.deepEqual(w.path(name).runs.at(-1), [[12,144,0]])
        }
    }
})
test('reinstalling a coauthor cannot change which passage reaches the pencil', () => {
    for (const [seat, term] of [['let A=(M.x,M.y,0)', 'let A.position=(M.x,M.y,0)'],
        ['let A\nlet A.x=M.x\nlet A.y=M.y\nlet A.z=0', 'let A.x=M.x']]) {
        for (const guard of ['', 'let A.x<=M.y']) {
            const source = [seat,'as two do',term,guard,'end'].join('\n')
            const run = rows => {
                const w = draw(rows, { move: 'speed 120\narc (120/pi) 180' })
                w.land()
                return [w.path().runs, w.path('copy').runs]
            }
            const control = run(source)
            const revised = run(source + '\n' + term)
            assert.deepEqual(revised, control)
            for (const runs of revised) {
                if (guard) assert.ok(runs.length && runs.every(r => r.length === 1))
                else assert.ok(runs[0].length > 2)
            }
        }
    }
})

test('a sampled position and a driven interval keep dependencies without lending an interior', () => {
    for (const [rows, move] of [
        ['let A\nlet A.position=(M.x+0*random,M.y,0)\nlet A.x<=1', 'speed 120\narc (120/pi) 180'],
        ['let A\nlet A.x<=M.x\nlet A.x>=M.x\nlet A.y<=1/(M.x-6)\nlet A.y>=1/(M.x-6)\nlet A.z=0', 'speed 12\nfw 12'],
    ]) {
        const w = draw(rows, { move })
        w.land()
        for (const name of ['direct','copy']) {
            const runs = w.path(name).runs
            assert.ok(runs.length >= 2 && runs.every(r => r.length === 1), rows)
        }
    }
})
test('an unbound depth is not silently turned into a pin', () => {
    const w = draw('let A\nlet A.x=M.x\nlet A.y=M.x^2')
    assert.equal(w.preview(500), null)
    assert.equal(w.preview(500, 'Q'), null)
})
