import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { createArena } from "../../../assets/js/kernel/arena.js"
import {
    deckButtonState,
    mountRoomEscape,
    pickRoomEscapeTarget,
    returnFocusToCore,
    setOuterOpen,
    shouldReturnFocusToCore,
    syncDeckToggle,
} from "../../../assets/js/hooks/shell/room-chrome.js"

function makeClassList(initial = []) {
    const set = new Set(initial)
    return {
        add: (c) => set.add(c),
        remove: (c) => set.delete(c),
        contains: (c) => set.has(c),
        toggle: (c, force) => {
            const next = force === undefined ? !set.has(c) : Boolean(force)
            if (next) set.add(c)
            else set.delete(c)
            return next
        },
    }
}

function makeEl({ id = "", tagName = "DIV", classes = [], dataset = {}, hidden = false, style = {}, isContentEditable = false } = {}) {
    const attrs = new Map()
    const children = new Set()
    const el = {
        id,
        tagName,
        classList: makeClassList(classes),
        dataset: { ...dataset },
        hidden,
        style: { ...style },
        isContentEditable,
        title: "",
        parent: null,
        setAttribute(k, v) { attrs.set(k, String(v)) },
        getAttribute(k) { return attrs.get(k) ?? null },
        appendChild(child) { child.parent = el; children.add(child); return child },
        contains(other) {
            let cur = other
            while (cur) {
                if (cur === el) return true
                cur = cur.parent
            }
            return false
        },
        closest(sel) {
            let cur = el
            while (cur) {
                if (sel === ".outershell" && cur.classList.contains("outershell")) return cur
                if (sel.includes("input") && (cur.tagName === "INPUT" || cur.tagName === "TEXTAREA" || cur.tagName === "SELECT")) return cur
                cur = cur.parent
            }
            return null
        },
    }
    return el
}

function makeRoomEnv() {
    const listeners = []
    const win = {
        addEventListener(type, fn) { listeners.push({ type, fn }) },
        removeEventListener(type, fn) {
            const idx = listeners.findIndex(l => l.type === type && l.fn === fn)
            if (idx >= 0) listeners.splice(idx, 1)
        },
        getComputedStyle(el) {
            return { display: el.style?.display ?? "", visibility: el.style?.visibility ?? "" }
        },
        async dispatchKey(ev) {
            for (const l of [...listeners]) {
                if (l.type === "keydown") {
                    l.fn(ev)
                    await new Promise((r) => queueMicrotask(r))
                }
            }
        },
        listenerCount: () => listeners.length,
    }
    const body = makeEl({ tagName: "BODY" })
    const runenv = makeEl({ id: "runenv" })
    const coreCm = makeEl({ tagName: "DIV", isContentEditable: true })
    runenv.appendChild(coreCm)

    const outerShell = makeEl({ classes: ["outershell"] })
    const outerEnv = makeEl({ id: "outerenv", dataset: { outerState: "ok" } })
    const outerCm = makeEl({ tagName: "DIV", isContentEditable: true })
    outerEnv.appendChild(outerCm)
    outerShell.appendChild(outerEnv)

    const outerOpen = makeEl({ id: "outer-open" })
    const deckState = makeEl({ id: "deck-state", classes: ["deck-open"] })
    const toggleDeck = makeEl({ id: "toggle-deck", tagName: "BUTTON" })
    const riverState = makeEl({ id: "river-state" })
    const riverEl = makeEl({ id: "keep-river", dataset: { centered: "present" } })
    const riverMsg = makeEl({ tagName: "INPUT" })
    riverEl.appendChild(riverMsg)
    const externalInput = makeEl({ id: "change-name", tagName: "INPUT" })

    const byId = new Map([
        ["runenv", runenv],
        ["outerenv", outerEnv],
        ["outer-open", outerOpen],
        ["deck-state", deckState],
        ["toggle-deck", toggleDeck],
        ["river-state", riverState],
        ["keep-river", riverEl],
        ["change-name", externalInput],
    ])

    const doc = {
        body,
        defaultView: win,
        activeElement: body,
        getElementById: (id) => byId.get(id) ?? null,
    }

    return {
        win, doc, body, runenv, coreCm, outerShell, outerEnv, outerCm,
        outerOpen, deckState, toggleDeck, riverState, riverEl, riverMsg, externalInput,
    }
}

function makeEscapeEvent(overrides = {}) {
    const ev = {
        key: "Escape",
        isComposing: false,
        repeat: false,
        defaultPrevented: false,
        target: null,
        preventDefault() { ev.defaultPrevented = true },
        ...overrides,
    }
    return ev
}

const flushTask = () => new Promise((r) => setTimeout(r, 0))

describe("deckButtonState & syncDeckToggle — single projection of deckRequested && !outerOpen", () => {
    it("projects visible deck, label, and aria-expanded without a second boolean store", () => {
        assert.deepEqual(deckButtonState({ deckRequested: true, outerOpen: false }), {
            visible: true, label: "close command deck", expanded: "true",
        })
        assert.deepEqual(deckButtonState({ deckRequested: true, outerOpen: true }), {
            visible: false, label: "open command deck", expanded: "false",
        })
        assert.deepEqual(deckButtonState({ deckRequested: false, outerOpen: false }), {
            visible: false, label: "open command deck", expanded: "false",
        })

        const env = makeRoomEnv()
        syncDeckToggle(env.doc)
        assert.equal(env.toggleDeck.title, "close command deck")
        assert.equal(env.toggleDeck.getAttribute("aria-expanded"), "true")

        setOuterOpen(env.doc, true)
        assert.equal(env.outerOpen.classList.contains("is-open"), true)
        assert.equal(env.toggleDeck.title, "open command deck")
        assert.equal(env.toggleDeck.getAttribute("aria-label"), "open command deck")
        assert.equal(env.toggleDeck.getAttribute("aria-expanded"), "false")

        setOuterOpen(env.doc, false)
        assert.equal(env.toggleDeck.title, "close command deck")
        assert.equal(env.toggleDeck.getAttribute("aria-expanded"), "true")
    })
})

describe("shouldReturnFocusToCore & returnFocusToCore", () => {
    it("returns focus only when activeElement is null, body, or inside departed containers", () => {
        const env = makeRoomEnv()
        assert.equal(shouldReturnFocusToCore({ active: null, body: env.body, departedContainers: [env.outerShell] }), true)
        assert.equal(shouldReturnFocusToCore({ active: env.body, body: env.body, departedContainers: [env.outerShell] }), true)
        assert.equal(shouldReturnFocusToCore({ active: env.outerCm, body: env.body, departedContainers: [env.outerShell] }), true)
        assert.equal(shouldReturnFocusToCore({ active: env.externalInput, body: env.body, departedContainers: [env.outerShell] }), false)

        let focused = 0
        env.doc.activeElement = env.externalInput
        assert.equal(returnFocusToCore(env.doc, [env.outerShell], () => { focused++ }), false)
        assert.equal(focused, 0)

        env.doc.activeElement = env.outerCm
        assert.equal(returnFocusToCore(env.doc, [env.outerShell], () => { focused++ }), true)
        assert.equal(focused, 1)
    })
})

describe("mountRoomEscape — mount-order independence, single intention, guards, and O1/O2/O3", () => {
    it("clearing wins Escape regardless of mount order (room mounted BEFORE clearing OR AFTER)", async () => {
        for (const roomFirst of [true, false]) {
            const env = makeRoomEnv()
            env.outerOpen.classList.add("is-open")
            env.riverState.classList.add("is-open")
            const roomArena = createArena()
            const innerArena = createArena()
            let clearingCalls = 0
            let outerCloses = 0

            const mountInner = () => innerArena.on(env.win, "keydown", (e) => {
                if (e.key !== "Escape" || e.isComposing || e.repeat || e.defaultPrevented) return
                clearingCalls++
                e.preventDefault()
            })
            const mountRoom = () => mountRoomEscape(env.doc, roomArena, {
                win: env.win,
                getOuterSubject: () => "//lowe/hatch",
                isOuterDrafting: () => false,
                closeOuter: () => { outerCloses++ },
            })

            if (roomFirst) { mountRoom(); mountInner() } else { mountInner(); mountRoom() }

            await env.win.dispatchKey(makeEscapeEvent({ target: env.coreCm }))
            await flushTask()

            assert.equal(clearingCalls, 1, `clearing handled Escape (roomFirst=${roomFirst})`)
            assert.equal(env.riverState.classList.contains("is-open"), true, `river stays open (roomFirst=${roomFirst})`)
            assert.equal(outerCloses, 0, `outer stays open (roomFirst=${roomFirst})`)

            roomArena.destroy()
            innerArena.destroy()
        }
    })

    it("ignores key repeat and IME composition", async () => {
        const env = makeRoomEnv()
        env.outerOpen.classList.add("is-open")
        const arena = createArena()
        let outerCloses = 0
        mountRoomEscape(env.doc, arena, {
            win: env.win,
            getOuterSubject: () => "//lowe/hatch",
            isOuterDrafting: () => false,
            closeOuter: () => { outerCloses++ },
        })

        await env.win.dispatchKey(makeEscapeEvent({ target: env.coreCm, repeat: true }))
        await env.win.dispatchKey(makeEscapeEvent({ target: env.coreCm, isComposing: true }))
        await flushTask()
        assert.equal(outerCloses, 0)

        await env.win.dispatchKey(makeEscapeEvent({ target: env.coreCm }))
        await flushTask()
        assert.equal(outerCloses, 1)
        arena.destroy()
    })

    it("retires ONE visible intention per Escape: River first (returning focus), then Peer Peek", async () => {
        const env = makeRoomEnv()
        env.riverState.classList.add("is-open")
        env.outerOpen.classList.add("is-open")
        env.doc.activeElement = env.riverEl
        const arena = createArena()
        let focusReturns = 0
        let outerCloses = 0

        mountRoomEscape(env.doc, arena, {
            win: env.win,
            getOuterSubject: () => "//lowe/hatch",
            isOuterDrafting: () => false,
            focusCore: () => { focusReturns++; env.doc.activeElement = env.coreCm },
            closeOuter: () => { outerCloses++; env.outerOpen.classList.remove("is-open") },
        })

        await env.win.dispatchKey(makeEscapeEvent({ target: env.riverEl }))
        await flushTask()
        assert.equal(env.riverState.classList.contains("is-open"), false, "1st Escape closes River")
        assert.equal(focusReturns, 1, "River close returns focus to core")
        assert.equal(outerCloses, 0, "1st Escape leaves Peek open")

        await env.win.dispatchKey(makeEscapeEvent({ target: env.coreCm }))
        await flushTask()
        assert.equal(outerCloses, 1, "2nd Escape closes Peek")
        arena.destroy()
    })

    it("stops when an external editable, River draft, or Outer draft owns Escape", async () => {
        const env = makeRoomEnv()
        env.riverState.classList.add("is-open")
        env.outerOpen.classList.add("is-open")
        const arena = createArena()
        let outerCloses = 0

        mountRoomEscape(env.doc, arena, {
            win: env.win,
            getOuterSubject: () => "//lowe/hatch",
            isOuterDrafting: () => env.outerEnv.dataset.outerState === "draft",
            closeOuter: () => { outerCloses++ },
        })

        await env.win.dispatchKey(makeEscapeEvent({ target: env.externalInput }))
        await env.win.dispatchKey(makeEscapeEvent({ target: env.riverMsg }))
        await flushTask()
        assert.equal(env.riverState.classList.contains("is-open"), true, "external/river input stops Escape")
        assert.equal(outerCloses, 0)

        env.riverEl.dataset.seat = "draft"
        await env.win.dispatchKey(makeEscapeEvent({ target: env.coreCm }))
        await flushTask()
        assert.equal(env.riverState.classList.contains("is-open"), true, "River draft stops Escape and does not fall through to Peek")
        assert.equal(outerCloses, 0)

        env.riverState.classList.remove("is-open")
        env.outerEnv.dataset.outerState = "draft"
        await env.win.dispatchKey(makeEscapeEvent({ target: env.outerCm }))
        await flushTask()
        assert.equal(outerCloses, 0, "Outer draft stops Escape")
        arena.destroy()
    })

    it("never closes a replacement peer or reopened River opened before the next task", async () => {
        const env = makeRoomEnv()
        env.outerOpen.classList.add("is-open")
        let currentSubject = "//lowe/hatch"
        const arena = createArena()
        let outerCloses = 0

        mountRoomEscape(env.doc, arena, {
            win: env.win,
            getOuterSubject: () => currentSubject,
            isOuterDrafting: () => false,
            closeOuter: () => { outerCloses++ },
        })

        await env.win.dispatchKey(makeEscapeEvent({ target: env.coreCm }))
        currentSubject = "//ada/hatch"
        await flushTask()
        assert.equal(outerCloses, 0, "replacement peer survives deferred close")

        env.riverState.classList.add("is-open")
        env.riverState.dataset.openEpoch = "1"
        await env.win.dispatchKey(makeEscapeEvent({ target: env.coreCm }))
        env.riverState.dataset.openEpoch = "2"
        await flushTask()
        assert.equal(env.riverState.classList.contains("is-open"), true, "reopened River survives deferred close")
        arena.destroy()
    })

    it("never closes a hidden sheet in lieu of a visible one", async () => {
        const env = makeRoomEnv()
        env.riverState.classList.add("is-open")
        env.riverEl.style.display = "none"
        env.outerOpen.classList.add("is-open")
        const arena = createArena()
        let outerCloses = 0

        mountRoomEscape(env.doc, arena, {
            win: env.win,
            getOuterSubject: () => "//lowe/hatch",
            isOuterDrafting: () => false,
            closeOuter: () => { outerCloses++ },
        })

        await env.win.dispatchKey(makeEscapeEvent({ target: env.coreCm }))
        await flushTask()
        assert.equal(env.riverState.classList.contains("is-open"), true, "hidden River is skipped")
        assert.equal(outerCloses, 1, "visible Peek closes instead")
        arena.destroy()
    })

    it("cleans up on arena destroy (canceling pending timer) and survives independent remount", async () => {
        const env = makeRoomEnv()
        env.outerOpen.classList.add("is-open")
        let outerCloses = 0

        const a1 = createArena()
        mountRoomEscape(env.doc, a1, {
            win: env.win,
            getOuterSubject: () => "//lowe/hatch",
            isOuterDrafting: () => false,
            closeOuter: () => { outerCloses++ },
        })
        assert.equal(env.win.listenerCount(), 1)
        await env.win.dispatchKey(makeEscapeEvent({ target: env.coreCm }))
        a1.destroy()
        assert.equal(env.win.listenerCount(), 0)
        await flushTask()
        assert.equal(outerCloses, 0, "destroying arena cancels pending next-task close")

        const a2 = createArena()
        mountRoomEscape(env.doc, a2, {
            win: env.win,
            getOuterSubject: () => "//lowe/hatch",
            isOuterDrafting: () => false,
            closeOuter: () => { outerCloses++ },
        })
        await env.win.dispatchKey(makeEscapeEvent({ target: env.coreCm }))
        await flushTask()
        assert.equal(outerCloses, 1)
        a2.destroy()
    })

    it("pure pickRoomEscapeTarget rejects hidden outer sheet cleanly", () => {
        assert.equal(
            pickRoomEscapeTarget({ outerOpen: true, outerVisible: false, outerSubject: "//lowe/hatch" }),
            null
        )
    })
})
