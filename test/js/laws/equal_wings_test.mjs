import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { distance, near, walk } from './walk.mjs'
import { at } from './harness.mjs'
import { inkBasisOf, observedBasis, worldHeadAt, worldStateAt } from '../../../assets/js/turtling/frame_tree.js'
import { takeSync } from '../../../assets/js/turtling/scheduler.js'

const score = readFileSync(new URL('../../../scripts/play/rungs/equal-wings.plang',import.meta.url),'utf8')
const loose = score.replace('let distance(A,B) = 80\n','')
const position = frame => worldStateAt(frame,0)?.position
const middle = (a,b) => a.map((x,i) => (x+b[i])/2)

function garden(source) {
    const { s, point, advance } = walk(source,{trace:true})
    const flower = point('flower'), bee = flower.children.get('bee'), nose = bee.children.get('nose')
    const read = () => [point('A'),point('B'),flower,bee,nose].map(position)
    function pull(name,target) {
        const motion = s.requestMotion(point(name),{...at(0),position:target},s.motionRevision,'world')
        assert.equal(motion.kind,'accept')
        advance(0)
        return read()
    }
    return { flower, bee, nose, pull, read }
}

test('the carried right angle earns two fifties from one eighty and a thirty, even out of the plane', () => {
    for (const target of ['flower','A']) {
        const w = garden(score.replace('bee.facing = flower',`bee.facing = ${target}`))
        for (const [name,xyz] of [['B',[0,30,0]],['A',[31,-25,48]],['B',[-20,45,-4]]]) {
            const [a,b,f,p,n] = w.pull(name,xyz)
            near(f,middle(a,b),'centre')
            near([distance(a,b),distance(f,p),distance(a,p),distance(b,p)],[80,30,50,50],'distances')
            const q = target === 'flower' ? f : a
            near(n,p.map((x,i) => x+10*(q[i]-x)/distance(p,q)),'the nose follows its own promise')
            const [wings] = takeSync(w.flower).find(mark => mark.name === 'wings').runs
            for (const [i,end] of [a,p,b].entries()) near(wings[i],end,'ink meets the moving endpoints')
        }
    }
})

test('one reversed bearing selects the other side of the thread without changing a length', () => {
    const left = garden(score), right = garden(score.replace('flower.facing = B','flower.facing = -B'))
    for (const goal of [[0,30,0],[-60,20,0],[35,-30,0]]) {
        const [a,b,f,p] = left.pull('B',goal)
        const [u,v,g,q] = right.pull('B',goal)
        near(a,u,'A')
        near(b,v,'B')
        near(f,g,'flower')
        near(middle(p,q),f,'opposite bees')
        near([distance(p,q),distance(a,q),distance(b,q)],[60,50,50],'other triangle')
    }
})

test('a directed midpoint and a reversible balance agree on the shape but not on who yields', () => {
    const follows = garden(loose)
    const balance = garden(loose.replace('let flower = A+B','let flower\nlet flower.position-A.position = B.position-flower.position'))
    assert.deepEqual(follows.read(),balance.read())
    const move = w => w.pull('B',[0,30,0])
    const first = move(follows), second = move(balance)
    near(first[0],[-40,0,0],'A stays')
    near(second[2],[0,0,0],'flower stays')
    near(second[0],[0,-30,0],'A yields')
    for (const [a,b,f,p] of [first,second]) {
        near(f,middle(a,b),'midpoint')
        near([distance(p,a)],[distance(p,b)],'equal wings')
    }
})

test('with the thread released, coincidence keeps the middle but loses the oriented carrier', () => {
    const w = garden(loose)
    w.pull('B',[-40,0,0])
    near(position(w.flower),[-40,0,0],'middle still exists')
    assert.equal(worldHeadAt(w.flower,0),null)
    assert.equal(worldStateAt(w.bee,0),null)
    assert.equal(observedBasis(inkBasisOf(w.nose),0),null)
    const [,,,bee,nose] = w.pull('B',[-60,0,0])
    near(bee,[-50,-30,0],'crossed to the far side')
    near(nose,[-50,-20,0],'the same nose returns')
})
