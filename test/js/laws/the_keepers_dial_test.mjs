import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { worldOf } from './harness.mjs'
import { near, walk } from './walk.mjs'

const dial = readFileSync(new URL('../../../scripts/play/rungs/the-keepers-dial.plang', import.meta.url), 'utf8')
const degrees = ([x,y]) => (Math.round(Math.atan2(y,x)*180/Math.PI) + 360) % 360

function play(source, trials = 9) {
    let letters = []
    const { point, advance, s } = walk(source, { trace: true, onShout: (who, word, value) => {
        if (who === 'keeper') letters.push([word, Number(value)])
    } })
    const keeper = point('keeper'), C = keeper.children.get('C')
    const ink = name => s.readPlace(['host', name], 'path').value.runs
    const answer = name => {
        const strokes = ink(name)
        assert.equal(strokes.length, log.length+1)
        const [[x, y], [u, v]] = strokes.at(-1)
        assert.equal((x+u)/2, 14*(log.length-4))
        return Number(v > y)
    }
    const log = []
    for (let j = 0; j < trials; j++) {
        const at = ms => advance(2000*j+ms)
        const events = word => letters.filter(([key]) => key === word).map(([,v]) => v)
        letters = []
        at(62.5)
        const forecast = answer('prediction')
        assert.deepEqual(events('forecast'), [forecast])
        assert.deepEqual(events('survey'), [])
        const surveyed = degrees(s.readouts.value(s.bindings.readoutId(keeper,'dial')).runs[0][0])
        const edge = s.readScalar('dye').value.runs[0]
        const visibleDye = edge.some(([x,y]) => x*x+y*y > 3100.00001)
        at(812.5)
        const permit = answer('decision')
        assert.deepEqual(events('permit'), [permit])
        assert.deepEqual(events('survey'), forecast ? [surveyed] : [])
        near(worldOf(C), [60,-86,0], 'meeting')
        at(1875)
        assert.equal(C, keeper.children.get('C'))
        assert.equal(C, s.bindings.raw(keeper,'old'))
        near(worldOf(C), [permit ? 60 : 20,-86,0], 'next movement')
        log.push({
            forecast, permit, visibleDye, edge, added: events('add'),
            consulted: events('consult').map(a => (Math.round(a)+360)%360),
            marks: ink('needle').map(([p]) => degrees(p)),
        })
    }
    return log
}

test('the keeper draws only after a missed witness and consults the drawing before any fresh survey', () => {
    const log = play(dial)
    assert.deepEqual(log.map(row => row.forecast), [1,0,1,0,0,1,1,0,1])
    assert.deepEqual(log.map(row => row.permit), [0,0,0,0,0,1,0,0,1])
    assert.deepEqual(log.map(row => row.visibleDye), [true,true,true,true,true,true,true,true,false])
    assert.deepEqual(log.map(row => row.added), [[270],[],[90],[],[],[],[45],[],[]])
    let marks = []
    for (const row of log) {
        assert.deepEqual(row.consulted, marks)
        marks = marks.concat(row.added)
        assert.deepEqual(row.marks, marks)
    }
    assert.deepEqual(log[4].edge, log[0].edge)
    assert.deepEqual(log[5].edge, log[6].edge)
    assert.deepEqual(log[6].edge, log[7].edge)
})

test('rotate only the drawn needle: an identical observation no longer teaches the right direction', () => {
    const [one, two] = play(dial.replaceAll(',angle)', ',angle+90)'), 2)
    assert.deepEqual(one.added, [270])
    assert.deepEqual(one.marks, [0])
    assert.deepEqual(two.consulted, [0])
    assert.equal(two.forecast, 1)
    assert.deepEqual(two.added, [270])
    assert.equal(two.permit, 0)
})

test('an unfamiliar current teaches a new direction without changing the keeper', () => {
    const [one, two] = play(dial.replace('wind(j)*sin(a)', 'wind(j)*sin(a-61)'), 2)
    assert.deepEqual(one.added, [330])
    assert.deepEqual(two.consulted, [330])
    assert.equal(two.forecast, 0)
})

test('a fixed dial keeps missing the six lobes, but another author can lend it a single stroke', () => {
    const fixed = dial.replace('fn shift 15', 'fn shift 0')
    const blind = play(fixed)
    const borrowed = play(fixed + '\nas guest do\n  hide\n  wait 9.5\n  shout "add" 45\nend\n')
    assert.deepEqual(blind.slice(0,4), borrowed.slice(0,4))
    for (let i = 5; i < 8; i++) {
        assert.deepEqual(blind[i].edge, borrowed[i].edge)
        assert.equal(blind[i].permit, 1)
        assert.equal(borrowed[i].forecast, 0)
        assert.equal(borrowed[i].permit, 0)
    }
    assert.equal(borrowed[8].permit, 1)
})

test('both dial orientations can miss the same water', () => {
    const finer = play(dial.replace('sin(6*a)', 'sin(12*a)'))
    for (const row of finer.slice(5,8)) {
        assert.ok(row.visibleDye)
        assert.equal(row.permit, 1)
        assert.deepEqual(row.added, [])
    }
})

test('a common blind spot: an off-grid reading contradicts the dial and the drawn dye', () => {
    const source = dial.replace('sin(6*a)', 'sin(48*a)') + `
fn square(p) p.x^2+p.y^2
let witness = square(edge(5.625))-square(lip(5.625))
`
    const { advance, s, point } = walk(source, { trace: true })
    const C = point('keeper').children.get('C')
    for (let trial = 0; trial < 9; trial++) {
        for (const ms of [62.5, 812.5, 1875]) advance(2000*trial + ms)
        if (trial < 5) continue
        near(worldOf(C), [60,-86,0], 'permitted')
        const [edge] = s.readScalar('dye').value.runs
        assert.equal(edge.length, 97)
        for (const [x,y] of edge) assert.ok(Math.abs(x*x+y*y - 3100) < 1e-7)
        const expected = trial === 8 ? 0 : 1000
        assert.ok(Math.abs(Number(s.readScalar('witness').value) - expected) < 1e-7)
    }
})

test('moving the pencil twice without a connecting stroke teaches no bearing', () => {
    const [one, two] = play(dial.replace('goto rim(71,angle)', 'jmpto rim(71,angle)'), 2)
    assert.deepEqual(one.marks, [270,270])
    assert.deepEqual(two.consulted, [])
    assert.equal(two.forecast, 1)
    assert.deepEqual(two.added, [270])
})
