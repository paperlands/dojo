import { pathToFileURL } from 'node:url'
import { buildWorld, fork, worldOf } from '../laws/harness.mjs'
import { startObservatory } from '../../../assets/js/turtling/profile/observatory.js'

const pair = `let A
jmp 5
let B
let distance(A,B) = 5
let A.x <= 12
as A do
  fw 2
  fw 1
  wait 1
  fw 20
  fw 3
  shout "home" x
end
wait 0.5
let late = trace A world
wait 1
jmpto A.x B.x`

function endpointReply({ frame, requested }) {
    const reply = { accepted: true, transform: requested }
    if (frame.name === 'A') {
        const b = frame.parent.children.get('B')
        reply.component = [{ frame: b, transform: requested }]
    }
    return reply
}

export function theatre({ capacity = 64, slice = null, deferred = false, ...options } = {}) {
    let budget = 0, ticks = 0
    const ink = [], letters = []
    const s = buildWorld({ ...options, capacity, trace: true, clock: () => budget += 0.05,
        onShout: (from, topic, value) => letters.push([from, topic, value]) })
    function seat(name, source, fresh = false) {
        s.sliceFor(slice)
        return s.hotSwapChild(name, fork(name, source), { deferStart: deferred, fresh })
    }
    async function through(ms, deliver) {
        for (let i = 0; i < 256; i++) {
            s.sliceFor(slice)
            s.tick(ms)
            ticks++
            for (const frame of s.registry.values()) for (const event of frame.channel.drain()) {
                if (event.type !== 'path') continue
                for (let j = 1; j < event.points.length; j++) ink.push([frame.name, event.points[j-1], event.points[j]])
            }
            if (s.errors.length) throw Error(s.errors[0].message)
            if (s.isSettledThrough(ms)) return
            if (deliver) await deliver()
        }
        throw Error(`Did not settle through ${ms} ms`)
    }
    return { s, seat, through, ink, letters, get ticks() { return ticks } }
}

export async function coupling({ admission = 'native', pencil = true, watching = true, fine = false, ...settings } = {}) {
    const pending = [], offers = [], replies = [], configurations = []
    const admit = request => {
        if (request.frame.name === 'A') offers.push([request.from.position[0], request.requested.position[0]])
        return endpointReply(request)
    }
    const admitAsync = request => new Promise(resolve => pending.push({ request, resolve }))
    const producer = admission === 'native' ? {} : admission === 'delayed' ? { admitAsync } : { admit }
    const stage = theatre({ ...settings, ...producer })
    const { s, seat, through, letters, ink } = stage
    const monitor = watching ? startObservatory({ scheduler: s }, { capacity: 4096 }) : null
    const stop = s.onAcceptedChange(() => {
        const children = s.root.children.get('host')?.children
        const a = children?.get('A'), b = children?.get('B')
        if (!a || !b) return
        const [x, y] = [worldOf(a)[0], worldOf(b)[0]]
        const prior = configurations.at(-1)
        if (!prior || x !== prior[0] || y !== prior[1]) configurations.push([x, y])
    })
    const late = () => s.readScalar('late').value?.runs
    const audiences = () => ({
        pair: configurations.at(-1), pencil: late(),
        accepted: s.readAcceptedTrace(['host', 'A'])?.pointCount,
        delivered: ink.length, letters: letters.length, settled: s.isSettledThrough(s.time.current),
    })
    async function release() {
        if (!pending.length) return
        const { request, resolve } = pending.shift()
        const before = audiences()
        resolve(admit(request))
        await Promise.resolve()
        if (request.frame.name === 'A') replies.push({ x: request.requested.position[0], before, after: audiences() })
    }
    try {
        const host = seat('host', pencil ? pair : pair.replace('let late = trace A world', ''))
        for (let t = 0; t <= 2000; t += fine ? 50 : 2000) await through(t, release)
        const capture = monitor?.read()
        if (capture?.dropped || capture?.gaps.length) throw Error('Incomplete Observatory record')
        const reading = { configurations, letters, ink, destination: worldOf(host),
            walk: s.readPlace(['host', 'A'], 'path').value.runs, done: s.done }
        return { reading, late: late(), offers, replies, work: { ticks: stage.ticks, events: capture?.total } }
    } finally {
        stop()
        monitor?.stop()
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    for (const admission of ['native', 'immediate', 'delayed']) {
        const result = await coupling({ admission })
        console.log(JSON.stringify({ admission, ...result }))
    }
}
