import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { walk, near } from './walk.mjs'
import { worldOf } from './harness.mjs'

const twin = 'let twin = (wheel.x,wheel.y)'
const observer = `let late = trace wheel world
let copy = trace twin world`

function scene({ join = 3, early = true, newborn = false, angle = 180, tail = 'wait 6' } = {}) {
    const w = walk(`let wheel
${newborn ? '' : twin}
${early ? 'let first = trace wheel world' : ''}
${early && !newborn ? 'let second = trace twin world' : ''}
as wheel do
  turnSpeed ${angle/4}
  arc 10 ${angle}
end
${join ? 'wait ' + join : ''}
${newborn ? twin : ''}
${observer}
${tail}`)
    return { ...w, ink: key => w.s.readScalar(key).value.runs }
}

const place = t => [10*Math.sin(t*Math.PI/4), 10-10*Math.cos(t*Math.PI/4), 0]

function arc(runs, from, to) {
    assert.equal(runs.length, 1)
    const [line] = runs
    near(line[0], place(from), 'opening')
    near(line.at(-1), place(to), 'landing')
    for (let i = 1; i < line.length; i++) {
        const [x, y] = line[i], [a, b] = line[i-1]
        assert.ok(Math.hypot(x-a, y-b) < 1.31, 'no chord through the interior')
        near([Math.hypot(x, y-10)], [10], 'radius')
    }
}

for (const options of [{}, { early: false, join: 1.23 }, { early: false, newborn: true }]) {
    test(`observers of a walk and its coordinate copy see only their own suffix ${JSON.stringify(options)}`, () => {
        const { point, ink, advance } = scene(options)
        const join = options.join ?? 3
        advance(1000*join)
        for (const name of ['late', 'copy']) assert.deepEqual(ink(name), [])
        advance(3500)
        for (const name of ['wheel', 'twin']) {
            const pencil = [...point(name).plots].at(-1)
            assert.equal(pencil.preview(1000*join), null)
            arc([pencil.preview(3500)], join, 3.5)
            assert.equal(pencil.previewOnPaper(1000*join), null)
            arc([pencil.previewOnPaper(3500)], join, 3.5)
        }
        advance(5000)
        for (const name of ['late', 'copy']) arc(ink(name), join, 4)
    })
}

test('two successors can walk the inherited arc, never the diameter', () => {
    const src = readFileSync(new URL('../../../scripts/play/rungs/a-late-pencil.plang', import.meta.url), 'utf8')
    const { s, advance } = walk(src)
    for (let t = 5000; t <= 6500; t += 100) {
        advance(t)
        const [x,y] = s.readPlace(['host','one'], 'position').value
        near(s.readPlace(['host','two'], 'position').value, [x+160,y,0])
        assert.ok(Math.hypot(x+80, y) > 59.96 && y > 42)
    }
    near(s.readPlace(['host','one'], 'position').value, [-80,60,0])
})

test('same-instant enrolment after departure witnesses the whole closed trip', () => {
    const { advance, ink } = scene({ join: 0, angle: 360 })
    advance(5000)
    for (const name of ['second', 'late', 'copy']) assert.deepEqual(ink(name), ink('first'))
    assert.equal(ink('first')[0].length, 49)
})

test('a late-born copy keeps the remaining quarter of a closed revolution', () => {
    const w = scene({ newborn: true, angle: 360 })
    w.advance(5000)
    const [line] = w.ink('late')
    assert.equal(line.length, 13)
    near(line[0], [-10,10,0])
    near(line.at(-1), [0,0,0])
    assert.deepEqual(w.ink('copy'), [line])
})

test('adding observers cannot publish a prefix or change an earlier author’s journey', () => {
    const { point, advance, ink } = scene({ tail: `wait 0.1
as spy do
  jmpto -30 0
  speed 10
  path second
  wait 5
end
wait 2
as follow do
  speed 10
  path copy
end
wait 4` })
    advance(3600)
    for (const name of ['first', 'second', 'late', 'copy']) assert.deepEqual(ink(name), [])
    near(worldOf(point('spy')), [-30,0,0], 'no early evidence')
    advance(9000)
    arc(ink('first'), 0, 4)
    assert.deepEqual(ink('first'), ink('second'))
    near(worldOf(point('follow')), [0,20,0], 'walk the inherited suffix')
})

test('a cut on the opening instant lends no prefix, not even isolated visits', () => {
    const w = scene({ join: 2.35 })
    w.advance(2350)
    w.cut('wheel', 2350)({ armed: false })
    w.advance(2350)
    for (const key of ['late', 'copy']) assert.deepEqual(w.ink(key), [])
    w.advance(5000)
    for (const key of ['late', 'copy']) arc(w.ink(key), 2.35, 4)
})

test('late local ink on the target itself starts at the same place as world ink', () => {
    const w = scene({ join: 2.35, tail: 'let own = trace wheel wheel\nwait 6' })
    w.advance(5000)
    arc(w.ink('own'), 2.35, 4)
})

test('a suffix can join the following instant walk before the copy lands', () => {
    const w = walk(`let wheel
${twin}
as wheel do
  turnSpeed 45
  arc 10 180
  fw 5
end
wait 2
${observer}`)
    w.advance(5000)
    const line = w.s.readScalar('copy').value.runs
    assert.deepEqual(line, w.s.readScalar('late').value.runs)
    near(line[0][0], place(2))
    near(line[0].at(-1), [-5,20,0])
})

const copies = `let wheel
${twin}
let shade = (twin.x,twin.y)
let echo = (shade.x,shade.y)`
const pencils = `${observer}
let third = trace shade world
let fourth = trace echo world`
const histories = s => ['late', 'copy', 'third', 'fourth'].map(k => s.readScalar(k).value.runs)

test('a copy chain catches the landing before a reader resumes, even at the same instant', () => {
    for (const join of [4, 4.01, 4.5]) {
        for (const sparse of [true, false]) {
            const w = walk(`${copies}
as wheel do
  speed 10
  fw 40
end
wait ${join}
goto echo`)
            if (!sparse) w.advance(4000)
            w.advance(5000)
            near(worldOf(w.host), [40, 0, 0])
        }
    }
})

test('a later figure wake cannot postpone a placement that a reader needs sooner', () => {
    const w = walk(`let wheel
let anchor
def carrier w do
  jmpto w.x 20
  wait 4.8
end
let fig = carrier anchor
let twin = (wheel.x+fig.x,0)
as wheel do
  speed 10
  fw 40
end
wait 4.5
goto twin`)
    w.advance(5000)
    near(worldOf(w.host), [40,0,0])
})

test('already queued landings do not become owned while a long chain catches up', () => {
    for (const join of [4, 4.001, 5]) {
        for (const sparse of [true, false]) {
            const w = walk(`${copies}
as wheel do
  speed 10
  fw 40
end
wait ${join}
${pencils}`)
            if (!sparse) w.advance(4000)
            w.advance(8000)
            for (const ink of histories(w.s)) assert.deepEqual(ink, [])
        }
    }
})

test('a later zero-duration square at the very same time belongs to every new pencil', () => {
    const w = walk(`${copies}
as wheel do
  speed 10
  fw 40
  wait 0
  speed
  loop 4 do
    fw 10
    lt 90
  end
end
wait 4
${pencils}`)
    w.advance(5000)
    const paths = histories(w.s)
    assert.deepEqual(paths[0], [[[40,0,0],[50,0,0],[50,10,0],[40,10,0],[40,0,0]]])
    for (const ink of paths.slice(1)) assert.deepEqual(ink, paths[0])
})

test('settling the old placement does not consume a later scalar change on the same bell', () => {
    for (const movement of ['wait 4', 'speed 10\n  fw 40']) {
        const { s, advance } = walk(`let wheel
let dx=0
let twin=(wheel.x+dx,0)
as wheel do
  ${movement}
end
wait 4
let copy=trace twin world
wait 0
let dx=5`)
        advance(5000)
        const x = movement === 'wait 4' ? 0 : 40
        assert.deepEqual(s.readScalar('copy').value.runs, [[[x,0,0],[x+5,0,0]]])
    }
})

test('a replacement with the same landing cannot lend the old observer its earlier arc', () => {
    const { s, advance } = walk(`let wheel
${twin}
as wheel do
  turnSpeed 45
  arc 10 180
end
wait 3
let old = trace twin world
wait 0.25
let twin = (-wheel.x,wheel.y)
let fresh = trace twin world`)
    advance(5000)
    assert.deepEqual(s.readScalar('old').value.runs, [])
    const [line] = s.readScalar('fresh').value.runs
    arc([line.map(([x,y,z]) => [-x,y,z])], 3.25, 4)
})

test('a new scalar and a new pencil need no clock barrier between them', () => {
    const { s, advance } = walk(`let wheel
let dx=0
let twin=(wheel.x+dx,wheel.y)
as wheel do
  turnSpeed 45
  arc 10 180
end
wait 3.25
let dx=5
let copy=trace twin world`)
    advance(5000)
    const [line] = s.readScalar('copy').value.runs
    arc([line.map(([x,y,z]) => [x-5,y,z])], 3.25, 4)
})

test('two independent active drivers do not license chords between stale placements', () => {
    const w = walk(`let A
let B
let P=(A.x,B.x)
as A do
  speed 10
  fw 40
end
as B do
  speed 10
  fw 50
end
wait 2
let line=trace P world`)
    w.advance(5000)
    near(worldOf(w.point('P')), [40,50,0])
    assert.deepEqual(w.s.readScalar('line').value.runs, [])
})

test('the same paper witnesses the mover, its copy and the carried tip alike', () => {
    for (const paper of ['speed 10\n  fw 40', 'turnSpeed 90\n  lt 360']) {
        const { s, advance } = walk(`as cart do
  as sheet do
  end
  wait 0.1
  ${paper}
end
let wheel
${twin}
wait 0.1
as wheel do
  as tip do
  end
  speed 10
  fw 40
end
wait 2.25
let direct = trace wheel sheet
let copy = trace twin sheet
let carried = trace tip sheet`)
        advance(5000)
        const expected = s.readScalar('carried').value.runs
        assert.equal(expected.length, paper.startsWith('speed') ? 0 : 1)
        for (const name of ['direct', 'copy']) assert.deepEqual(s.readScalar(name).value.runs, expected)
    }
})
