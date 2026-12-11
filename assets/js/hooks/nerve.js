import { createCell } from '../kernel/cell.js'
import { createNerve } from '../nerve.js'
import { safePush } from '../adapter.js'
import { makeHook } from '../kernel/hook.js'

const cell = createCell()

export const nerve = () => cell.get()

export const watchNerve = (fn) => cell.watch(fn)

export const nerveSeat = { get: nerve, watch: watchNerve }

const NerveHook = makeHook({
    mounted(arena) {
        const pushEvent = (event, payload) => safePush(this, event, payload)

        const body = this.nerve = createNerve(this.el, pushEvent)
        let release = null
        arena.add(() => { release?.(); body.destroy() })
        cell.register(body, (off) => { release = off })
        if (!arena.alive) return
        if (cell.get() !== body) return

        this.on("nerveIncoming", ({ kind, ...rest }) => {
            if (cell.get() === body) body.push({ ...rest, kind: kind || "chat" })
        })
    },
})

export default NerveHook
