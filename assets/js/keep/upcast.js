import { V } from "./entry.js"

export const STEPS = []

export function upcast(value) {
    let e = value

    if (e.v > V) return { ...e, ahead: true }
    while (e.v < V) e = STEPS[e.v](e)
    return e
}
