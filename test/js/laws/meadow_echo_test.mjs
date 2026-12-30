import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { worldStateAt } from '../../../assets/js/turtling/frame_tree.js'
import { near, walk } from './walk.mjs'

const score = readFileSync(new URL('../../../scripts/play/rungs/meadow-echo.plang',import.meta.url),'utf8')

function meadow(source = score, options) {
    const w = walk(source,options)
    return t=>{
        w.advance(t)
        const root = (name,ink)=>{
            const p = worldStateAt(w.point(name),t).position
            const run = w.s.readScalar(ink).value.runs[0]
            near(run[0],p,ink+' at '+t)
            assert.ok(run.some(([x])=>name==='grass'?x<0:x>0))
            return p[1]
        }
        return [root('grass','blade'),root('sky','feather')]
    }
}

test('the wings touch after one beat but the two half-promises settle only in the limit',()=>{
    const at = meadow()
    assert.deepEqual(at(0),[-90,90])
    assert.deepEqual(at(500),[-90,90])
    assert.deepEqual(at(750),[-45,45])
    assert.deepEqual(at(1000),[0,0])
    assert.deepEqual(at(1500),[0,0])
    assert.deepEqual(at(1750),[-22.5,22.5])
    for (let n=2;n<=8;n++) {
        const grass = -30-60*(-1/2)**n
        assert.deepEqual(at(n*1000),[grass,-grass])
    }
})

test('both answer the previous pair, independent of birth order, credit and the sampling cadence',()=>{
    const reverse = score.replace('jmpto earth\nlet grass\njmpto sun\nlet sky','jmpto sun\nlet sky\njmpto earth\nlet grass')
    assert.notEqual(reverse,score)
    for (const source of [score,reverse]) {
        const at = meadow(source,{capacity:1,breathEvery:0})
        assert.deepEqual(at(1000),[0,0])
        assert.deepEqual(at(4000),[-33.75,33.75])
        assert.deepEqual(at(8000),[-30.234375,30.234375])
    }
})

test('changing only the share can leave the wings still, exchange them, or double the error',()=>{
    for (const share of [0,1,2]) {
        const at = meadow(score.replace('let share = 1/2','let share = '+share))
        for (let n=1;n<=8;n++) {
            const grass = share===0 ? -90 : share===1 ? -90*(-1)**n : 30-120*(-2)**n
            assert.deepEqual(at(n*1000),[grass,-grass])
        }
    }
})

test('a half and a double admit no resting pair: every two beats the same drift returns',()=>{
    const at = meadow(score.replace('lean sun grass share','lean sun grass 2'))
    for (let n=0;n<=4;n++) assert.deepEqual(at(n*2000),[-90-90*n,90-180*n])
})
