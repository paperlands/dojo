import { makeHook } from '../../kernel/hook.js'
import { world, watchWorld } from '../../weave/world.js'
import { keepGlide, mountArrivalView } from './arrival.js'
import { selection, watchSelection } from './selection-intent.js'

export const KeepEntry = makeHook({
    mounted(arena) {
        const saved = this.el.querySelector('details[open]')
        if (saved) mountKeepPreview(saved, arena.child())
    },
})

function mountKeepPreview(saved, life) {
    const { addr } = saved.dataset
    let binding = null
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
    const { send, retire } = mountArrivalView(saved, life, { onClearing: () => seatPreview(saved) })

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
        const seat = { owner, playback, stop: null }
        const stop = playback?.watchOuterDraw?.(addr, () => {
            if (!life.alive || binding !== seat || !saved.open || !intent.owns(owner) || world() !== playback) return
            mark('first-live-draw')
            send('ready')
        })
        if (!stop) return
        seat.stop = stop
        binding = seat
        mark('admitted')
    }

    life.add(cancel)
    life.on(saved, 'toggle', sync)
    life.add(watchSelection(sync))
    life.add(watchWorld(sync))
    sync()
}

function seatPreview(saved) {
    const card = saved.querySelector('summary')
    const doc = saved.ownerDocument
    const strip = doc.getElementById('disciple_panels')
    const seat = Array.from(strip?.querySelectorAll('[data-entry-keep]') ?? [])
        .find(el => el.dataset.entryKeep === saved.dataset.keepId)
    let glide = null
    if (seat && card) {
        const box = strip.getBoundingClientRect()
        const pad = Number.parseFloat(doc.defaultView.getComputedStyle(strip).paddingLeft) || 0
        const viewport = doc.documentElement
        const bounds = {
            left: Math.max(0, box.left + pad), top: Math.max(0, box.top),
            right: Math.min(viewport.clientWidth, box.right - pad), bottom: Math.min(viewport.clientHeight, box.bottom),
        }
        glide = keepGlide(card.getBoundingClientRect(), seat.getBoundingClientRect(), bounds)
    }
    if (glide) saved.style.setProperty('--keep-arrival-glide', glide)
    else saved.style.removeProperty('--keep-arrival-glide')
    saved.toggleAttribute('data-glide', Boolean(glide))
}
