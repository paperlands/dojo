export const STIRRING_CADENCE = Object.freeze({ kindle: 590, clearing: 650 })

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

export function mountArrivalView(element, life, { onClearing } = {}) {
    const doc = element.ownerDocument
    const preference = doc?.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)')
    const animate = () => preference && !preference.matches && !doc.hidden
    const retire = () => {
        element.remove()
        life.destroy()
    }
    const send = mountArrival(life, {
        duration(phase) {
            const beat = STIRRING_CADENCE[phase]
            return beat == null ? undefined : animate() ? beat : 0
        },
        paint(phase) {
            if (phase === 'clearing' && animate()) onClearing?.()
            element.dataset.phase = phase
            if (phase === 'living') retire()
        },
    })
    send('mount')
    return { send, retire }
}

export function mountFirstSplash(element, arena) {
    if (!element) return
    const life = arena.child()
    life.add(() => { if (element.isConnected) element.remove() })
    const { send } = mountArrivalView(element, life)
    return () => send('ready')
}

export function keepGlide(from, to, bounds) {
    if (!from.width || !from.height || !to.width || !to.height) return null
    if (to.left < bounds.left || to.top < bounds.top || to.right > bounds.right || to.bottom > bounds.bottom) return null
    const x = to.left - from.left
    const y = to.top - from.top
    return `translate(${x}px, ${y}px) scale(${to.width / from.width}, ${to.height / from.height})`
}
