import { createHeliosWalk } from "./helios.js"
import { signals as S } from "./store.js"

export function mountSun({ read, place, nerve }) {
    const walk = createHeliosWalk({ read })
    let timer = null
    let released = false

    const tick = () => {
        const now = performance.now()
        const view = walk.tick(now)
        if (view) nerve()?.push(S.helios(view, place))

        if (!walk.isAnimating() && timer != null) {
            clearTimeout(timer)
            timer = null
        }
        if (!released && timer == null && walk.isAnimating()) {
            timer = setTimeout(() => { timer = null; tick() }, walk.nextDelayMs(now))
        }
    }

    return {
        tick,
        release() { released = true; if (timer != null) clearTimeout(timer); timer = null },
    }
}
