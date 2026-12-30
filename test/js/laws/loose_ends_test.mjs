import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { at } from './harness.mjs'
import { walk, near } from './walk.mjs'

const village = readFileSync(new URL('../../../scripts/play/rungs/loose-ends.plang',import.meta.url),'utf8')
const names = ['one','two','three','four','five']
const cottages = ['first','second','middle','fourth','fifth']
const homes = [[-128,-28],[-64,20],[0,36],[64,20],[128,-28]]
const tie = 'pact five E one A twist'
const echo = village.replace('pact four D five E twist','pact four D five E echo')

function play(source) {
    const {s,point,advance} = walk(source,{trace:true})
    const read = name => s.readScalar(name).value.runs[0].at(-1)
    function pull(i,bend) {
        const [x,y] = homes[i]
        const result = s.requestMotion(point(names[i]),at(x,y+bend),s.motionRevision,'world',{drag:true})
        advance(0)
        return result.kind
    }
    function check(bends) {
        cottages.forEach((name,i)=>{
            const [x,y] = homes[i]
            const runs = s.readPlace(['host',name],'path').value.runs
            const lip = runs[3], grip = runs[4]
            near(lip[0],[x-16,y,0])
            near(lip[2],[x,y+bends[i],0])
            near(lip[4],[x+16,y,0])
            near(grip[0],[x-2,y+bends[i],0])
            near(grip[1],[x+2,y+bends[i],0])
        })
        near(read('left'),[0,-80+bends[0],0])
        near(read('right'),[0,-80-bends[4],0])
    }
    return {pull,check}
}

test('any mouth can lead: a twist changes the bend, not the height of the house', () => {
    const w = play(village)
    w.check([0,0,0,0,0])
    for (const [i,bend] of [[2,10],[4,-9],[0,12],[3,7],[1,-12],[2,0]]) {
        assert.equal(w.pull(i,bend),'accept')
        w.check(names.map((_,j)=>(i+j)%2 ? -bend : bend))
    }
})

test('five twists: the loose ends separate by twice the bend; tying them leaves only straight faces', () => {
    const w = play(village+tie)
    for (const i of [2,0,4]) {
        assert.equal(w.pull(i,8),'refuse')
        w.check([0,0,0,0,0])
    }
})

test('one echo anywhere makes the ends meet without taking away the movement', () => {
    for (const [source,signs] of [
        [echo,[1,-1,1,-1,-1]],
        [village.replace('two B three C twist','two B three C echo'),[1,-1,-1,1,-1]],
    ]) {
        for (const ending of ['',tie]) {
            const w = play(source+ending)
            for (const [i,bend] of [[2,10],[4,-8],[1,7]]) {
                assert.equal(w.pull(i,bend),'accept')
                w.check(signs.map(sign=>sign*signs[i]*bend))
            }
        }
    }
})
