import { checkedPatch, walker } from './crystal.mjs'

export const sides = [60,70,80]
export const home = [0,0,0]
const generators = {X:[1,1,0],Y:[0,1,1],Z:[1,0,1]}
const lifts = [home,generators.X,generators.Y,generators.Z]

export function fold(g) {
    return g.map(n=>Math.abs(n%2))
}

export function signs([i,j,k]) {
    return [k,i,j].map(n=>n%2?-1:1)
}

export function compose(left,right) {
    return signs(left).map((s,i)=>left[i]+s*right[i])
}

export function inverse(g) {
    return signs(g).map((s,i)=>0-s*g[i])
}

export function act(g,p) {
    return signs(g).map((s,i)=>s*p[i]+g[i]*sides[i]/2)
}

function address(a,b,c,q) {
    return [a,b,c].map((n,i)=>2*n+lifts[q][i])
}

export const {moves,walk} = walker(home,generators,compose,inverse)

export function inCell(g) {
    const direction = signs(g)
    return fold(g).map((bit,i)=>bit || (direction[i]<0?2:0))
}

export function drawing({patch,seed},trail,stage,folded) {
    const count = folded ? 0 : stage
    const visible = patch.filter(({g})=>g.slice(0,3-count).every(n=>n===0 || n===1))
    const sprigs = visible.map(({g,run})=>{
        if (!folded) return run
        const shift = inCell(g).map((n,i)=>(n-g[i])*sides[i]/2)
        return run.map(p=>p.map((x,i)=>x+shift[i]))
    })
    const route = trail.map(g=>{
        const pose = folded ? inCell(g) : g
        return seed.map(p=>act(pose,p))
    })
    return {sprigs,route}
}

export function screws(code) {
    return checkedPatch(code,{name:'P2₁2₁2₁',number:19,multiplicity:4,address,moves,walk},act)
}

export function walkBack(word) {
    return [...word].reverse().map(k=>k===k.toUpperCase()?k.toLowerCase():k.toUpperCase()).join('')
}
