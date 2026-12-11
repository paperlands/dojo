import { sumCounts } from "./frame_tree.js"
import { ailmentsFor, verdict } from "../weave/queries.js"

export function completionOf(scheduler, seatKey) {
    if (!scheduler) return { done: false, commandCount: 0, wound: null }
    const seat = scheduler.root?.children?.get(seatKey) ?? null
    const wound = verdict(ailmentsFor(scheduler.errors, seatKey), seatKey).wound
    return {
        done: scheduler.done === true,
        commandCount: seat ? sumCounts(seat) : 0,
        wound,
    }
}

export function halt(reason) {
    const message = reason === "disposed" ? "world disposed" : reason
    const err = new Error(message)
    err.reason = reason
    return err
}

export function refuse(wound) {

    const err = new Error(wound ? wound.message : "program failed")
    err.reason = "fatal"
    if (wound) err.wound = wound
    return err
}

export function createRunWatch(read) {
    let current = null
    return {
        begin(run) { current = run },
        clear() { current = null },
        look() {
            const run = current
            if (!run || run.settled) return
            const snap = read()
            if (!snap.done) return
            run.settled = true
            current = null
            if (snap.wound) run.reject(refuse(snap.wound))
            else run.resolve({ commandCount: snap.commandCount })
        },
    }
}
