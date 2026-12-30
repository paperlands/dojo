import test from 'node:test'
import assert from 'node:assert/strict'
import { neighbours } from '../../../scripts/play/challenges/wild-neighbours.mjs'
import { paper } from '../../../scripts/play/challenges/paper.mjs'
import { near } from './walk.mjs'

const play = key => neighbours[key].steps.map(([,score])=>paper(score))
const ink = (w,name) => w.s.readScalar(name,'host').value.runs[0]
const heading = (w,name) => w.s.readPlace(['host',name],'heading').value

test('forest: the same noon fork can come loose, stay pinned, or lean with the trunk', () => {
    const [stem,twig,loose,pinned,leaning] = play('sun-tree')
    for (const x of [0,-110,75,100,0]) {
        const bud = [x/2,0,0]
        for (const w of [stem,twig,loose,pinned,leaning]) {
            w.pull('sun',x,80)
            near(ink(w,'stem')[1],bud)
            if (w!==stem) near(ink(w,'twig')[1],[x/2+30,48,0])
        }
        near(ink(loose,'twin')[0],[-x/2,0,0])
        near(ink(pinned,'twin')[1],[x/2-30,48,0])
        const [root,tip] = ink(leaning,'twin')
        near(root,bud)
        const [u,v] = ink(leaning,'twig')[1]
        assert.ok(Math.abs((tip[0]-u)*bud[0]+(tip[1]-v)*80)<1e-8)
        assert.ok(Math.abs((tip[0]+u-2*bud[0])*80-(tip[1]+v)*bud[0])<1e-8)
        if (x===100) near(tip,[u,v,0])
    }
})

test('moon: across the page and across the moon agree on the horizon, but disagree overhead', () => {
    const [hello,page,shy,pair,shared] = play('moon-face')
    near([heading(shy,'moon')],[180+Math.atan2(60,45)*180/Math.PI])
    for (const [x,y,bearing] of [[43,0,90],[-32,75,0],[-107,0,270],[-32,-75,180]]) {
        for (const w of [hello,page,shy,pair,shared]) w.pull('friend',x,y)
        const opposite = (bearing+180)%360
        near([heading(hello,'moon')],[bearing])
        near([heading(shy,'moon')],[opposite])
        near([heading(shared,'moon')],[opposite])
        near([heading(shared,'owl')],[(360+Math.atan2(76-x,-32-y)*180/Math.PI)%360])
        near([heading(pair,'moon'),heading(pair,'friend')],[opposite,opposite])
        if (y===0) near([heading(page,'moon')],[opposite])
        else assert.ok(Math.abs(heading(page,'moon')-opposite)>30)
    }
})

test('village: two twists undo one another; two half-whispers leave a quarter of the bend', () => {
    const [mine,echo,twist,twice,quiet] = play('pass-it-on')
    for (const y of [-40,0,20]) {
        for (const w of [mine,echo,twist,twice,quiet]) {
            w.pull('mouth',-90,y)
            near(ink(w,'mine')[1],[-90,y,0])
        }
        near(ink(echo,'next')[1],[0,y,0])
        near(ink(twist,'next')[1],[0,-y,0])
        near(ink(twice,'last')[1],[90,y,0])
        near(ink(quiet,'next')[1],[0,-y/2,0])
        near(ink(quiet,'last')[1],[90,y/4,0])
    }
})

test('pact: drawing the rope does not enforce a law; reversing one difference restores a move', () => {
    const [loose,pair,chain,locked,free] = play('loose-ends')
    loose.pull('two',0,24)
    near(ink(loose,'rope')[0],[-90,0,0])
    pair.pull('two',0,24)
    near(ink(pair,'rope')[0],[-90,-24,0])
    for (const [name,x] of [['two',0],['one',-90],['three',90]]) {
        assert.throws(()=>locked.pull(name,x,24),/affine/)
        near(ink(locked,'rope').map(p=>p[1]),[0,0,0])
        for (const w of [chain,free]) {
            w.pull(name,x,24)
            const y = x===0 ? -24 : 24
            near(ink(w,'rope').map(p=>p[1]),[y,-y,y])
        }
    }
})
