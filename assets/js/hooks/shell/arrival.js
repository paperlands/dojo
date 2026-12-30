export const STIRRING_CADENCE = Object.freeze({ kindle: 590, clearing: 650 })
export const DESK_CADENCE = Object.freeze({ kindle: 200 })
export const KEEP_CADENCE = Object.freeze({ kindle: 0, clearing: 700 })

const transitions = {
    stillness: { mount: 'assembly' },
    assembly: { ready: 'kindle' },
    kindle: { settled: 'clearing', revoke: 'assembly' },
    clearing: { settled: 'living', revoke: 'assembly' },
}

export function mountArrival(life, { paint, duration }) {
    let phase = 'stillness'
    let beat = null

    function send(event) {
        const next = transitions[phase]?.[event]
        if (!life.alive || !next) return
        beat?.destroy()
        beat = null
        phase = next
        paint(phase)
        const delay = duration(phase)
        if (delay == null || !life.alive) return
        if (delay === 0) send('settled')
        else {
            beat = life.child()
            beat.timer(() => send('settled'), delay)
        }
    }

    return send
}

export function mountArrivalView(element, life, { cadence, onPhase } = {}) {
    const doc = element.ownerDocument
    const preference = doc?.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)')
    const animate = () => preference && !preference.matches && !doc.hidden
    const retire = () => {
        element.remove()
        life.destroy()
    }
    const send = mountArrival(life, {
        duration(phase) {
            const beat = cadence[phase]
            if (beat == null) return
            if (!animate()) return 0
            return typeof beat === 'function' ? beat() : beat
        },
        paint(phase) {
            onPhase?.(phase, Boolean(animate()))
            element.dataset.phase = phase
            if (phase === 'living') retire()
        },
    })
    send('mount')
    return { send, retire }
}

function paintOrigin(doc, fallback) {
    const paints = doc?.defaultView?.performance?.getEntriesByType?.('paint')
    const seen = paints?.find?.(entry => entry.name === 'first-contentful-paint')
        ?? paints?.find?.(entry => entry.name === 'first-paint')
    return seen ? seen.startTime : fallback
}

const COMMIT_CAP = 120
const DUSK_ANIMATION = /^dusk-/

function duskAnimations(element) {
    const all = element.getAnimations?.({ subtree: true }) ?? []
    return all.filter(animation => !animation.animationName || DUSK_ANIMATION.test(animation.animationName))
}

function commitAnimations(animations, life) {
    const ready = animations.map(animation => animation.ready).filter(Boolean)
    if (!ready.length) return
    return new Promise(resolve => {
        let done = false
        const finish = () => {
            if (done) return
            done = true
            guard.destroy()
            resolve()
        }
        const guard = life.child()
        guard.timer(finish, COMMIT_CAP)
        guard.add(finish)
        Promise.allSettled(ready).then(finish)
    })
}

export function mountFirstSplash(element, arena, { now } = {}) {
    if (!element) return
    const life = arena.child()
    const doc = element.ownerDocument
    const root = doc?.documentElement
    const setArrival = phase => { if (root?.dataset) root.dataset.arrival = phase }
    const clock = now ?? (() => doc?.defaultView?.performance?.now?.() ?? Date.now())
    const mountedAt = clock()
    let committed
    life.add(() => {
        setArrival('living')
        if (element.isConnected) element.remove()
    })
    const { send } = mountArrivalView(element, life, {
        onPhase(phase) {
            setArrival(phase)
        },
        cadence: {
            kindle() {
                const origin = now ? mountedAt : paintOrigin(doc, mountedAt)
                const elapsed = Math.max(0, clock() - origin)
                return Math.max(0, Math.round(DESK_CADENCE.kindle - elapsed))
            },
            clearing() {
                const animations = duskAnimations(element)
                if (!animations.length) return 0
                committed = commitAnimations(animations, life)
                Promise.allSettled(animations.map(animation => animation.finished)).then(() => send('settled'))
            },
        },
    })
    return () => {
        committed = undefined
        send('ready')
        return committed
    }
}

export function keepGlide(from, to, bounds) {
    if (!from.width || !from.height || !to.width || !to.height) return null
    if (to.left < bounds.left || to.top < bounds.top || to.right > bounds.right || to.bottom > bounds.bottom) return null
    const scale = Math.min(to.width / from.width, to.height / from.height)
    const x = to.left - from.left + (to.width - from.width * scale) / 2
    const y = to.top - from.top + (to.height - from.height * scale) / 2
    return `translate(${x}px, ${y}px) scale(${scale})`
}
