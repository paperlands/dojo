import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { instrument } from '../../../scripts/play/footprints/mirror.mjs'

const score = readFileSync(new URL('../../../scripts/play/rungs/third-pass.plang',import.meta.url),'utf8')
const undo = score.replace('  wing a (-1)\n  wing b (-1)','  wing b (-1)\n  wing a (-1)')
const passes = ['ink','once','twice','thrice']
const home = [0,0,0]
const edges = run => run.slice(1).map((p,i)=>JSON.stringify([run[i],p])).sort()

function near(p,q) {
    assert.ok(Math.hypot(...p.map((n,i)=>n-q[i])) < 1e-8, `${p} ≠ ${q}`)
}

test('same directed edges, different order of undoing: the third pass can open the walk', () => {
    const retrace = instrument(undo), crossed = instrument(score)
    for (const hand of [[-80,0],[0,80],[48,-64],[80,0],[-80,0]]) {
        for (const w of [retrace,crossed]) w.move({hand})
        assert.deepEqual(edges(retrace.runs('ink')[0]),edges(crossed.runs('ink')[0]))
        for (const name of passes) {
            const [back] = retrace.runs(name), [across] = crossed.runs(name)
            assert.equal(across.length,17)
            back.forEach((p,i)=>near(p,back.at(-1-i)))
            back.slice(0,9).forEach((p,i)=>near(p,across[i]))
            near(back.at(-1),home)
            if (name !== 'thrice') near(across.at(-1),home)
        }
        const [x,y] = hand
        const end = crossed.runs('thrice')[0].at(-1)
        near(end,[(x-80)*9/16,y*9/16,y*9/64])
        near(crossed.runs('gap')[0][1],end)
    }
})

test('the opening measures projected areas of the preceding path, not a count of edges', () => {
    const w = instrument(score+`def halve a b do
  goto (a+b)/2
  goto b
end
let fine = brush ink.path halve
let first = brush fine.path lift
let second = brush first.path lift
let third = brush second.path lift`)
    for (const hand of [[-80,0],[0,80],[48,-64]]) {
        w.move({hand})
        const fine = ['fine','first','second','third']
        passes.forEach((name,i)=>{
            const [run] = w.runs(name), [split] = w.runs(fine[i])
            assert.equal(split.length,2*run.length-1)
            run.forEach((p,j)=>{
                near(p,split[2*j])
                if (j) near(split[2*j-1],p.map((v,k)=>(v+run[j-1][k])/2))
            })
            if (i === 3) return
            const area = home.map((_,k)=>{
                const u = (k+1)%3, v = (k+2)%3
                return run.slice(1).reduce((sum,b,j)=>sum+(run[j][u]-b[u])*(run[j][v]+b[v])/2,0)
            })
            near(w.runs(passes[i+1])[0].at(-1),area.map(x=>x/80))
            if (i === 2 && hand[0] === -80) near(area,[-7200,0,0])
        })
    }
})

test('the brush starts each stroke where it lands, without a hidden step across the gap', () => {
    const w = instrument(score+`
def two do
  hide
  jmpto 40 0
  goto 0 40
  jmpto 0 -40
  goto 40 0
end
let lines = two
let broken = brush lines.path lift`)
    assert.deepEqual(w.runs('broken'),[[[40,0,0],[0,40,10]],[[0,-40,0],[40,0,10]]])
})
