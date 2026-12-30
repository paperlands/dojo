import { createArena } from '../../kernel/arena.js'
import { mountShell } from './lifecycle.js'

export function makeLocalShell(options) {
    const desks = new WeakMap()

    function start(el) {
        if (!el) return
        if (desks.has(el)) return desks.get(el)

        const arena = createArena()
        const view = el.ownerDocument.defaultView
        let room = null
        const shell = {
            el, arena,
            on: (name, receive) => arena.on(view, `phx:${name}`, event => receive(event.detail)),
            pushEvent: (name, payload) => room?.pushEvent(name, payload),
        }
        const desk = {
            arena,
            join(port) {
                if (!arena.alive || room === port) return
                room = port
                shell._reconnected?.(() => room === port)
            },
            leave(port) {
                if (room === port) room = null
            },
            remove() {
                desks.delete(el)
                arena.destroy()
            },
        }
        desks.set(el, desk)
        arena.add(() => { room = null })
        mountShell(shell, options)
        return desk
    }

    return {
        start,
        room: {
            mounted() { start(this.el).join(this) },
            disconnected() { desks.get(this.el)?.leave(this) },
            reconnected() { desks.get(this.el)?.join(this) },
            destroyed() { desks.get(this.el)?.remove() },
        },
    }
}
