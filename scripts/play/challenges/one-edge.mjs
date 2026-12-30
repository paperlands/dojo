import { paper } from './paper.mjs'

export function answer([a,b],[denyB,denyA]) {
    return [b!==denyB,a!==denyA]
}

export function strip(source,denials,dent=false,copy=false) {
    const twists = denials.filter(Boolean).length
    let code = source.replace('let twists = 1','let twists = '+twists)
        .replace('let dent = 0','let dent = '+(dent?14:0))
    if (copy) code = code.replace('as edge do','fn model(t) section(t,20)\n\nas edge do')
        .replace('in my.path do','in path(model,turns) do')
    const {s} = paper(code)
    const runs = s.readPlace(['host','edge'],'path').value.runs
    if (runs.length!==(twists%2?1:2)) throw Error('The seam joined the wrong edges.')
    const first = runs[0].slice(0,97)
    const second = runs.at(-1).slice(-97)
    if (first.length!==97 || second.length!==97) throw Error('A lap did not finish.')
    return {code,twists,runs,first,second}
}

export function walkRim({first,second,runs},step) {
    return step<=96 ? first[step] : (runs.length===1?second:first)[step-96]
}
