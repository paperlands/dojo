import { captureCut, minimalChoices, readEquality, signedSupports } from './check.mjs'
import { checkAffineCounterexample } from '../../../assets/js/turtling/laws/affine_proof.js'

export const names = 'ABCDE'
export const fixed = Object.freeze(['ABBC','BCCD','CDDE','ACCE'])
export const opening = Object.freeze({ ask:3, keep:5, shelves:2, pose:'00000', jumps:'ABDE' })

export function pack({ask,keep,shelves,pose,jumps}) {
    return ['v1',ask,keep,shelves,pose,jumps].join('.')
}

export function unpack(token) {
    if (!/^v1\.[0-4]\.\d{1,2}\.[23]\.[012]{5}\.[A-E]{4}$/.test(token)) return null
    const [,a,k,s,pose,jumps] = token.split('.')
    const ask = Number(a), keep = Number(k), shelves = Number(s)
    if (keep > 31 || (keep & 1<<ask)) return null
    const result = { ask, keep, shelves, pose, jumps }
    return pack(result)===token ? result : null
}

export function sentence([a,b,c,d]) {
    return `let ${b}.position-${a}.position = ${d}.position-${c}.position`
}

export function questionPaper({ s, point }) {
    const roles = Object.fromEntries([...names].map(n => [n,point(n)]))
    const home = captureCut(s,roles)
    if (home.status !== 'captured' || home.points.some(({position:[x,y,z]},i) => x!==i || y!==0 || z!==0))
        throw Error('Expected five consecutive points on the shelf')
    const ids = home.points.map(p => p.id)
    const rows = fixed.map(jumps => readEquality(sentence(jumps),home))
    const pages = Array.from({length:3**names.length},(_,n)=>{
        const pose = n.toString(3).padStart(names.length,'0')
        const positions = new Map(ids.map((id,i)=>[id,[i,Number(pose[i]),0]]))
        return { pose, at:id=>positions.get(id) }
    })
    function evaluate(law, page) {
        const {status} = checkAffineCounterexample(law,[],page.at)
        if (status==='goal-holds') return true
        if (status==='refuted') return false
        throw Error('Unreadable equality')
    }
    const fixedBits = pages.map(p => rows.reduce((mask,law,i) => mask | Number(evaluate(law,p))<<i,0))
    let edited, question

    function bind(jumps) {
        if (edited?.jumps === jumps) return edited
        const last = readEquality(sentence(jumps),home)
        const holds = pages.map((p,i)=>fixedBits[i] | Number(evaluate(last,p))<<rows.length)
        return edited = { jumps, laws:[...rows,last], holds }
    }

    function inquire({ ask, keep, shelves, jumps }) {
        if (question?.ask===ask && question.keep===keep && question.shelves===shelves && question.jumps===jumps)
            return question
        const { laws, holds } = bind(jumps)
        const breaks = [], releases = new Map()
        let allowed = 0
        for (const [i,page] of pages.entries()) {
            const drop = keep & ~holds[i]
            const addShelf = shelves===2 && page.pose.includes('1')
            const mask = drop | (addShelf ? 1<<laws.length : 0)
            if (!mask) allowed++
            if (holds[i] & 1<<ask) continue
            if (!mask) breaks.push(page.pose)
            else if (!releases.has(mask)) releases.set(mask,{ drop, addShelf, pose:page.pose })
        }
        const variations = breaks.length ? [] : minimalChoices(releases)
        const indices = laws.flatMap((_,i) => keep & 1<<i ? [i] : [])
        let proofs
        const supports = () => proofs ??= signedSupports(laws[ask],indices.map(i=>laws[i])).map(({weights,scale}) => ({
            scale, terms:weights.flatMap((w,j) => w ? [{ index:indices[j], weight:w }] : []),
        }))
        return question = { ask, keep, shelves, jumps, holds, allowed, variations,
            breaks:Object.freeze(breaks), supports, clauses:laws.map(law=>law.expression.source) }
    }

    return state => {
        const parsed = unpack(pack(state))
        if (!parsed || Object.keys(parsed).some(key=>parsed[key]!==state[key])) throw Error('Invalid question')
        const { pose, ask, keep, shelves } = state
        const { holds, allowed, breaks, supports, clauses, variations } = inquire(state)
        const here = holds[parseInt(pose,3)]
        const broken = keep & ~here
        const offShelf = shelves===2 && pose.includes('1')
        const status = broken || offShelf ? 'outside' : here & 1<<ask ? 'fits' : 'counterexample'
        return { status, broken, offShelf, allowed, breaks, supports, clauses, variations }
    }
}
