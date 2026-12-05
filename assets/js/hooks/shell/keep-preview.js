import { makeHook } from '../../kernel/hook.js'
import { world, watchWorld } from '../../weave/world.js'
import { selection, watchSelection } from './selection-intent.js'

export const KeepEntry = makeHook({
    mounted(arena) {
        const saved = this.el.querySelector('details[open]')
        if (saved) mountKeepPreview(saved, arena.child())
    },
})

function mountKeepPreview(saved, life) {
    const addr = saved.dataset.addr
    let binding = null
    let received = false
    let admitted = false

    const cancel = () => {
        const prior = binding
        binding = null
        prior?.cancel()
    }
    const retire = () => {
        life.destroy()
        saved.remove()
    }
    const sync = () => {
        if (!saved.open) return retire()
        const intent = selection()
        const owner = intent?.current()
        if (owner && owner.addr !== addr) return retire()
        const playback = world()
        if (binding && binding.owner === owner && binding.playback === playback) return
        cancel()
        const sourceAt = intent?.sourceAt()
        if (!owner || sourceAt == null) return
        if (!received) {
            received = true
            performance.mark('keep:source-received', { startTime: sourceAt })
        }
        const stop = playback?.watchOuterDraw?.(addr, () => {
            if (!life.alive || !saved.open || !intent.owns(owner) || world() !== playback) return
            performance.mark('keep:first-live-draw')
            retire()
        })
        if (!stop) return
        binding = { owner, playback, cancel: stop }
        if (!admitted) {
            admitted = true
            performance.mark('keep:admitted')
        }
    }

    life.add(cancel)
    life.on(saved, 'toggle', sync)
    life.add(watchSelection(sync))
    life.add(watchWorld(sync))
    sync()
}
