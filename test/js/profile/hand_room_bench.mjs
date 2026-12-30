import assert from 'node:assert/strict'
import { Session } from 'node:inspector/promises'
import { readFileSync } from 'node:fs'
import { createPointReadCache } from '../../../assets/js/turtling/laws/point_state.js'
import { frameWorldTransform, worldTransform } from '../../../assets/js/turtling/frame_tree.js'
import { createGesture } from '../../../assets/js/turtling/laws/gesture.js'
import { seat, drainAll } from './movement_fixture.mjs'
import { claimStage } from '../../../assets/js/turtling/publication.js'
import { pressure } from './pressure.mjs'
import { AUTHORED } from '../../../assets/js/turtling/laws/authored.js'

const drawing = readFileSync(new URL('../../../scripts/play/rungs/two-ways-round.plang', import.meta.url), 'utf8')
const ring = drawing.split('fn rim')[0]
const pair = 'let A\nlet B\nlet A.x-B.y=0'
const variants = {
    solo: 'let A\nlet B',
    pair,
    stops: pair+'\nlet B.y<=30\nlet B.y>=-30',
    fold: ring,
    ink: ring+'\nlet around=trace A world\nlet along=trace B world',
    chain: 'let A\nlet B\nlet A.x-B.y=0\n' +
        Array.from({length: 10}, (_, i) => `let R${i}\nlet ${i ? 'R'+(i-1)+'.z' : 'B.y'}-R${i}.z=0`).join('\n'),
}
const counts = (process.env.COUNTS ?? '0,200').split(',').map(Number)
const samples = Number(process.env.SAMPLES ?? 300)
const pointer = process.argv.includes('--pointer')
const sparse = process.argv.includes('--paper')
assert.ok(!sparse || pointer)
const mode = process.env.PHASE ?? 'frame'
assert.ok(['frame','read','drag'].includes(mode))
const background = process.env.BG ?? 'pin'
const fixtures = (process.env.CASES ?? Object.keys(variants).join(',')).split(',')

async function profile(step) {
    const session = new Session()
    session.connect()
    try {
        await session.post('Profiler.enable')
        await session.post('Profiler.setSamplingInterval', {interval: 200})
        await session.post('Profiler.start')
        for (let i = 0; i < samples; i++) step(i)
        const { profile } = await session.post('Profiler.stop')
        const ticks = new Map()
        for (const {callFrame: f, hitCount} of profile.nodes) {
            const key = (f.url.split('/').at(-1) || 'v8')+':'+(f.functionName || f.lineNumber+1)
            ticks.set(key, (ticks.get(key) ?? 0) + hitCount)
        }
        return { ticks: profile.samples.length, top: Object.fromEntries([...ticks].sort((a,b) => b[1]-a[1]).slice(0,15)) }
    } finally { session.disconnect() }
}

async function allocation(step) {
    const session = new Session()
    session.connect()
    const collected = process.env.HEAP === 'all'
    try {
        global.gc()
        await session.post('HeapProfiler.startSampling', {samplingInterval:4096,
            includeObjectsCollectedByMajorGC:collected, includeObjectsCollectedByMinorGC:collected})
        for (let i = 0; i < samples; i++) step()
        global.gc()
        const {profile} = await session.post('HeapProfiler.stopSampling')
        const sizes = new Map()
        let bytes = 0
        function walk({callFrame:f,children,selfSize}) {
            const key = f.url.split('/').at(-1)+':'+(f.functionName || f.lineNumber+1)
            bytes += selfSize
            sizes.set(key,(sizes.get(key) ?? 0)+selfSize)
            for (const child of children) walk(child)
        }
        walk(profile.head)
        return {collected,bytes,top:Object.fromEntries([...sizes].sort((a,b)=>b[1]-a[1]).slice(0,12))}
    } finally {session.disconnect()}
}
async function exceptions(step) {
    const session = new Session()
    session.connect()
    const caught = {}
    try {
        await session.post('Debugger.enable')
        session.on('Debugger.paused', ({params}) => {
            const key = params.callFrames[0].functionName + ': ' + params.data?.description?.split('\n')[0]
            caught[key] = (caught[key] ?? 0) + 1
            session.post('Debugger.resume')
        })
        await session.post('Debugger.setPauseOnExceptions',{state:'all'})
        for (let i = 0; i < samples; i++) step()
        await session.post('Debugger.setPauseOnExceptions',{state:'none'})
    } finally { session.disconnect() }
    return { caught }
}
function grip(s, point, cache) {
    const noop = () => {}
    const project = ([x,y]) => ({ x:10*x, y:10*y })
    let submitted = 0
    const gesture = createGesture({
        candidates: () => [{name:point.name,frame:point}],
        anchorOf: f => frameWorldTransform(f), birthOf: f => worldTransform(f),
        locusOf: f => cache.read(s)(f).locus,
        registered: f => s.registry.get(f.id) === f,
        revision: () => s.motionRevision, homeOf: f => s.handHome(f),
        project, facing: () => [0,0,-1],
        rayAt: (x,y) => ({ origin:[x/10,y/10,100], direction:[0,0,-1] }),
        capture:noop, release:noop, setControls:noop, controlsEnabled:() => true,
        onReadout:noop, wake:noop,
        requestMotion(...args) {
            const r = s.requestMotion(...args)
            if (r.kind !== 'accept') throw Error(r.kind)
            submitted++
            return r
        },
    })
    assert.ok(gesture.pointerDown({pointerId:1,...project(frameWorldTransform(point).position)}).claimed)
    return (x,y) => {
        const before = submitted
        gesture.pointerMove({pointerId:1,x:10*x,y:10*y})
        if (submitted !== before+1) throw Error('pointer did not submit exactly one motion')
    }
}
async function measure(name, count) {
    const backdrop = Array.from({length:count}, (_, i) => background === 'pin'
        ? `let P${i}=(${i},0,0)`
        : `let P${i}\nlet P${i}.y=P${i}.x`).join('\n')
    assert.ok(Object.hasOwn(variants, name))
    const {scheduler:s,host,state} = seat(variants[name]+'\n'+backdrop)
    assert.deepEqual(s.errors.map(e => e.message), [])
    assert.equal(host.unresolved,null)
    assert.ok(s.done)
    const A = host.children.get('A'), B = host.children.get('B')
    if (process.env.ACCESSOR) {
        const law = s.laws.active().find(l => l.feature === 'equation')
        assert.ok(law)
        s.laws.apply({ ...law, expression: { ...law.expression, get value() { return law.expression.value } } })
    }
    const frames = [...host.children.values()]
    assert.equal(frames.length, count+(name === 'chain' ? 12 : 2))
    const circular = name === 'fold' || name === 'ink'
    const cache = createPointReadCache()
    const next = Array.from({length:96}, (_, i) => {
        const phi = 2*Math.PI*i/96
        return { ...A.transform.deref(), position:[60*Math.sin(phi),60*Math.cos(phi)-(circular?60:0),0] }
    })
    function pass() {
        const read = cache.read(s)
        for (const f of frames) read(f)
        return read
    }
    const one = pass(), two = pass()
    const reused = frames.filter(f => one(f) === two(f)).length
    const paper = sparse && claimStage(s)
    let owners = 0, events = 0, sheets = 0
    function drainPaper() {
        if (!paper) return drainAll(s)
        for (const [, frame] of paper.pendingPaper()) {
            owners++
            if (frame.channel.length) events += frame.channel.drain(paper.token).length
            if (paper.takeSheet(frame.sheet)) sheets++
        }
    }
    const move = pointer && grip(s,A,cache)
    let cursor = pointer ? 1 : 0
    const movers = frames.slice(0, name === 'chain' ? 12 : 2)
    const split = !!process.env.BREAKDOWN
    let tickMs = 0, drainMs = 0, overlayMs = 0
    function step() {
        let elapsed = 0
        if (mode !== 'read') {
            const start = performance.now()
            const wish = next[cursor++ % next.length]
            if (move) move(wish.position[0],wish.position[1]+(circular ? 60 : 0))
            else {
                const r = s.requestMotion(A, wish, s.motionRevision, null, {drag:true})
                if (r.kind !== 'accept') throw Error(r.kind)
            }
            elapsed = performance.now()-start
            if (pointer) {
                for (let i=0; i<2; i++) {
                    const tick = split && performance.now()
                    s.tick(state.now += 1000/120)
                    const drain = split && performance.now()
                    drainPaper()
                    s.readouts.drain()
                    if (split) {
                        tickMs += drain-tick
                        drainMs += performance.now()-drain
                    }
                }
            } else for (const point of movers) point.channel.drain()
        }
        if (mode !== 'drag') {
            const start = split && performance.now()
            pass()
            if (split) overlayMs += performance.now()-start
        }
        return elapsed
    }
    for (let i = 0; i < 100; i++) step()
    tickMs = drainMs = overlayMs = 0
    owners = events = sheets = 0
    const stats = process.env.HEAP ? await allocation(step)
        : process.env.EXCEPTIONS ? await exceptions(step)
        : process.env.CPU ? await profile(step) : await pressure(samples,step)
    const [x] = frameWorldTransform(A).position
    const [,y] = frameWorldTransform(B).position
    if (name !== 'solo') assert.ok(Math.abs(x-y) < 1e-6)
    if (name === 'chain') assert.ok(Math.abs(x-frameWorldTransform(host.children.get('R9')).position[2])<1e-6)
    if (circular) assert.ok(Math.abs(Math.hypot(...frameWorldTransform(A).position)-60)<1e-6)
    const meanHandMs = stats.handMs == null ? undefined : +(stats.handMs/samples).toFixed(4)
    if (paper) {
        Object.assign(stats,{owners,events,sheets})
        paper.release()
    }
    const controls = { pointer, sparse, accessor: !!process.env.ACCESSOR, recheck: !!process.env.RECHECK }
    const breakdown = split && pointer ? { tickMs, drainMs, overlayMs } : {}
    console.log(JSON.stringify({ name, count, background, mode, samples, reused, ...controls, ...stats, meanHandMs, ...breakdown }))
}

if (process.env.RECHECK) {
    const measurePin = AUTHORED.position.measure
    AUTHORED.position.measure = (law, ctx) => measurePin(law, ctx)
}
for (const count of counts) for (const name of fixtures) await measure(name,count)
