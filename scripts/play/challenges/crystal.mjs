import { paper } from './paper.mjs'
import { cell, period, rises } from './vine.mjs'

export const width = 60
export const home = Object.freeze({ a:0, b:0, h:0, q:0 })

export function rotate(x,y,q) {
    return [[x,y],[-y,x],[-x,-y],[y,-x]][q]
}

export function compose(left,right) {
    const [x,y] = rotate(right.a,right.b,left.q)
    return { a:left.a+x, b:left.b+y, h:left.h+right.h, q:cell(left.q+right.q).layer }
}

export function inverse({a,b,h,q}) {
    const back = cell(-q).layer
    const [x,y] = rotate(-a,-b,back)
    return { a:x || 0, b:y || 0, h:0-h, q:back }
}

export function act(g,[x,y,z]) {
    const [u,v] = rotate(x,y,g.q)
    return [u+width*g.a,v+width*g.b,z+period*g.h/4]
}

export function walker(home,generators,compose,inverse) {
    const moves = {...generators}
    for (const [name,g] of Object.entries(generators)) moves[name.toLowerCase()] = inverse(g)
    function walk(word) {
        const trail = [home]
        for (const letter of word) {
            if (!Object.hasOwn(moves,letter)) throw Error('Unknown step: '+letter)
            trail.push(compose(moves[letter],trail.at(-1)))
        }
        return trail
    }
    return {moves,walk}
}
export function family(rise) {
    if (!rises.includes(rise)) throw Error('Choose a whole number of quarter-storeys from the vine.')
    const m = cell(rise).layer
    const generators = {
        A:{...home,a:1}, B:{...home,b:1}, C:{...home,h:4}, S:{...home,h:rise,q:1},
    }
    const {moves,walk} = walker(home,generators,compose,inverse)
    function address(a,b,c,q) {
        return {a,b,h:4*c+cell(q*m).layer,q}
    }
    return {name:['P4','P4₁','P4₂','P4₃'][m], number:75+m, multiplicity:4, m, moves, walk, address}
}

export function crystal(source,rise,hand=1) {
    const group = family(rise)
    const code = source.replace(/^let rise = 1$/m,'let rise = '+rise)
        .replace(/^let hand = 1$/m,'let hand = '+hand)
    return checkedPatch(code,group,act)
}

export function checkedPatch(code,group,act) {
    const {s} = paper(code)
    const seed = s.readScalar('sprig').value.runs[0]
    const runs = s.readPlace(['host','patch'],'path').value.runs
    const patch = []
    for (let a=-1;a<=1;a++) for (let b=-1;b<=1;b++) for (let c=-1;c<=1;c++) {
        for (let q=0;q<group.multiplicity;q++) {
            const g = group.address(a,b,c,q)
            const run = runs[patch.length]
            if (run?.length!==seed.length) throw Error('Missing sprig at '+[a,b,c,q])
            for (const [i,p] of seed.entries()) {
                const target = act(g,p)
                const gap = Math.hypot(...target.map((x,j)=>x-run[i][j]))
                if (!(gap<1e-7)) throw Error('Unexpected vertex at '+[a,b,c,q,i])
            }
            patch.push({g,run})
        }
    }
    if (runs.length!==patch.length) throw Error('Unexpected extra sprig')
    return {code,group,patch,seed}
}
