import { world, watchWorld } from '../../weave/world.js'
import { KEEP_CADENCE, keepGlide, mountArrivalView } from './arrival.js'
import { selection, watchSelection } from './selection-intent.js'

export function mountKeepPreview(saved, life) {
    const { addr } = saved.dataset
    const card = saved.querySelector('summary')
    let binding = null
    let flight = null
    const milestones = new Set()

    const mark = (name, options) => {
        if (milestones.has(name)) return
        milestones.add(name)
        performance.mark(`keep:${name}`, options)
    }
    const cancel = () => {
        const prior = binding
        binding = null
        prior?.stop()
    }
    const { send, retire } = mountArrivalView(saved, life, {
        cadence: KEEP_CADENCE,
        onPhase(phase, animate) {
            if (phase === 'assembly') {
                flight?.destroy()
                flight = null
                card?.removeAttribute('tabindex')
            }
            if (phase === 'clearing') {
                card?.setAttribute('tabindex', '-1')
                if (animate && card) {
                    flight = life.child()
                    const land = seatPreview(saved, card, flight)
                    flight.on(card, 'transitionend', event => {
                        if (event.target !== card) return
                        if (event.propertyName === 'transform') land?.()
                        if (event.propertyName === 'opacity') send('settled')
                    })
                }
            }
        },
    })
    const reveal = () => {
        if (binding?.drawn && (!card || saved.ownerDocument?.activeElement !== card)) send('ready')
    }

    const sync = () => {
        if (!life.alive) return
        if (!saved.open) return retire()
        const intent = selection()
        const owner = intent?.current()
        if (owner && owner.addr !== addr) return retire()
        const playback = world()
        if (binding?.owner === owner && binding?.playback === playback) return
        cancel()
        send('revoke')
        const sourceAt = intent?.sourceAt()
        if (!owner || sourceAt == null) return

        mark('source-received', { startTime: sourceAt })
        const seat = { owner, playback, stop: null, drawn: false }
        const stop = playback?.watchOuterDraw?.(addr, () => {
            if (!life.alive || binding !== seat || !saved.open || !intent.owns(owner) || world() !== playback) return
            mark('first-live-draw')
            seat.drawn = true
            reveal()
        })
        if (!stop) return
        seat.stop = stop
        binding = seat
        mark('admitted')
    }

    life.add(cancel)
    life.on(saved, 'toggle', sync)
    life.on(saved, 'focusout', () => queueMicrotask(reveal))
    life.add(watchSelection(sync))
    life.add(watchWorld(sync))
    sync()
}

function contentBox(image) {
    const box = image.getBoundingClientRect()
    const nw = image.naturalWidth
    const nh = image.naturalHeight
    if (!nw || !nh || !box.width || !box.height) return box
    const scale = Math.min(box.width / nw, box.height / nh)
    const width = nw * scale
    const height = nh * scale
    const left = box.left + (box.width - width) / 2
    const top = box.top + (box.height - height) / 2
    return { left, top, width, height, right: left + width, bottom: top + height }
}

function seatPreview(saved, card, life) {
    const doc = saved.ownerDocument
    const view = doc.defaultView
    const strip = doc.getElementById('disciple_panels')
    const image = card.querySelector('img')
    const match = () => {
        if (!image?.naturalWidth || !strip?.isConnected) return null
        const seat = Array.from(strip.querySelectorAll('[data-entry-keep]'))
            .find(el => el.dataset.entryKeep === saved.dataset.keepId)
        const work = seat?.querySelector('.work')
        if (!work?.naturalWidth) return null
        const box = strip.getBoundingClientRect()
        const style = view.getComputedStyle(strip)
        const viewport = doc.documentElement
        const bounds = {
            left: Math.max(0, box.left + (Number.parseFloat(style.paddingLeft) || 0)),
            right: Math.min(viewport.clientWidth, box.right - (Number.parseFloat(style.paddingRight) || 0)),
            top: Math.max(0, box.top),
            bottom: Math.min(viewport.clientHeight, box.bottom),
        }
        const from = contentBox(image)
        const transform = keepGlide(from, contentBox(work), bounds)
        if (!transform) return null
        const cardBox = card.getBoundingClientRect()
        return {
            seat,
            transform,
            origin: `${from.left - cardBox.left}px ${from.top - cardBox.top}px`,
        }
    }
    const landing = match()
    if (!landing) return

    saved.style.setProperty('--keep-arrival-origin', landing.origin)
    saved.style.setProperty('--keep-arrival-glide', landing.transform)
    saved.setAttribute('data-glide', '')
    life.add(() => {
        saved.style.removeProperty('--keep-arrival-origin')
        saved.style.removeProperty('--keep-arrival-glide')
        saved.removeAttribute('data-glide')
        card.style.removeProperty('transform')
    })

    let flying = true
    const stillThere = () => {
        const next = match()
        return next?.seat === landing.seat && next.transform === landing.transform
    }
    const keepCourse = () => {
        if (!flying || stillThere()) return
        flying = false
        card.style.transform = view.getComputedStyle(card).transform
        saved.removeAttribute('data-glide')
    }
    life.on(strip, 'scroll', keepCourse, { passive: true })
    life.on(view, 'resize', keepCourse)
    life.on(doc, 'phx:update', keepCourse)
    return () => {
        if (!flying) return
        keepCourse()
        if (!flying) return
        flying = false
        landing.seat.querySelector('.rim')?.animate([
            { boxShadow: 'none' },
            { boxShadow: 'inset 0 0 12px var(--rim-out)', offset: 0.24 },
            { boxShadow: 'none' },
        ], { duration: 420, easing: 'ease-out' })
    }
}
