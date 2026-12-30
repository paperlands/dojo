import { createObservable } from "../kernel/observable.js"
import { watchWorld } from "./world.js"

export function readWounds({ ask }) {
    const breath = createObservable()
    const unwatch = watchWorld(() => breath.notify())

    return {

        read: () => ask() ?? [],
        watch: (fn) => breath.watch(fn),
        changed: () => breath.notify(),
        release: () => unwatch(),
    }
}
