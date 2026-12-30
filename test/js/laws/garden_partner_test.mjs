import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { instrument } from '../../../scripts/play/footprints/mirror.mjs'
import { near } from './walk.mjs'

const score = name => readFileSync(new URL(`../../../scripts/play/rungs/${name}.plang`,import.meta.url),'utf8')
const middle = ([a,b]) => a.map((x,i)=>(x+b[i])/2)
const size = v => Math.hypot(...v)
const unit = v => v.map(x=>x/size(v))
const from = (a,b) => b.map((x,i)=>x-a[i])

test('forest: every fork chooses its own light; reversing one word reverses the pull', () => {
    const tree = score('sun-tree')
    for (const sign of [1,-1]) {
        const w = instrument(sign===1 ? tree : tree.replace('toward(v,unit','away(v,unit'))
        for (const x of [84,-140,0,140,84]) {
            const sun = [x,100,0]
            w.move({sun})
            near(middle(w.runs('grip')[0]),sun)
            assert.equal(w.runs('rays').length,12)
            for (const p of w.runs('glow')[0]) assert.ok(Math.abs(size(from(sun,p))-11)<1e-8)
            const runs = w.runs('branches')
            let i = 0
            function check(root,heading,length,depth) {
                const [a,b] = runs[i++]
                near(a,root)
                const light = unit(from(root,sun))
                const v = unit(heading.map((x,j)=>x+sign*0.45*light[j]))
                near(from(a,b),v.map(x=>length*x))
                if (depth===0) {
                    const leaf = runs[i++]
                    near(leaf[0],b)
                    near(leaf.at(-1),b)
                    near(from(b,leaf[2]),v.map(x=>14*x))
                    return
                }
                for (const side of [1,-1]) {
                    const angle = Math.atan2(v[1],v[0])+side*35*Math.PI/180
                    check(b,[Math.cos(angle),Math.sin(angle),0],length*0.72,depth-1)
                }
            }
            check([0,-105,0],[0,1,0],50,4)
            assert.equal(i,47)
            assert.equal(runs.length,i)
        }
    }
})

test('night: a friendly or shy moon keeps the same face all the way around the star’s orbit', () => {
    const moon = score('moon-face')
    for (const sign of [1,-1]) {
        const w = instrument(sign===1 ? moon : moon.replace('moon.facing = friend','moon.facing = -friend'))
        const names = ['crescent','nose','eye','smile']
        w.move({friend:[sign*120,0]})
        const portrait = names.map(name=>w.runs(name)[0])
        for (const [x,y] of [[96,72],[0,120],[-120,0],[-72,-96],[0,-120],[120,0]]) {
            w.move({friend:[x,y]})
            near(middle(w.runs('spark')[0]),[x,y,0])
            near(w.runs('star')[0][0],[x,y+16,0])
            near(w.runs('nose')[0][4],[sign*14*x/120,sign*14*y/120,0])
            names.forEach((name,j)=>{
                const [ink] = w.runs(name)
                assert.equal(ink.length,portrait[j].length)
                portrait[j].forEach(([u,v],i)=>near(ink[i],[sign*(u*x-v*y)/120,sign*(u*y+v*x)/120,0]))
            })
        }
    }
})

test('village: neighbours echo or twist the previous smile, not its height on the hill', () => {
    const village = score('pass-it-on')
    for (const sign of [1,-1]) {
        const w = instrument(sign===1 ? village : village.replace('pass echo','pass twist'))
        const homes = w.runs('homes'), eyes = w.runs('eyes')
        assert.equal(homes.length,10)
        assert.equal(eyes.length,10)
        for (const y of [-40,-28,-16,-35]) {
            w.move({mouth:[-128,y]})
            near(middle(w.runs('grip')[0]),[-128,y,0])
            assert.deepEqual(w.runs('homes'),homes)
            assert.deepEqual(w.runs('eyes'),eyes)
            const smiles = w.runs('whispers')
            assert.equal(smiles.length,5)
            near(smiles[0][2],[-128,y,0])
            let secret = y+28
            for (const [i,lip] of smiles.entries()) {
                const x = i*64-128, level = 36-x*x/256
                near(lip[0],[x-16,level,0])
                near(lip[2],[x,level+secret,0])
                near(lip.at(-1),[x+16,level,0])
                secret *= sign
            }
        }
    }
})
