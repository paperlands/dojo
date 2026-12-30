import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { walk } from './walk.mjs'
import { worldOf } from './harness.mjs'
import { meet, nearest, plane, sphere } from '../../../assets/js/turtling/laws/meet.js'
import { marksOf } from '../../../assets/js/turtling/laws/constraints.js'
import { add, len, scale, sub } from '../../../assets/js/turtling/laws/vec3.js'

const source = readFileSync(new URL('../../../scripts/play/rungs/funhouse.plang', import.meta.url), 'utf8')
const glass = plane([0,0,0], [1,0,0])
const close = (p,q) => assert.ok(len(sub(p,q)) < 1e-8, `${p} differs from ${q}`)

function reflect(mirror, p) {
    if (mirror.kind === 'sphere') {
        const v = sub(p, mirror.center)
        return len(v) === 0 ? null : add(mirror.center, scale(v, (mirror.radius / len(v)) ** 2))
    }
    assert.ok(['line','plane'].includes(mirror.kind))
    const foot = nearest(mirror,p)
    assert.ok(foot.ok)
    return sub(scale(foot.at,2),p)
}

test('one line is the fixed set of many turns, but determines only the axial half-turn', () => {
    const wall = plane([0,3,0], [0,1,0])
    const diagonal = plane([0,3,0], [1,1,0])
    const axis = meet(glass,wall)
    assert.equal(axis.kind, 'line')
    const p = [2,4,5]
    const onAxis = [0,3,9]
    close(reflect(axis,p), reflect(wall,reflect(glass,p)))
    close(reflect(diagonal,reflect(glass,p)), [-1,5,5])
    close(reflect(glass,reflect(diagonal,p)), [1,1,5])
    close(reflect(meet(glass,diagonal),p), reflect(axis,p))
    for (const mirror of [glass, wall, diagonal, axis]) close(reflect(mirror,onAxis), onAxis)
    const parallel = plane([5,0,0], [1,0,0])
    assert.equal(meet(glass,parallel).kind, 'empty')
    close(reflect(parallel,reflect(glass,p)), [12,4,5])
})

test('the hand moves the operands and the world re-solves the midpoint, ink and fixed sets', () => {
    const w = walk(source)
    const pos = name => worldOf(w.point(name))
    const ink = name => w.s.readScalar(name,'host').value.runs[0]
    const drag = (name, dx, dy) => { w.move(name,dx,dy); w.advance(0) }
    function check() {
        const ball = sphere(pos('C'),60)
        const marks = marksOf(ball,{ at: pos('S'), viewDir: [0,0,1] })
        assert.deepEqual(ink('spoke'), marks.spokes[0])
        assert.ok(Math.abs(len(sub(pos('S'),ball.center))-60) < 1e-8)
        close(reflect(ball,pos('S')),pos('S'))
        close(reflect(ball,pos('P')),pos('I'))
        close(reflect(ball,pos('I')),pos('P'))
        close(nearest(glass,pos('I')).at,pos('H'))
        close(reflect(glass,pos('I')),pos('J'))
        close(ink('fold')[0],pos('I'))
        close(ink('fold').at(-1),pos('J'))
        close(ink('ring')[0],add(ball.center,[60,0,0]))
        for (const name of ['A','B']) close(reflect(glass,reflect(ball,pos(name))),pos(name))
        return meet(glass,ball)
    }
    assert.equal(check().kind,'circle')
    close(pos('A'),[0,48,0])
    drag('C',24,0)
    assert.equal(check().kind,'uncertain')
    close(pos('A'),pos('B'))
    drag('C',64,0)
    assert.equal(check().kind,'empty')
    close(pos('A'),[80,0,0])
    close(pos('B'),[-80,0,0])
    drag('P',-26,-48)
    check()
    close(pos('P'),pos('B'))
    close(pos('I'),pos('A'))
    close(pos('J'),pos('B'))
    drag('S',15,-4)
    check()
    assert.equal(reflect(sphere(pos('C'),60),pos('C')),null)
})
