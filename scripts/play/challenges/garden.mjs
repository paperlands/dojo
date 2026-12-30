import { paper } from './paper.mjs'
import { captureCut, measureAtCut, readEquality, signedSupports } from './check.mjs'
import { carry, tie } from './carry.mjs'
import { preparePointRead } from '../../../assets/js/turtling/laws/point_state.js'
import { sub } from '../../../assets/js/turtling/laws/vec3.js'

function sheet(source, names) {
    const w = paper(source)
    const roles = Object.fromEntries(Array.from(names,n => [n,w.point(n)]))
    function read() {
        const cut = captureCut(w.s, roles)
        if (cut.status !== 'captured') throw Error(cut.reason)
        return Object.fromEntries(cut.points.map(({role,position}) => [role,position]))
    }
    function offers(name) {
        const f = roles[name]
        return w.s.registry.get(f.id) === f && preparePointRead(w.s)(f).interaction.offered
    }
    return { source, w, roles, read, offers, pull:w.pull, close:() => w.s.removeChild('host') }
}

const line = 'let M.position-A.position = B.position-M.position'
const driven = 'let M.position = (A.position+B.position)/2'

export function bar(held, follow = false) {
    const a = held==='A' ? 'let A = (-90,0)' : 'jmpto -90 0\nlet A'
    const m = held==='M' ? 'let M = (0,0)' : 'jmpto 0 0\nlet M'
    return sheet(['hide',a,m,'jmpto 90 0','let B',follow ? driven : line].join('\n'),'AMB')
}

export function crossing(source, tied) {
    const board = sheet(tied ? tie(source) : source,'ABCD')
    const study = carry(board.w)
    return { ...board, compare:study.read }
}

const stitches = [
    'let P.position-A.position = B.position-P.position',
    'let P.position-C.position = D.position-P.position',
    'let C.position-A.position = B.position-D.position',
]

export function cloth(active) {
    const rules = stitches.filter((_,i) => active[i])
    const board = sheet(['hide','jmpto -78 -46','let A','jmpto 78 46','let B',
        'jmpto -78 46','let C','jmpto 78 -46','let D','jmpto 0 0','let P',...rules].join('\n'),'ABCDP')
    const { w, roles } = board
    const premises = w.s.laws.active(), version = w.s.laws.version
    const opening = captureCut(w.s,roles)
    const goals = stitches.map(rule => readEquality(rule,opening))
    const entailed = goals.map((goal,i) => active[i] || signedSupports(goal,premises).length > 0)
    function inspect() {
        const cut = captureCut(w.s, roles)
        const live = cut.status==='captured' && w.s.laws.version===version
        return goals.map((goal,i) => live
            ? { entailed:entailed[i], status:measureAtCut(cut,goal).status }
            : { entailed:false, status:'unknown' })
    }
    return { ...board, inspect }
}

export function puzzle(source, round) {
    const board = crossing(source,false)
    const rounds = [
        [[-110,-48],[-90,22],[50,-15],[120,-35]],
        [[-120,32],[-64,-10],[52,14],[10,70]],
        [[-57,-42],[-117,3],[65,-5],[137,16]],
    ]
    const positions = rounds[round % rounds.length]
    for (const [i,n] of [...'ACDB'].entries()) board.pull(n,...positions[i])
    const trace = new Map()
    function measure() {
        const {at, landing, meets} = board.compare()
        const fixed = Math.hypot(...sub(at.C,at.A)), moving = Math.hypot(...sub(at.B,at.D))
        return { at, landing, meets, close:Math.abs(fixed-moving)<=2, fixed, moving }
    }
    function pull(key,x,y) {
        board.pull(key,x,y)
        const {at,close} = measure()
        if (close) trace.set(at.B.slice(0,2).map(x=>Math.round(x/3)).join(','),at.B)
    }
    return { ...board, pull, inspect:() => ({ ...measure(), trace:[...trace.values()] }) }
}
