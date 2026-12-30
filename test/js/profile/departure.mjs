import { buildWorld, fork } from '../laws/harness.mjs'
import { createObservation } from '../../../assets/js/turtling/optics.js'
import { inFrame, position } from '../../../assets/js/turtling/quantity.js'
import { cross, dot, len, sub } from '../../../assets/js/turtling/laws/vec3.js'

export const scoreURL = new URL('../../../scripts/play/rungs/departure.plang', import.meta.url)

export function setCourse(source, { release, spin, leave }) {
    return source.replace(/^let (release|spin|leave) = \d+$/gm, (_, key) => {
        const value = Number({ release, spin, leave }[key])
        if (!Number.isFinite(value) || (key === 'leave' ? value !== 0 && value !== 1 : value <= 0))
            throw Error('Invalid ' + key)
        return `let ${key} = ${value}`
    })
}

function measure(body, eye, deck) {
    const point = position(body)
    const local = inFrame(point, eye)
    const { value, rate } = inFrame(point, deck)
    return {
        ...local,
        energy: rate && dot(rate, rate) / 2,
        momentum: rate && cross(value, rate)[2],
    }
}

function lens([deck, wheel, against, bead, twin], times) {
    const observers = { deck, wheel, against, twin }
    function look(time, observer = 'deck', side = 'at') {
        const eye = observers[observer]?.observe(time, side)
        const base = deck.observe(time, side), spin = wheel.observe(time, side)
        const a = bead.observe(time, side), b = twin.observe(time, side)
        if (!eye || !base || !spin || !a || !b) return null
        const slip = inFrame(position(b), spin).rate
        return {
            bead: measure(a, eye, base), twin: measure(b, eye, base),
            axle: inFrame(position(base), eye).value,
            gap: len(sub(a.position, b.position)), slip: slip && len(slip),
        }
    }
    return { ...times, look }
}

export function departure(source, { origin, step = Infinity } = {}) {
    const s = buildWorld({ clock: () => 0, trace: true, capacity: 512 })
    const host = s.hotSwapChild('host', fork('host', source, origin), { deferStart: true })
    function advance(ms) {
        for (let i = 0; i < 32; i++) {
            s.tick(ms)
            for (const frame of s.registry.values()) frame.channel.drain()
            if (s.errors.length) throw Error(s.errors[0].message)
            if (s.isSettledThrough(ms)) return
        }
        throw Error(`Unsettled at ${ms} ms`)
    }
    advance(0)
    const scalar = key => Number(s.readScalar(key).value)
    const launch = scalar('launch'), cut = scalar('cut'), finish = scalar('finish')
    if (!(step > 0 && launch > 0 && cut > launch && finish > cut && Number.isFinite(finish)))
        throw Error('Expected a departure during the journey')
    const end = Math.ceil(finish * 1000) + 1
    for (let ms = step; ms < end; ms += step) advance(ms)
    advance(end)
    const ferry = host.children.get('ferry'), wheel = ferry.children.get('wheel')
    const histories = createObservation(s, end).histories([
        ferry, wheel, ferry.children.get('against'), wheel.children.get('bead'),
        ferry.children.get('rail').children.get('twin'),
    ])
    if (!histories) throw Error('The five journeys could not be observed together')
    return lens(histories, { launch, cut, finish, radius: scalar('radius') })
}
