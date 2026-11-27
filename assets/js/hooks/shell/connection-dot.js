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

export const ConnectionDot = {
    mounted() {
        this.paint = () => {
            const state =
                typeof navigator !== "undefined" && navigator.onLine === false
                    ? "offline"
                    : socketUp()
                      ? "online"
                      : "connecting"
            if (this.el.dataset.conn === state) return
            this.el.dataset.conn = state
            this.el.setAttribute("aria-label", LABEL[state])

            document.documentElement.dataset.conn = state
        }

        this.paint()

        window.addEventListener("online", this.paint)
        window.addEventListener("offline", this.paint)
        window.addEventListener("phx:page-loading-stop", this.paint)

        this.timer = setInterval(this.paint, TICK_MS)

        const live = socket()
        if (live) {
            this.live = live
            this.prevOpen = live.onOpen
            this.prevClose = live.onClose
            live.onOpen = (event) => {
                if (this.prevOpen) this.prevOpen(event)
                this.paint()
            }
            live.onClose = (event) => {
                if (this.prevClose) this.prevClose(event)

                setTimeout(this.paint, 0)
            }
        }
    },

    destroyed() {
        window.removeEventListener("online", this.paint)
        window.removeEventListener("offline", this.paint)
        window.removeEventListener("phx:page-loading-stop", this.paint)
        clearInterval(this.timer)

        if (this.live) {
            this.live.onOpen = this.prevOpen
            this.live.onClose = this.prevClose
        }
    },
}
