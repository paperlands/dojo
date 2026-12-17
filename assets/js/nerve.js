import { createSignalStore } from './nerve/store.js'
import { createHUD } from './nerve/hud.js'

export function createNerve(container, pushEvent, targets) {
    const store = createSignalStore({ maxSignals: 200 })

    let healthOf = null
    const residual = createHUD(container, store, pushEvent, {
        targets,
        health: () => healthOf?.() ?? null,

        select: (s) => !store.claimed(s),
    })

    function project(panelEl, opts = {}) {
        let address = null
        const place = opts.place ?? null

        const mine = (s) => (address != null && s.source === address)
            || (place != null && s.place === place)
        const hud = createHUD(panelEl, store, opts.pushEvent || pushEvent, {
            targets: opts.targets,
            health: opts.health,
            select: mine,
        })
        const unclaim = store.claimBy(mine)
        return {
            refresh: hud.refresh,

            retarget(name) { address = name ?? null },
            destroy() {
                unclaim()
                hud.destroy()
            },
        }
    }

    return {
        push: store.push,
        run: store.run,
        project,
        hud: residual,
        destroy: residual.destroy,

        health(fn) {
            healthOf = fn
            residual.refresh()
            return () => { if (healthOf === fn) healthOf = null; residual.refresh() }
        },
        refresh: residual.refresh,
    }
}
