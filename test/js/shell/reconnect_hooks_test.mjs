// Reconnect & offline-resilience contracts for ConnectionDot, DiscipleWindow,
// Box, and river.js reconnected().

import { describe, test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

import { ConnectionDot } from "../../../assets/js/hooks/shell/connection-dot.js"
import DiscipleWindow from "../../../assets/js/hooks/disciplewindow.js"
import Box, { bindName } from "../../../assets/js/hooks/box.js"

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms))

describe("ConnectionDot — Phoenix Socket subscription & channel readiness", () => {
    function setup({ online = true, socketConnected = true, mainConnected = true } = {}) {
        const winListeners = new Map()
        const openCbs = new Map()
        const closeCbs = new Map()
        let nextRef = 1
        let isConn = socketConnected
        let navOnline = online
        let mainHasConnected = mainConnected

        const socket = {
            onOpen(cb) {
                const ref = `o-${nextRef++}`
                openCbs.set(ref, cb)
                return ref
            },
            onClose(cb) {
                const ref = `c-${nextRef++}`
                closeCbs.set(ref, cb)
                return ref
            },
            off(refs) {
                for (const ref of refs) {
                    openCbs.delete(ref)
                    closeCbs.delete(ref)
                }
            },
            isConnected: () => isConn,
        }

        const prevWindow = globalThis.window
        const prevDocument = globalThis.document
        const prevNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator")

        globalThis.window = {
            liveSocket: { socket, isConnected: () => socket.isConnected() },
            addEventListener: (name, fn) => {
                if (!winListeners.has(name)) winListeners.set(name, new Set())
                winListeners.get(name).add(fn)
            },
            removeEventListener: (name, fn) => {
                winListeners.get(name)?.delete(fn)
            },
        }
        const docEl = { dataset: {} }
        globalThis.document = { documentElement: docEl }
        Object.defineProperty(globalThis, "navigator", {
            configurable: true,
            get: () => ({ onLine: navOnline }),
        })

        const el = {
            dataset: {},
            attrs: {},
            setAttribute(k, v) { this.attrs[k] = v },
            closest: (sel) => (sel === "[data-phx-main]"
                ? { classList: { contains: (c) => c === "phx-connected" && mainHasConnected } }
                : null),
        }
        const hook = Object.assign(Object.create(ConnectionDot), { el })

        const restore = () => {
            hook.destroyed()
            globalThis.window = prevWindow
            globalThis.document = prevDocument
            if (prevNavigator) Object.defineProperty(globalThis, "navigator", prevNavigator)
            else delete globalThis.navigator
        }

        return {
            hook,
            el,
            docEl,
            socket,
            openCbs,
            closeCbs,
            setSocketConnected: (v) => { isConn = v },
            setOnline: (v) => { navOnline = v },
            setMainConnected: (v) => { mainHasConnected = v },
            emitOpen: () => { for (const cb of [...openCbs.values()]) cb() },
            emitClose: () => { for (const cb of [...closeCbs.values()]) cb() },
            emitWindow: (name) => { for (const fn of [...(winListeners.get(name) ?? [])]) fn() },
            restore,
        }
    }

    test("subscribes via socket.onOpen/onClose without overwriting methods and unsubscribes on destroy", async () => {
        const env = setup({ socketConnected: true })
        const origOpen = env.socket.onOpen
        const origClose = env.socket.onClose
        try {
            env.hook.mounted()
            assert.equal(env.socket.onOpen, origOpen, "socket.onOpen method must not be overwritten")
            assert.equal(env.socket.onClose, origClose, "socket.onClose method must not be overwritten")
            assert.equal(env.openCbs.size, 1)
            assert.equal(env.closeCbs.size, 1)
            assert.equal(env.el.dataset.conn, "online")

            env.setSocketConnected(false)
            env.emitClose()
            await tick(5)
            assert.equal(env.el.dataset.conn, "connecting")
            assert.equal(env.docEl.dataset.conn, "connecting")

            env.setSocketConnected(true)
            env.emitOpen()
            assert.equal(env.el.dataset.conn, "online")

            env.hook.destroyed()
            assert.equal(env.openCbs.size, 0, "onOpen ref cleaned up via socket.off")
            assert.equal(env.closeCbs.size, 0, "onClose ref cleaned up via socket.off")
        } finally {
            env.restore()
        }
    })

    test("disconnected() shows connecting even while transport stays open; slow initial join clears via phx:page-loading-stop", () => {
        const env = setup({ socketConnected: true, mainConnected: false })
        try {
            env.hook.mounted()
            assert.equal(env.el.dataset.conn, "online")

            // LiveView channel crashes/rejoins while WebSocket transport is still open
            env.hook.disconnected()
            assert.equal(env.el.dataset.conn, "connecting")

            // Socket onOpen alone must not claim online before LiveView finishes joining
            env.emitOpen()
            assert.equal(env.el.dataset.conn, "connecting")

            // Slow initial join finishes: hideLoader sets phx-connected + phx:page-loading-stop
            env.setMainConnected(true)
            env.emitWindow("phx:page-loading-stop")
            assert.equal(env.el.dataset.conn, "online")

            // Reconnect cycle: disconnected -> reconnected
            env.hook.disconnected()
            assert.equal(env.el.dataset.conn, "connecting")
            env.hook.reconnected()
            assert.equal(env.el.dataset.conn, "online")
        } finally {
            env.restore()
        }
    })
})

describe("DiscipleWindow — reconnected() re-hydrates visible strip", () => {
    test("reconnected() pushes seeDisciples when visibleDisciples is non-empty and stays silent when empty", async () => {
        const pushed = []
        let sent = 0
        const hook = Object.assign(Object.create(DiscipleWindow), {
            visibleDisciples: new Set(),
            sendVisible() {
                sent += 1
                pushed.push(["seeDisciples", { visible_disciples: [...this.visibleDisciples].sort() }])
            },
        })

        hook.reconnected()
        assert.equal(sent, 0, "no push when nothing is visible")

        hook.visibleDisciples.add("class:shell:PaperLand:fox")
        hook.visibleDisciples.add("class:shell:PaperLand:wren")
        hook.reconnected()
        assert.equal(sent, 1)
        assert.deepEqual(pushed, [
            ["seeDisciples", { visible_disciples: ["class:shell:PaperLand:fox", "class:shell:PaperLand:wren"] }],
        ])
    })
})

describe("Box — offline #change-name persistence and resilient localStorage", () => {
    test("persists #change-name blur to localStorage, tolerates bad JSON, and cleans up on destroy", () => {
        const store = new Map()
        const prevStorage = globalThis.localStorage
        globalThis.localStorage = {
            getItem: (k) => (store.has(k) ? store.get(k) : null),
            setItem: (k, v) => store.set(k, String(v)),
        }

        const listeners = []
        const el = {
            querySelector: () => null,
            addEventListener: (type, fn, capture) => listeners.push({ type, fn, capture }),
            removeEventListener: (type, fn, capture) => {
                const idx = listeners.findIndex((l) => l.type === type && l.fn === fn && l.capture === capture)
                if (idx >= 0) listeners.splice(idx, 1)
            },
        }
        const hook = Object.assign(Object.create(Box), {
            el,
            handleEvent: () => {},
        })

        try {
            store.set("session", "{corrupt")
            hook.mounted()
            bindName(el, hook.arena)
            assert.equal(listeners.length, 1)

            // Unrelated blur does nothing
            listeners[0].fn({ target: { id: "other-input", value: "ignored" } })
            assert.equal(store.get("session"), "{corrupt")

            // #change-name blur survives corrupt JSON and persists new name locally
            listeners[0].fn({ target: { id: "change-name", value: "ada" } })
            assert.deepEqual(JSON.parse(store.get("session")), { name: "ada" })

            // Subsequent mutateSession merges rather than clobbering
            hook.mutateSession({ settings: { locale: "ms" } })
            assert.deepEqual(JSON.parse(store.get("session")), { name: "ada", settings: { locale: "ms" } })

            hook.destroyed()
            assert.equal(listeners.length, 0)
        } finally {
            globalThis.localStorage = prevStorage
        }
    })
})

describe("river.js — reconnected() refolds open peer compare lane", () => {
    test("surface exposes reconnected() gated on active peer", () => {
        const source = readFileSync(new URL("../../../assets/js/hooks/shell/river.js", import.meta.url), "utf8")
        assert.match(source, /reconnected:\s*\(\)\s*=>\s*\{\s*if\s*\(peer\)\s*void\s+refold\(\)\s*\}/)
    })
})
