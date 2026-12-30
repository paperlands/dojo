import { Parser } from '../../../assets/js/turtling/mafs/parse.js'
import { Evaluator } from '../../../assets/js/turtling/mafs/evaluate.js'

const skew = [[1,0],[.28,.79]], box = [[1,0],[0,.72]], diamond = [[.73,.46],[.73,-.46]]
const square = [[1,0],[0,1]], honey = [[1,0],[.5,Math.sqrt(3)/2]]
const half = '(-p.x,-p.y)', third = '(-p.x-p.y,p.x)', quarter = '(-p.y,p.x)', sixth = '(-p.y,p.x+p.y)'
const fold = '(p.x,-p.y)', swap = '(p.y,p.x)', flat = '(p.x+p.y,-p.y)'
const slide = '(p.x+1/2,-p.y)', stagger = '(p.x+1/2,1/2-p.y)'

export const recipes = {
    p1: [skew], p2: [skew,half],
    pm: [box,fold], pg: [box,slide], cm: [diamond,swap],
    pmm: [box,half,fold], pmg: [box,half,slide], pgg: [box,half,stagger], cmm: [diamond,half,swap],
    p4: [square,quarter], p4m: [square,quarter,fold], p4g: [square,quarter,stagger],
    p3: [honey,third], p3m1: [honey,third,swap], p31m: [honey,third,flat],
    p6: [honey,sixth], p6m: [honey,sixth,flat],
}

export const plus = ([x,y],[u,v]) => [x+u,y+v]
export const minus = ([x,y],[u,v]) => [x-u,y-v]
export const times = ([x,y],s) => [x*s,y*s]
const dot = ([x,y],[u,v]) => x*u+y*v
const det = ([x,y],[u,v]) => x*v-y*u
export const linear = ([a,b],[x,y]) => plus(times(a,x),times(b,y))
export const apply = (g,p) => plus(linear(g,p),g[2])
const order = ([a,b]) => ({2:1,1:6,0:4,'-1':3,'-2':2})[a[0]+b[1]]
export const reversed = ([a,b]) => det(a,b)<0
const origin = [0,0], X = [1,0], Y = [0,1]
const wrap = x => x-Math.floor(x)
const modulo = p => p.map(wrap)
const key = p => p.map(x=>Math.round(wrap(x)*1e8)%1e8).join(',')
const signature = ([a,b,t]) => [a,b,key(t)].join(';')
export const inverse = ([a,b],p) => [det(p,b)/det(a,b),det(a,p)/det(a,b)]
export const pairs = radius => {
    const range = Array.from({length:2*radius+1},(_,i)=>i-radius)
    return range.flatMap(x=>range.map(y=>[x,y]))
}

function generator(expression) {
    const parser = new Parser(), ev = new Evaluator()
    parser.defineFunction('step(p)',expression,{})
    ev.userFunctions = parser.userspace
    const at = ([x,y]) => ev.run(parser.parse(`step((${x},${y}))`),{}).map(Number)
    const t = at(origin)
    return [minus(at(X),t),minus(at(Y),t),t]
}

export function orbit([, ...rules]) {
    const moves = rules.map(generator)
    const seed = [X,Y,origin], seen = new Map([[signature(seed),seed]])
    for (const [a,b,t] of seen.values()) for (const g of moves) {
        const next = [linear(g,a),linear(g,b),modulo(apply(g,t))]
        seen.set(signature(next),next)
        if (seen.size > 12) throw new Error('Not a primitive wallpaper cell')
    }
    return [...seen.values()]
}

function latticeMaps(basis) {
    const [u,v] = basis, area = Math.abs(det(u,v))
    const size = Math.max(dot(u,u),dot(v,v))
    if (!Number.isFinite(size/area) || size/area > 32) throw new Error('Use a reduced, independent basis')
    const vectors = pairs(Math.ceil(size/area))
    const equal = (a,b) => Math.abs(a-b) < size*1e-9
    const match = w => vectors.filter(p => {
        const q = linear(basis,p)
        return equal(dot(q,q),dot(w,w))
    })
    const maps = []
    for (const a of match(u)) for (const b of match(v)) {
        if (Math.abs(det(a,b)) === 1 && equal(dot(linear(basis,a),linear(basis,b)),dot(u,v))) maps.push([a,b])
    }
    return maps
}

const rectangular = ([a,b]) => a[1]%2 === 0 && b[0]%2 === 0
const fixed = (g,p) => key(apply(g,p)) === key(p)

function centres(turns) {
    const points = new Map()
    for (const [a,b,t] of turns) {
        const n = order([a,b])
        if (n === 1) continue
        const basis = [minus(X,a),minus(Y,b)]
        const index = det(...basis)
        for (let i=0;i<index;i++) for (let j=0;j<index;j++) {
            const p = modulo(inverse(basis,plus(t,[i,j])))
            if ((points.get(key(p))?.order ?? 0)<n) points.set(key(p),{p,order:n})
        }
    }
    return [...points.values()]
}

const gcd = (a,b) => b ? gcd(b,a%b) : Math.abs(a)

export function axisLines(basis, [a,b,t], radius) {
    const u = plus(X,a), v = plus(Y,b)
    const along = dot(u,u) ? u : v
    const step = linear(basis, times(along, 1/gcd(...along)))
    const length = Math.hypot(...step)
    const tangent = times(step,1/length)
    const normal = [-tangent[1],tangent[0]]
    const lines = new Map()
    for (const shift of pairs(radius)) {
        const delta = linear(basis,plus(t,shift))
        const distance = dot(normal,delta)/2
        const slide = dot(tangent,delta)/length
        const glide = Math.abs(slide-Math.round(slide)) > 1e-8
        lines.set(Math.round(distance*1e8), { tangent, point: times(normal,distance), glide })
    }
    return [...lines.values()]
}

export function classify(basis, marks) {
    const lattice = latticeMaps(basis)
    const cell = new Map(marks.map(p=>[key(p),p]))
    if (!cell.size) throw new Error('An empty cell has no discrete signature')
    const anchor = marks[0], maps = []
    for (const A of lattice) {
        const from = linear(A,anchor)
        for (const to of cell.values()) {
            const g = [...A,modulo(minus(to,from))]
            if (!marks.every(p=>cell.has(key(apply(g,p))))) continue
            if (order(A)===1 && key(g[2])!==key(origin)) throw new Error('Hidden translation: use a primitive cell')
            maps.push(g)
        }
    }
    const turns = maps.filter(g=>!reversed(g)), axes = maps.filter(reversed)
    const n = turns.length, mirrors = axes.filter(g=>axisLines(basis,g,1).some(line=>!line.glide)).length
    const centred = lattice.length===4 && !lattice.filter(reversed).every(rectangular)
    const type = ({2:'oblique',4:centred?'centred rectangular':'rectangular',8:'square',12:'hexagonal'})[lattice.length]
    const hubs = centres(turns).map(h=>({...h,onMirror:axes.some(g=>fixed(g,h.p))}))
    const through = hubs.filter(h=>h.order===n).every(h=>h.onMirror)
    let name = `p${n}`
    if (axes.length) {
        if (n===1) name = !rectangular(axes[0]) ? 'cm' : mirrors ? 'pm' : 'pg'
        if (n===2) name = !rectangular(axes[0]) ? 'cmm' : ['pgg','pmg','pmm'][mirrors]
        if (n===3) name = through ? 'p3m1' : 'p31m'
        if (n===4) name = through ? 'p4m' : 'p4g'
        if (n===6) name = 'p6m'
    }
    return { name,type,n,mirrors,axes,hubs,maps }
}