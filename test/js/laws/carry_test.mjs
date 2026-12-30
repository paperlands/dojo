import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { paper } from '../../../scripts/play/challenges/paper.mjs'
import { carry, slide, tie } from '../../../scripts/play/challenges/carry.mjs'
import { sub, scale } from '../../../assets/js/turtling/laws/vec3.js'
import { near } from './walk.mjs'

const loose = readFileSync(new URL('../../../scripts/play/rungs/crossed-threads.plang', import.meta.url), 'utf8')
const tied = tie(loose)

test('two identical landings; only one follows from the two midpoint rules', () => {
    for (const source of [loose,tied]) {
        const w = paper(source)
        const active = w.s.laws.active(), revision = w.s.motionRevision
        const lamp = carry(w)
        const rest = lamp.read()
        assert.equal(rest.meets, true)
        assert.equal(rest.necessary, source === tied)
        assert.equal(w.point('threads').children.has('q'), source === loose)
        assert.deepEqual(rest.landing, rest.at.B)
        assert.equal(w.s.laws.active(), active)
        assert.equal(w.s.motionRevision, revision)
        w.pull('B',100,79)
        const moved = lamp.read()
        assert.equal(moved.meets, source === tied)
        assert.equal(moved.landing[1], source === tied ? 79 : 55)
        if (source === loose) near(moved.half,[100,67,0])
        w.pull('B',100,55)
        assert.equal(lamp.read().meets, true)
        assert.equal(lamp.read().necessary, source === tied)
    }
})

test('translation preserves direction as well as length; the gap is two middle steps', () => {
    for (const code of [loose,tied]) {
        const w = paper(code), lamp = carry(w)
        for (const [x,y] of [[12,-25],[155,105],[118,66],[166,33]]) {
            w.pull('B',x,y)
            const view = lamp.read()
            const { at, half, landing } = view
            const jump = sub(at.C,at.A), step = sub(at.q,at.p)
            for (const t of [0,.1,.5,.75,1]) {
                const { from, to } = slide(view,t)
                near(sub(to,from),jump)
                near(sub(from,at.A),scale(sub(at.D,at.A),t))
            }
            near(sub(half,at.B),step)
            near(sub(landing,half),step)
            if (x === 166 && code === loose) {
                assert.equal(Math.hypot(...jump),Math.hypot(...sub(at.B,at.D)))
                assert.equal(view.meets,false)
            }
        }
    }
})

test('the test cannot create its own answer, or use retired premises', () => {
    const w = paper(loose), lamp = carry(w)
    w.pull('B',166,33)
    w.pull('D',166,-77)
    assert.equal(lamp.read().meets,true)
    assert.equal(lamp.read().necessary,false)
    w.s.removeChild('host')
    assert.equal(lamp.read(),null)
    assert.throws(() => carry(paper(loose.replace('bisect c q d','bisect c q a'))), /do not explain/)
})
