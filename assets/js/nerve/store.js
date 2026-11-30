import { createObservable } from "../kernel/observable.js"
import { stamp } from "../utils/stamp.js"

export const CHANNELS = {
    system: { fadeMs: 15000, zone: 'status', css: 'nerve-system' },

    helios: { fadeMs: 12000, zone: 'status', css: 'nerve-helios' },
    output: { fadeMs: 4000,  zone: 'status', css: 'nerve-output' },
    chat:   { priority: 3, fadeMs: 12000, zone: 'chat',   css: 'nerve-chat' },
    eval:   { priority: 2, fadeMs: 8000,  zone: 'chat',   css: 'nerve-eval' },
    shout:  { priority: 1, fadeMs: 6000,  zone: 'chat',   css: 'nerve-shout' },

    walk:   { priority: 2, fadeMs: 20000, zone: 'trail',  css: 'nerve-walk' },
}

export const signals = {
    output:  (msg, payload)          => ({ msg, payload: String(payload), source: 'system', kind: 'output' }),
    system:  (msg, payload)          => ({ msg, payload: payload ?? null, source: 'system', kind: 'system' }),

    helios:  (view, place = null) => ({
        msg: view?.glyph ?? '',
        payload: (view?.commands ?? 0) > 0 ? String(view.commands) : null,
        source: 'system',
        kind: 'helios',
        living: view?.phase === 'building',
        held: view?.held === true,
        place,
    }),
    shout:   (source, msg, payload, tabId) => ({ msg, payload, source, kind: 'shout', tabId }),
    chat:    (source, msg, target)   => ({ msg, payload: null, source, kind: 'chat', target: target ?? null }),
    eval:    (source, msg, payload)  => ({ msg, payload: payload ?? null, source, kind: 'eval' }),

    walk:    (source, from, to, ref) => ({
        msg: to,
        payload: from ?? null,
        source: source ?? '?',
        kind: 'walk',
        target: to,
        ref: ref ?? null,
    }),
}

const DEFAULTS = Object.freeze({
    msg: '', payload: null, target: null, source: '?', kind: 'shout',
    ref: null, tally: 0, tabId: null, living: false, place: null,
})

export function createSignalStore(opts = {}) {
    const MAX = opts.maxSignals || 200
    const log = []
    const subscribers = createObservable()
    const sources = new Set()
    const targets = new Set()
    const muted = new Set()

    const claimants = new Set()
    let counter = 0
    let epoch = 0

    function run() { ++epoch }

    function claimBy(pred) {
        if (typeof pred !== "function") return () => {}
        claimants.add(pred)
        return () => { claimants.delete(pred) }
    }
    function claimed(signal) {
        for (const pred of claimants) if (pred(signal)) return true
        return false
    }

    function push(raw) {
        const signal = {
            ...DEFAULTS,
            ...raw,
            id: ++counter,
            epoch,

            ts: raw.ts ?? stamp().t,
            living: raw.living === true,
        }
        log.unshift(signal)
        if (log.length > MAX) log.length = MAX

        if (signal.source && signal.source !== '?') sources.add(signal.source)
        if (signal.target) targets.add(signal.target)

        subscribers.notify(signal)
    }

    function subscribe(fn) {
        return subscribers.watch(fn)
    }

    function mute(kind) { muted.add(kind) }
    function unmute(kind) { muted.delete(kind) }
    function clear() { log.length = 0 }

    return {
        push, subscribe, run, signals: log, sources, targets, muted, mute, unmute, clear,
        claimBy, claimed,
        get epoch() { return epoch },
    }
}
