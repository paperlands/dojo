import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { distance, near, walk } from './walk.mjs'

const score = readFileSync(new URL('../../../scripts/play/rungs/invisible-floors.plang',import.meta.url),'utf8')
const heads = ['first','second','third','fourth']

function play(rise,beat) {
    const source = score.replace('let rise = 1',`let rise = ${rise}`).replace('let beat = 1',`let beat = ${beat}`)
    const { s } = walk(source,{trace:true})
    const read = name => s.readScalar(name).value
    const chain = read('chain').runs[0]
    assert.equal(chain.length,5)
    near(chain[0],[0,0,0],'start')
    near(chain[1],[40,0,0],'first arrow')
    for (const [i,name] of heads.entries()) {
        const [left,tip,right] = read(name).runs[0]
        near(tip,chain[i+1],name)
        assert.ok(Math.abs(distance(chain[i],tip)-40)<1e-9,name)
        for (const wing of [left,right]) assert.ok(distance(wing,chain[i])<40,name)
    }
    return { chain, strength:read('strength') }
}

test('the four axial contributions reinforce every floor, alternate floors or every fourth floor', () => {
    for (const [rise,period] of [[0,1],[1,4],[2,2],[-1,4]]) {
        for (let beat=-4;beat<=4;beat++) {
            const { chain, strength } = play(rise,beat)
            const label = `rise ${rise}, beat ${beat}`
            if (beat%period === 0) {
                chain.forEach((p,i) => near(p,[40*i,0,0],label))
                assert.ok(Math.abs(strength-16)<1e-10,label)
            } else {
                near(chain[4],chain[0],label)
                assert.ok(Math.abs(strength)<1e-20,label)
                if (rise*beat%2 === 0) {
                    near(chain[2],chain[0],label)
                    near(chain[3],chain[1],label)
                }
            }
        }
    }
})

test('opposite screws reverse the winding on odd beats, not the measured axial intensity', () => {
    for (const beat of [1,2,3,4]) {
        const a = play(1,beat), b = play(-1,beat)
        assert.ok(Math.abs(a.strength-b.strength)<1e-10)
        a.chain.forEach(([x,y,z],i) => near(b.chain[i],[x,-y,z],`mirror at visit ${i}`))
        const height = beat === 1 ? 40 : beat === 3 ? -40 : 0
        near([a.chain[2][1],b.chain[2][1]],[height,-height],`beat ${beat}`)
    }
})
