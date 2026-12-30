import { CHANNELS } from './store.js'
import { revealAmbient } from './reveal.js'
import { createStatusSeat } from './seat.js'
import { buildSlot } from './slot.js'
import { whenDone } from '../kernel/motion.js'
import { get } from '../hooks/shell/term-cell.js'
import { dispatchPhx } from '../hooks/shell/outer-shell-payload.js'

const MAX_CHAT_SLOTS = 5
const SHOUT_THROTTLE_MS = 500

function resolveTargets(targets) {
    return {
        editorView: targets?.editorView || (() => get("coreshell")?.shell),
        revealAmbient: targets?.revealAmbient || revealAmbient,
    }
}

function navigate(signal, _pushEvent, t) {
    const { ref, kind } = signal

    if (ref) {
        if ('key' in ref)  return dispatchPhx("outerSelect", {
            addr: ref.key,
            view: "watch",
            draft_live: true,
            follow_peer: true,
            name: signal.source ?? null,
        })
        if ('line' in ref) return scrollToLine(ref.line, t.editorView())
        if ('code' in ref) return dispatchPhx("forkBuffer", {
            source: ref.code, name: signal.source,
            addr: ref.key || null, time: Date.now()
        })
    }

    if (kind === 'shout' && signal.source && signal.source !== 'system') {
        t.revealAmbient(signal.source)
    }
}

function scrollToLine(n, view) {
    if (!view) return
    const line = view.state.doc.line(Math.min(n, view.state.doc.lines))
    view.dispatch({ selection: { anchor: line.from }, scrollIntoView: true })
    view.focus()
}

function chatMutator(zone) {
    const slots = []
    const shoutTimestamps = new Map()

    function removeSlot(idx) {
        const s = slots[idx]
        if (!s) return
        slots.splice(idx, 1)
        s.stop()
        s.el.remove()
    }

    function evict() {
        if (slots.length < MAX_CHAT_SLOTS) return
        let victim = 0
        for (let i = 1; i < slots.length; i++) {
            const vPri = CHANNELS[slots[victim].signal.kind]?.priority || 0
            const iPri = CHANNELS[slots[i].signal.kind]?.priority || 0
            if (iPri < vPri) victim = i
            else if (iPri === vPri && slots[i].signal.ts < slots[victim].signal.ts) victim = i
        }
        removeSlot(victim)
    }

    function add(signal, ch, nav, onExpand) {
        if (signal.kind === 'shout') {
            const now = performance.now()
            const lastTs = shoutTimestamps.get(signal.source) || 0
            if (now - lastTs < SHOUT_THROTTLE_MS) return
            shoutTimestamps.set(signal.source, now)
        }

        evict()

        const el = buildSlot(signal, ch, { showSource: true, fade: true, onSourceClick: nav })

        el.addEventListener('click', (e) => {
            if (e.target.closest('.nerve-source')) return
            onExpand()
        })

        const drop = () => {
            const idx = slots.findIndex(s => s.el === el)
            if (idx !== -1) removeSlot(idx)
        }
        const stop = whenDone(el, { animation: 'hud-fade', ms: ch.fadeMs }, drop)

        slots.push({ signal, el, stop })
        zone.prepend(el)
    }

    function clear() {
        while (slots.length) removeSlot(0)
    }

    return { add, clear }
}

function logMutator(container, store, nav, select) {
    let panel = null
    let unsub = null
    let dismissHandler = null

    function logSlot(signal) {
        const ch = CHANNELS[signal.kind]
        return buildSlot(signal, ch, { showSource: true, fade: false, onSourceClick: nav })
    }

    function open() {
        if (panel) return
        panel = document.createElement('div')
        panel.className = 'nerve-log pointer-events-auto'

        const currentEpoch = store.epoch
        const chatSignals = store.signals.filter(
            s => s.epoch === currentEpoch && CHANNELS[s.kind]?.zone === 'chat' && select(s)
        )
        for (let i = chatSignals.length - 1; i >= 0; i--) {
            panel.appendChild(logSlot(chatSignals[i]))
        }

        container.appendChild(panel)
        panel.scrollTop = panel.scrollHeight

        unsub = store.subscribe((signal) => {
            if (signal.epoch !== currentEpoch) { close(); return }
            const ch = CHANNELS[signal.kind]
            if (!ch || ch.zone !== 'chat') return
            if (!select(signal)) return
            const atBottom = panel.scrollHeight - panel.scrollTop - panel.clientHeight < 24
            panel.appendChild(logSlot(signal))
            if (atBottom) panel.scrollTop = panel.scrollHeight
        })

        requestAnimationFrame(() => {
            dismissHandler = (e) => {
                if (!panel.contains(e.target)) close()
            }
            document.addEventListener('pointerdown', dismissHandler, true)
        })
    }

    function close() {
        if (!panel) return
        if (unsub) { unsub(); unsub = null }
        if (dismissHandler) {
            document.removeEventListener('pointerdown', dismissHandler, true)
            dismissHandler = null
        }
        panel.remove()
        panel = null
    }

    function toggle() { panel ? close() : open() }

    return { toggle, close }
}

export function createHUD(container, store, pushEvent, opts = {}) {
    const { targets, select = () => true, health } = opts

    const statusZone = document.createElement('div')
    statusZone.className = 'nerve-hud-status'
    const chatZone = document.createElement('div')
    chatZone.className = 'nerve-hud-zone nerve-hud-chat'

    container.appendChild(chatZone)
    container.appendChild(statusZone)

    const t = resolveTargets(targets)
    const nav = (signal) => navigate(signal, pushEvent, t)

    let hidden = false

    const seat = createStatusSeat(statusZone, {
        nav,
        health: () => (hidden || !health ? null : health()),
    })
    const chat = chatMutator(chatZone)
    const log = logMutator(container, store, nav, select)

    const unsub = store.subscribe((signal) => {
        if (hidden) return
        if (store.muted.has(signal.kind)) return
        if (!select(signal)) return

        const ch = CHANNELS[signal.kind]
        if (!ch || !ch.fadeMs) return

        if (ch.zone === 'status') seat.push(signal, ch)
        else if (ch.zone === 'chat') chat.add(signal, ch, nav, log.toggle)
    })

    function show() { hidden = false; container.style.display = ''; seat.refresh() }
    function hide() { hidden = true; container.style.display = 'none'; seat.destroy(); chat.clear(); log.close() }

    function destroy() {
        unsub()
        seat.destroy()
        chat.clear()
        log.close()
        statusZone.remove()
        chatZone.remove()
    }

    return { show, hide, destroy, refresh: seat.refresh }
}
