import { startObservatory } from '../../../assets/js/turtling/profile/observatory.js'
export function record(scheduler, act, capacity = 512) {
    const observatory = startObservatory({ scheduler }, { capacity })
    try {
        const result = act(() => observatory.read().total)
        return { ...result, capture: observatory.read() }
    } finally { observatory.stop() }
}
