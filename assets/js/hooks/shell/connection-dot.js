import { makeHook } from "../../kernel/hook.js"

const LABEL = { online: "connected", connecting: "reaching the shell", offline: "offline" }

const TICK_MS = 5000

function socket() {
    try {
        return (window.liveSocket && window.liveSocket.socket) || null
    } catch (_) {
        return null
    }
}

function socketUp() {
    try {
        return !!(window.liveSocket && window.liveSocket.isConnected && window.liveSocket.isConnected())
    } catch (_) {
        return false
    }
}

export const ConnectionDot = makeHook({
    mounted(arena) {
        this.channelDown = false
        this.paint = () => {
            if (!arena.alive) return
            const state =
                typeof navigator !== "undefined" && navigator.onLine === false
                    ? "offline"
                    : !this.channelDown && socketUp()
                      ? "online"
                      : "connecting"
            if (this.el.dataset.conn === state) return
            this.el.dataset.conn = state
            this.el.setAttribute("aria-label", LABEL[state])

            document.documentElement.dataset.conn = state
        }

        this.onPageStop = () => {
            const main = this.el.closest?.("[data-phx-main]")
            if (!main || main.classList.contains("phx-connected")) {
                this.channelDown = false
            }
            this.paint()
        }

        this.paint()

        arena.on(window, "online", this.paint)
        arena.on(window, "offline", this.paint)
        arena.on(window, "phx:page-loading-stop", this.onPageStop)
        arena.interval(this.paint, TICK_MS)

        const live = socket()
        if (live && typeof live.onOpen === "function" && typeof live.onClose === "function") {
            const open = live.onOpen(() => this.paint())
            const close = live.onClose(() => setTimeout(this.paint, 0))
            arena.add(() => live.off?.([open, close]))
        }
    },

    disconnected() {
        this.channelDown = true
        this.paint?.()
    },

    reconnected() {
        this.channelDown = false
        this.paint?.()
    },
})
