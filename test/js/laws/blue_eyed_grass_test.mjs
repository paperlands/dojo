import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { near, walk } from './walk.mjs'
import { at, worldOf } from './harness.mjs'
import { worldHeadAt } from '../../../assets/js/turtling/frame_tree.js'
import { forwardOf } from '../../../assets/js/turtling/laws/relations.js'

const score = readFileSync(new URL('../../../scripts/play/rungs/blue-eyed-grass.plang',import.meta.url),'utf8')
const start = score.slice(0,score.indexOf('def lean'))
const direction = frame => forwardOf(worldHeadAt(frame,0).rotation)
const rules = 'lean grass earth sky share\nlean sky sun grass share'

function meadow(source) {
    const { point, s, advance, host } = walk(source,{trace:true})
    const pull = (name,goal) => {
        assert.equal(s.requestMotion(point(name),at(...goal),s.motionRevision,'world').kind,'accept')
        advance(0)
    }
    const pair = () => ['grass','sky'].map(n => worldOf(point(n)))
    const ink = name => s.readScalar(name).value.runs[0]
    return { point, pull, pair, ink, host, s }
}

test('two halves make thirds without either being calculated first; doubling exchanges the thirds', () => {
    for (const order of [rules,rules.split('\n').reverse().join('\n')]) {
        for (const [k,sign] of [['1/2',1],['2',-1]]) {
            const w = meadow(score.replace(rules,order).replace('1/2',k))
            assert.equal(w.host.unresolved,null)
            for (const x of [0,60,-90]) {
                w.pull('sun',[x,90])
                const [grass,sky] = w.pair()
                const thirds = [[x/3,-30,0],[2*x/3,30,0]]
                if (sign < 0) thirds.reverse()
                near(grass,thirds[0],'grass')
                near(sky,thirds[1],'sky')
                const unit = [x,180,0].map(v => sign*v/Math.hypot(x,180))
                near(direction(w.point('grass')),unit,'grass sees sky')
                near(direction(w.point('sky')),unit.map(v => -v),'sky looks back')
                near(w.ink('petals')[0],[grass[0]+18,grass[1],0],'iris follows')
                near(w.ink('halo')[0],[sky[0]+15,sky[1],0],'halo follows')
            }
        }
    }
})

test('at one share the common place is free; exact coincidence gives no sightline', () => {
    const w = meadow(score.replace('1/2','1'))
    for (const n of ['grass','sky']) assert.equal(worldHeadAt(w.point(n),0),null)
    for (const name of ['sky','grass']) {
        const goal = name === 'sky' ? [30,45] : [-40,20]
        w.pull(name,goal)
        for (const p of w.pair()) near(p,[...goal,0],'they can meet away from the line')
    }
})

test('a half and a double would require the two homes to coincide; only the first pact is admitted', () => {
    const w = meadow(score.replace('lean sky sun grass share','lean sky sun grass 2'))
    assert.match(w.host.unresolved.reason,/affine placement/)
    assert.equal(w.s.laws.active().filter(law => law.feature === 'affine').length,1)
    const [g,s] = w.pair()
    near(g,[s[0]/2,(s[1]-90)/2,0],'first pact survives')
})

test('the same name can supply a position for its gaze but not define its own position through another', () => {
    const w = meadow(start+'let grass.facing = grass+[0,10,0]')
    w.pull('grass',[35,-20])
    near(direction(w.point('grass')),[0,1,0],'ten steps above me')
    for (const [body,message] of [
        ['let grass.facing = grass',/cannot face itself/],
        ['let grass = earth+sky\nlet sky = grass+sun',/cannot be defined by itself/]
    ]) {
        const { s } = walk(start+body,{onSetupFail:() => {}})
        assert.equal(s.errors.length,1)
        assert.match(s.errors[0].message,message)
    }
})
