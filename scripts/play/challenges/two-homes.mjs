import { buildWorld, drive, ends, fork } from '../../../test/js/laws/harness.mjs'
import { frameWorldTransform } from '../../../assets/js/turtling/frame_tree.js'
import { headingOf } from '../../../assets/js/turtling/laws/relations.js'

export const opening = Object.freeze({ x:0, y:0, turn:0 })
export const bearings = ['East','North','West','South']
export const secret = 'goto 2 1'

export function guessLine(text) {
    const line = text.trim().replace(/[ \t]+/g,' ')
    if (!/^(?:fw -?[0-6]|goto -?[0-6] -?[0-6])$/.test(line))
        throw Error('Try fw 1 or goto x y with whole numbers from −6 to 6.')
    return line
}

export function trip({x,y,turn}, text) {
    if (![x,y].every(n=>Number.isInteger(n) && Math.abs(n)<=6) || !Number.isInteger(turn) || !bearings[turn])
        throw Error('Start on the grid.')
    const source = wings(`jmpto ${x} ${y}\nlt ${90*turn}`,guessLine(text))
    const {ink,pose}=perform(source)
    const point = p => p.slice(0,2).map(value=>{
        const k=Math.round(value)
        if (!(Math.abs(k-value)<1e-8)) throw Error('Expected a grid point')
        return k || 0
    })
    const path=[[x,y],...ink.map(point)]
    const landing=point(pose.position)
    const facing=Math.round(headingOf(pose.rotation))
    if (facing!==[90,0,270,180][turn] || !same(path.at(-1),landing))
        throw Error('Cannot verify the last pose')
    return {source, path, landing, home:same(landing,[x,y]), facing}
}

export function swing(degrees,across,up,preview=false) {
    if (!Number.isFinite(degrees) || degrees<0 || degrees>360 ||
        ![across,up].every(n=>Number.isInteger(n) && Math.abs(n)<=4)) throw Error('Outside the compass')
    const setup=`jmpto 2 1
lt ${degrees}
jmp ${across}
lt 90
jmp ${up}
rt 90
let nest`
    const source=wings(setup,secret)
    if (preview) return {source,nest:perform(setup).nest}
    const {ink,pose,nest}=perform(source)
    const path=[nest,...ink]
    const landing=pose.position.slice(0,2)
    const miss=Math.hypot(landing[0]-nest[0],landing[1]-nest[1])
    return {source, path, landing, nest, miss, facing:headingOf(pose.rotation)}
}

function wings(setup,line) {
    return `${setup}

def wing do
  fw 2
  lt 90
  ${line}
  rt 90
  fw 2
  lt 90
  fw 1
  lt 90
end

loop 2 do
  wing
end`
}

function perform(source) {
    const s=buildWorld({ clock:()=>0, trace:true })
    const f=s.hotSwapChild('walker',fork('walker',source))
    try {
        const trace=drive(s)
        if (!s.done || s.errors.length) throw Error(s.errors[0]?.message ?? 'Incomplete walk')
        const nest=f.children.get('nest')
        return {
            pose:frameWorldTransform(f),
            ink:ends(trace,'walker').map(p=>p.slice(0,2)),
            nest:nest && frameWorldTransform(nest).position.slice(0,2),
        }
    } finally {
        s.removeChild('walker')
    }
}

const same=([x,y],b)=>b && x===b[0] && y===b[1]

export function compare(prediction, observation) {
    const n=Math.max(prediction.path.length,observation.path.length)
    for(let i=0;i<n;i++)
        if (!prediction.path[i] || !same(prediction.path[i],observation.path[i])) return i
    return null
}
