import { firstMeeting, makePath } from '../../../assets/js/turtling/geometry.js'
import { steps } from './wheel.mjs'

const turn = 2 * Math.PI
const point = (x,y) => [x,y,0]
const origin = point(0,0)
const at = (track,i) => track[(i % steps + steps) % steps]
const series = fn => Array.from({ length: steps }, (_,i) => fn(i))
const plus = (a,b,t=1) => point(a[0]+t*b[0], a[1]+t*b[1])
const rotate = ([x,y],a,m=1) => point(m*(x*Math.cos(a)-y*Math.sin(a)), m*(x*Math.sin(a)+y*Math.cos(a)))

export const sources = {
    wheel: 'Wheel', across: 'Horizontal slide', up: 'Vertical slide',
    lift: 'Lift pen', area: 'Area pen', length: 'Length pen', still: 'Centre',
}

export function readings(samples) {
    if (samples.length !== steps+1 || samples.some((s,i) => s.step !== i)) throw Error('Need one ordered turn')
    return Object.fromEntries(Object.keys(sources).map(key => [key,series(i => {
        const { p,q,r,tip,gauge } = samples[i]
        const c = point(3,24)
        switch (key) {
            case 'wheel': return plus(p,c,-1)
            case 'across': return plus(q,c,-1)
            case 'up': return plus(r,c,-1)
            case 'lift': return point(gauge[0],r[1]-q[1])
            case 'area': return [...tip]
            case 'length': return point(gauge[0],5*(gauge[1]-27))
            case 'still': return origin
        }
    })]))
}

export const recipes = {
    'Mixing bar': { a:'lift', b:'area', amount:50 },
    'Wheel on wheel': { kind:'carry', rate:-4, amount:46 },
    'Trammel': { a:'across', b:'up', amount:32 },
    'Loom': { kind:'weave', speed:3, rate:4, amount:100 },
    'Echo': { a:'area', b:'area', lag:9, copies:3, delay:4 },
    'Cam': { kind:'cam', a:'lift', amount:240, rate:2, lag:5 },
    'Garden': { kind:'carry', amount:75, rate:-2, copies:7, delay:2, variation:38 },
    'Travelling garden': { kind:'carry', amount:58, rate:-3, copies:6, delay:2, variation:32, mount:'lift', spin:1 },
}

export function recipe(name) {
    return {
        kind:'mix', a:'wheel', b:'wheel', speed:1, rate:1, lag:0, amount:50,
        driver:'still', mount:'still', spin:0, copies:1, delay:0, variation:0, ...recipes[name],
    }
}

export function chain() {
    return [
        recipe('Trammel'),
        { ...recipe('Cam'), a:'pen0' },
        { ...recipe('Loom'), b:'pen1', rate:2 },
        { ...recipe('Echo'), a:'pen2', b:'pen2', lag:5, copies:1 },
        { ...recipe('Travelling garden'), mount:'pen3' },
    ]
}
export function strokes(track) {
    const runs = []
    let run
    for (const p of [...track,track[0]]) {
        if (!p) { run = null; continue }
        if (!run) { run = []; runs.push(run) }
        run.push(p)
    }
    return runs.filter(r => r.length > 1)
}

function follower(profile) {
    const path = makePath(strokes(profile))
    const reach = 1 + Math.max(0, ...profile.filter(Boolean).map(p => Math.hypot(...p)))
    return series(i => {
        const ray = rotate(point(0,reach), -turn*i/steps)
        const hit = firstMeeting(path,ray,origin)
        if (hit.kind === 'unresolved') throw Error('Cannot measure cam contact')
        return hit.kind === 'point' ? Math.hypot(...hit.at) : null
    })
}

function combine(kind,a,b,t,rest) {
    if (!a || !b) return null
    switch (kind) {
        case 'mix': return plus(a,plus(b,a,-1),t)
        case 'carry': return plus(a,b,t)
        case 'weave': return point(a[0],t*b[1])
        case 'cam': return point(b[0],t*(a[1]-rest))
        default: throw Error('Unknown join')
    }
}

function stage(bank, job) {
    const { kind, speed, rate, lag, amount, copies, delay, variation, spin } = job
    const a = bank.get(job.a), b = bank.get(job.b), mount = bank.get(job.mount)
    const driver = bank.get(job.driver)
    if (!a || !b || !mount || !driver) throw Error('Use only earlier pens')
    const cam = kind === 'cam' ? follower(a) : null
    const heights = cam?.filter(h => h !== null)
    const rest = heights?.length ? (Math.min(...heights)+Math.max(...heights))/2 : 0
    const joints = series(i => {
        const h = cam && at(cam,i*speed)
        const left = !cam ? at(a,i*speed) : h === null ? null : point(0,h)
        const right = at(b,i*rate-lag)
        const offset = driver[i] ? driver[i][0]/30 : null
        const pen = offset == null ? null : combine(kind,left,right,amount/100 + offset,rest)
        return { left, right, offset, pen }
    })
    const pens = Array.from({ length:copies }, (_,j) => series(i => {
        const { pen } = at(joints,i-j*delay)
        if (!pen || !mount[i]) return null
        const angle = turn*(j/copies + spin*i/steps)
        const scale = 1 - variation/100*j/Math.max(1,copies-1)
        return plus(mount[i],rotate(pen,angle,scale))
    }))
    return { pens, joints, mount, profile:cam ? a : null }
}

export function compose(materials, jobs) {
    const bank = new Map(Object.entries(materials))
    return jobs.map((job,i) => {
        const result = stage(bank,job)
        bank.set('pen'+i,result.pens[0])
        return result
    })
}

export function camView(profile, angle) {
    return profile.map(p => p && rotate(p,turn*angle/steps))
}

export function sketch(points) {
    const loop = [...points,points[0]]
    const length = [0]
    for (let i = 1; i < loop.length; i++) {
        const [x,y] = plus(loop[i],loop[i-1],-1)
        length.push(length[i-1] + Math.hypot(x,y))
    }
    if (points.length < 3 || !(length.at(-1) > 1)) return null
    let j = 1
    return series(i => {
        const d = length.at(-1)*i/steps
        while (length[j] <= d) j++
        const t = (d-length[j-1])/(length[j]-length[j-1])
        return plus(loop[j-1],plus(loop[j],loop[j-1],-1),t)
    })
}

export function paperInk(pens) {
    return pens.flatMap(strokes).map((run,i) => {
        const places = run.map(p => '(' + p.map(n => Number(n.toFixed(6))).join(',') + ')')
        return 'let trail' + (i+1) + ' = path ' + places.join(' ')
    }).join('\n')
}
