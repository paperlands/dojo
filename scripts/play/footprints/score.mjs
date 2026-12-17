import { at, buildWorld, fork, worldOf } from '../../../test/js/laws/harness.mjs'

export function visits(runs, x, y, radius = 5) {
    const moments = []
    for (const run of runs) {
        let best
        for (let i = 1; i < run.length; i++) {
            const [a,b,t] = run[i-1], [c,d,end] = run[i]
            const dx = c-a, dy = d-b
            const u = ((x-a)*dx+(y-b)*dy) / (dx*dx+dy*dy || 1)
            const p = Math.min(1, Math.max(0,u))
            const distance = Math.hypot(a+p*dx-x, b+p*dy-y)
            if (distance > radius) {
                if (best) moments.push(best.beat)
                best = null
            } else if (!best || distance < best.distance) {
                best = { distance, beat: Math.round(t+p*(end-t)) }
            }
        }
        if (best) moments.push(best.beat)
    }
    return moments
}

export function instrument(source) {
    const s = buildWorld({ clock: () => 0, capacity: 512, breathEvery: 1000 })
    const score = source + '\nfn moment(t) (across(t),rise(t),t)\nlet moments = path(moment,0..360)'
    const host = s.hotSwapChild('host', fork('host',score), { deferStart: true })
    function settle() {
        for (let i=0; i<32; i++) {
            s.tick(0)
            for (const frame of s.registry.values()) frame.channel.drain()
            if (s.errors.length) throw Error(s.errors[0].message)
            if (s.isSettledThrough(0)) return
        }
        throw Error('The score did not settle')
    }
    settle()
    const point = key => worldOf(host.children.get(key))
    function move(name,x) {
        const [before,y] = point(name)
        if (x === before) return
        const reply = s.requestMotion(host.children.get(name),at(x,y),s.motionRevision,'world')
        if (reply.kind !== 'accept') throw Error('The handle refused to move')
        settle()
    }
    return { point, move, runs: name => s.readScalar(name).value.runs, close: () => s.removeChild('host') }
}
