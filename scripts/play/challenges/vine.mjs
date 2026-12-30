import { paper } from './paper.mjs'

export const rises = [0, 1, 2, 3, -1]
export const period = 80
const names = ['first','second','third','fourth']

function score(source, key, n) {
    const line = 'let '+key+' = 1'
    if (source.split(line).length !== 2) throw Error('Expected one dial named '+key)
    return source.replace(line,'let '+key+' = '+n)
}

export function cell(quarters) {
    const storey = Math.floor(quarters/4)
    return { storey, layer:quarters-4*storey }
}

export function vine(source, rise) {
    const code = score(source,'rise',rise)
    const {s} = paper(code)
    const trace = (...path)=>s.readPlace(['host',...path],'path').value.runs
    const bud = trace('bud')[0]
    const walk = [bud,...trace().filter(run=>run.length>1)]
    const folds = [bud,...names.map(name=>s.readScalar(name).value.runs[0])]
    if (walk.length!==folds.length) throw Error('Each turn needs one leaf.')
    const leaves = walk.map((run,i)=>{
        let error = 0
        const {storey,layer} = cell(i*rise)
        if (run.length!==folds[i].length) throw Error('The two leaves have different outlines.')
        for (const [j,point] of run.entries()) {
            const distance = Math.hypot(...point.map((x,k)=>x-folds[i][j][k]))
            error = Math.max(error,distance)
        }
        if (!(Math.abs(run[0][0]-i*rise*period/4)<1e-7)) throw Error('The stem missed its layer.')
        return {walk:run, fold:folds[i], storey, layer, error}
    })
    return {code,leaves,error:Math.max(...leaves.map(leaf=>leaf.error))}
}

export function signal(source, rise, beat) {
    const code = score(score(source,'rise',rise),'beat',beat)
    const {s} = paper(code)
    const path = name=>s.readScalar(name).value.runs[0]
    const chain = path('chain')
    const heads = names.map(path)
    const strength = s.readScalar('strength').value
    const bright = cell(rise*beat).layer === 0
    if (!(Math.abs(strength-(bright?16:0))<1e-7)) throw Error('The four arrows and the exact layer count disagree.')
    return {code,chain,heads,strength,bright}
}
