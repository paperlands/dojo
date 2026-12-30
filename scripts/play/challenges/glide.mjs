import { checkedPatch, rotate, walker } from './crystal.mjs'
import { cell, period } from './vine.mjs'

const half = 50
export const home = {x:0,y:0,z:0,q:0,flip:false}

function linear(g,x,y) {
    return rotate(g.flip?-x:x,y,g.q)
}

export function act(g,[x,y,z]) {
    const [u,v] = linear(g,x,y)
    return [u+half*g.x,v+half*g.y,z+period*g.z]
}

export function compose(left,right) {
    const [x,y] = linear(left,right.x,right.y)
    return {
        x:left.x+x, y:left.y+y, z:left.z+right.z,
        q:cell(left.q+(left.flip?-right.q:right.q)).layer,
        flip:left.flip!==right.flip,
    }
}

export function inverse(g) {
    const back = {...home,flip:g.flip,q:g.flip?g.q:cell(-g.q).layer}
    const [x,y] = linear(back,g.x,g.y)
    return {...back,x:0-x,y:0-y,z:0-g.z}
}

export function family(slide) {
    if (slide!==0 && slide!==1) throw Error('Choose a mirror through or between the turn centres.')
    const G = {...home,flip:true,x:slide,y:slide}
    const generators = {
        A:{...home,x:2}, B:{...home,y:2}, C:{...home,z:1},
        R:{...home,q:1}, D:{...G,q:1}, G,
    }
    const {moves,walk} = walker(home,generators,compose,inverse)
    function address(a,b,c,n) {
        const turn = {...home,x:2*a,y:2*b,z:c,q:n%4}
        return n<4 ? turn : compose(turn,G)
    }
    return {name:slide?'P4bm':'P4mm',number:99+slide,multiplicity:8,slide,moves,walk,address}
}

export function garden(source,slide) {
    const code = source.replace(/^let slide = 1$/m,'let slide = '+slide)
    const checked = checkedPatch(code,family(slide),act)
    const size = checked.group.multiplicity
    const middle = (checked.patch.length-size)/2
    return {...checked,cluster:checked.patch.slice(middle,middle+size)}
}

export function trace({group,seed},distance,word) {
    const mid = half*group.slide/2
    const offset = [mid+distance-seed[0][0],mid-seed[0][1],0]
    const sprig = seed.map(p=>p.map((x,i)=>x+offset[i]))
    return group.walk(word).map(g=>sprig.map(p=>act(g,p)))
}
