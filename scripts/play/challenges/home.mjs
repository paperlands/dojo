import { unstartedWalk } from './paper.mjs'
import { frameWorldTransform } from '../../../assets/js/turtling/frame_tree.js'
import { headingOf } from '../../../assets/js/turtling/laws/relations.js'

function checkLengths(lengths) {
    if (!Array.isArray(lengths) || lengths.length<1 || lengths.length>8 ||
        !lengths.every(n=>Number.isInteger(n) && n>=1 && n<=99)) throw Error('Use 1–8 whole lengths from 1 to 99')
}

const origin={ i:0,x:0,y:0,direction:0,home:true,facing:true,done:false }

function after(state,lengths,turn) {
    const {i,direction:d}=state
    const n=lengths[i]
    const x=state.x+[n,0,-n,0][d], y=state.y+[0,-n,0,n][d]
    const direction=(d+(turn==='R'?1:3))%4
    return { i:i+1,x,y,direction,home:x===0 && y===0,facing:direction===0,done:i+1===lengths.length }
}

export function possibilities(lengths) {
    checkLengths(lengths)
    const field=[]
    function extend(turns,history) {
        const state=history.at(-1) ?? origin
        if (state.done) return field.push({turns,history})
        for(const turn of ['R','L']) extend(turns+turn,[...history,after(state,lengths,turn)])
    }
    extend('',[])
    return field
}

export function ask(history,when,claim) {
    const visits=history.filter(when)
    const misses=visits.filter(p=>!claim(p))
    const status=!visits.length?'absent':!misses.length?'holds':misses.length===visits.length?'fails':'mixed'
    return { status,visits,misses,focus:misses[0] ?? visits[0] ?? history.at(-1) }
}

export function departure(lengths, turns) {
    checkLengths(lengths)
    if (!/^[RL]{1,8}$/.test(turns) || turns.length !== lengths.length) throw Error('Give each step a quarter turn')
    const lines = lengths.flatMap((n,i)=>['fw '+n,turns[i]==='R'?'rt 90':'lt 90'])
    const { s, walker } = unstartedWalk(lines.join('\n'))
    const path = [[0,0]], slots = [[],[],[],[]]
    let state=origin

    function step() {
        if (state.done) return
        const {i}=state
        const next = 1+2*(i+1)
        if (!walker.batch) throw Error('No walking batch')
        if (i+1<lengths.length) walker.batch.breakLine=next
        s.tick(0)
        const events=walker.channel.drain()
        const stopped = events.some(e=>e.type==='breakpoint' && e.line===next)
        if (s.errors.length || (i+1<lengths.length ? !stopped : !s.done))
            throw Error('Did not reach the requested turn')
        const pose = stopped ? walker.batch.transform : frameWorldTransform(walker)
        slots[state.direction].push(lengths[i])
        state=after(state,lengths,turns[i])
        const {x,y,direction}=state
        if (!(Math.hypot(pose.position[0]-x,pose.position[1]-y)<1e-8 &&
              Math.abs(headingOf(pose.rotation)-(90+90*direction)%360)<1e-8))
            throw Error('The walk and its compass tally disagree')
        path.push(pose.position.slice(0,2))
    }

    function read() {
        return { ...state,slots:slots.map(row=>[...row]),path:[...path],lines }
    }

    function watch(when=p=>p.facing) {
        do step(); while (!state.done && !when(state))
    }

    return { step, watch, read, close:()=>s.removeChild('walker') }
}
