import { clearSuspension, wakeRoot } from './coroutine.js'
import { metaRootFrame } from './frame_tree.js'
import { woundInk } from './ledger.js'
import { matchPattern } from './match.js'

export const addrOf = frame => frame.address ?? frame.id

function closedRoot(frame) {
    let root = null
    for (let node = frame; node; node = node.parent) if (node.closed) root = node
    return root
}

function hears(frame, name) {
    if (frame.listensFor == null) return true
    for (const pattern of frame.listensFor) if (matchPattern(pattern, name) !== null) return true
    return false
}

export function pushMailbox(frame, msg) {
    if (!msg.response && !hears(frame, msg.name)) return
    if (frame.mailbox.length >= frame.maxMailbox) {
        if (!frame.error) woundInk(frame, `this one is hearing more than it can hold — ${frame.maxMailbox} letters are already waiting`)
        return
    }
    frame.mailbox.push(msg)
    const waiting = frame.suspension
    if (waiting?.kind === 'mail' && (msg.response || matchPattern(waiting.pattern, msg.name) !== null)) {
        const root = metaRootFrame(frame)
        clearSuspension(frame)
        frame.resumeAt = Math.max(frame.resumeAt, root._turn?.at ?? 0)
        wakeRoot(root)
    }
    return true
}

export function deliverShout(shout, target) {
    const addr = addrOf(target)
    if (shout.from && (addr === addrOf(shout.from) || closedRoot(shout.from) !== closedRoot(target))) return
    const delivered = shout._delivered ??= new Set()
    if (delivered.has(addr)) return
    if (pushMailbox(target, { name: shout.name, payload: shout.payload })) delivered.add(addr)
}

export class Audience {
    #letters = []
    #sent = 0
    #waiting = []

    suspend() {
        const slot = { audience: this }
        this.#waiting.push(slot)
        return slot
    }

    static resume(slot) {
        if (!slot) return new Audience()
        const { audience } = slot
        const waiting = audience.#waiting
        if (waiting.at(-1) !== slot) {
            const held = new Audience()
            held.#letters = audience.#letters.slice()
            held.#sent = audience.#sent
            held.#waiting = waiting.splice(waiting.lastIndexOf(slot)+1)
            for (const child of held.#waiting) child.audience = held
        }
        waiting.pop()
        return audience
    }

    say(frame, { name, payload }, observe) {
        pushMailbox(frame, { name, payload })
        this.#letters.push({ from: frame, name, payload })
        if (observe && !closedRoot(frame)) observe(frame.name, name, payload)
    }

    offer(frame) {
        for (const letter of this.#letters) deliverShout(letter, frame)
    }

    publish(registry) {
        if (this.#sent === this.#letters.length) return false
        while (this.#sent < this.#letters.length) {
            const letter = this.#letters[this.#sent++]
            for (const target of registry.values()) deliverShout(letter, target)
        }
        return true
    }
}
