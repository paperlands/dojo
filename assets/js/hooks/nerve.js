import { createCell } from '../kernel/cell.js'
import { createNerve } from '../nerve.js'
import { safePush } from '../adapter.js'

const cell = createCell()

export const nerve = () => cell.get()

export const watchNerve = (fn) => cell.watch(fn)

export const nerveSeat = { get: nerve, watch: watchNerve }

const NerveHook = {
    mounted() {
        const pushEvent = (event, payload) => safePush(this, event, payload)

        const body = this.nerve = createNerve(this.el, pushEvent)
        cell.register(body, (release) => { this.release = release })
        if (cell.get() !== body) return

        this.handleEvent("nerveIncoming", ({ kind, ...rest }) => {
            if (cell.get() === body) body.push({ ...rest, kind: kind || "chat" })
        })
    },

    destroyed() {
        const { release, nerve: body } = this
        this.release = null
        this.nerve = null
        release?.()
        body?.destroy()
    }
}

export default NerveHook
