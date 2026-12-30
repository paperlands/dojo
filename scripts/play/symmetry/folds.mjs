import assert from 'node:assert/strict'
import { recipes, orbit, apply, classify, linear, inverse, minus } from './wallpaper.mjs'

const identity = [1,0,0,0,0,0,0,0]
const line = ([a,b],h=0) => [0,a,b,0,-h,0,0,0]
const point = ([x,y]) => [0,0,0,1,0,-y,x,0]
const reverse = g => g.map((x,i)=>[3,5,6,7].includes(i) ? -x : x)

function product(a,b) {
    const out = Array(8).fill(0)
    for (let i=0;i<8;i++) for (let j=0;j<8;j++) {
        if (i&j&4) continue
        const swaps = ((i>>1)&j&1) + ((i>>2)&j&1) + ((i>>2)&(j>>1)&1)
        out[i^j] += (-1)**swaps * a[i]*b[j]
    }
    return out
}

function act(g,p) {
    const q = product(product(g,point(p)),reverse(g))
    assert.ok(Number.isFinite(q[3]) && q[3]!==0)
    return [q[6]/q[3],-q[5]/q[3]]
}

const shift = ([x,y]) => product(line([x,y],(x*x+y*y)/2),line([x,y]))
const F = line([0,1]), D = line([1,-1]), N = line([1,-Math.sqrt(3)])
const H = product(line([1,0]),F), R = product(D,F), K = product(N,F), S = product(K,K)
const B = line([1,1],1/2)
const glide = h => product(shift([1/2,0]),line([0,1],h))

function generators(name,[u,v]) {
    const U = shift(u), V = shift(v)
    return {
        p1:[U,V], p2:[U,V,H],
        pm:[U,V,F], pg:[V,glide(0)], cm:[U,F],
        pmm:[U,V,H,F], pmg:[V,H,glide(0)], pgg:[H,glide(v[1]/4)], cmm:[U,H,F],
        p4:[U,R], p4m:[U,R,F], p4g:[R,B],
        p3:[U,S], p3m1:[U,S,N], p31m:[U,S,F], p6:[U,K], p6m:[U,K,F],
    }[name]
}

function frame(basis,g) {
    const at = p => inverse(basis,act(g,linear(basis,p)))
    const t = at([0,0])
    return [minus(at([1,0]),t),minus(at([0,1]),t),t]
}

function key([a,b,t]) {
    const snap = x => Math.round(x*1e7)
    const wrap = x => (snap(x)%1e7+1e7)%1e7
    return [...a.map(snap),...b.map(snap),...t.map(wrap)].join(',')
}

const gcd = (a,b) => b ? gcd(b,a%b) : a
const length = v => Math.hypot(...v)

function close(basis,steps) {
    const words = new Map([[key(frame(basis,identity)),identity]])
    const periods = []
    for (const word of words.values()) for (const step of steps) {
        const next = product(word,step), image = frame(basis,next), id = key(image)
        const prior = words.get(id)
        if (!prior) {
            words.set(id,next)
            assert.ok(words.size<=12)
        } else {
            const delta = minus(image[2],frame(basis,prior)[2])
            const period = delta.map(Math.round)
            assert.ok(length(minus(delta,period))<1e-10)
            periods.push(period)
        }
    }
    const minors = periods.flatMap(([a,b])=>periods.map(([x,y])=>Math.abs(a*y-b*x)))
    assert.equal(minors.reduce(gcd,0),1,'the products missed a primitive translation')
    return words
}

const swift = product(B,reverse(R))
for (const p of [[0,0],[1,0],[0,1],[.13,-.105]]) {
    const [x,y] = p
    assert.ok(length(minus(act(swift,p),[x+.5,.5-y]))<1e-12)
    assert.ok(length(minus(act(product(swift,swift),p),[x+1,y]))<1e-12)
}

let count = 0, error = 0
for (const [name,recipe] of Object.entries(recipes)) {
    const [basis] = recipe, steps = generators(name,basis)
    const words = close(basis,steps)
    const target = new Map(orbit(recipe).map(g=>[key(g),g]))
    assert.deepEqual(new Set(words.keys()),new Set(target.keys()),name)
    const marks = []
    for (const [id,g] of words) {
        const at = p => inverse(basis,act(g,linear(basis,p)))
        for (const p of [[.114,.379],[.251,.483],[.305,.661]]) marks.push(at(p))
        for (let i=0;i<100;i++) {
            const p = [4*Math.sin(i*2.71),4*Math.cos(i*3.33)]
            const delta = minus(at(p),apply(target.get(id),p))
            error = Math.max(error,length(delta.map(x=>x-Math.round(x))))
            count++
        }
    }
    assert.equal(classify(basis,marks).name,name)
    console.log(name,steps.length,'generators →',words.size,'images per primitive cell')
}
assert.equal(Object.keys(recipes).length,17)
assert.ok(error<1e-10)
console.log(count,'point comparisons · worst lattice residual',error)
