import { createArena } from "./arena.js"

export function makeHook(lifecycle = {}) {
    return {
        ...lifecycle,
        mounted() {
            const arena = this.arena = createArena()
            try {
                lifecycle.mounted?.call(this, arena)
            } catch (error) {
                arena.destroy()
                throw error
            }
        },

        updated() {
            if (this.arena?.alive === false) return
            lifecycle.updated?.call(this, this.arena)
        },

        disconnected() {
            if (this.arena?.alive === false) return
            lifecycle.disconnected?.call(this, this.arena)
        },

        reconnected() {
            if (this.arena?.alive === false) return
            lifecycle.reconnected?.call(this, this.arena)
        },

        destroyed() {
            this.arena?.destroy()
        },

        on(event, receive) {
            const arena = this.arena
            if (!arena?.alive) return null
            const ref = this.handleEvent(event, receive)
            if (!arena.alive) {
                this.removeHandleEvent?.(ref)
                return null
            }
            arena.add(() => this.removeHandleEvent?.(ref))
            return ref
        },
    }
}
