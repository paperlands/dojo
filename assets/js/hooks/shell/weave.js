import { fetchFragment, fragmentIndex } from "../../weave/fragments.js"
import { transpile } from "../../weave/parse.js"
import { resolve, parseAddress } from "../../weave/resolve.js"
import { parseProgram } from "../../turtling/parse.js"
import { diagnostics } from "../../weave/queries.js"
import { signals as S } from "../../nerve/store.js"
import { revealAmbient, registerNavigator } from "../../nerve/reveal.js"
import { getStage } from "../../turtling/stage-cell.js"
import { nerve as seatedNerve } from "../nerve.js"
import { createArena } from "../../kernel/arena.js"
import { link } from "../../link.js"
import { stamp } from "../../utils/stamp.js"
import { outerShellPayload, dispatchPhx } from "./outer-shell-payload.js"
import { selection, requestSelection } from "./selection-intent.js"

export const weave = {
    events: [],
    mount: mountWeave,
}

const TRAIL_MAX = 12

const DOORWAY = "the-chase"

function mountWeave(hook, boot = {}) {

    const arena = hook.arena.child()
    const trailEl = hook.el
    const stage = () => boot.turtle ?? getStage()
    const nerve = () => boot.nerve ?? seatedNerve()

    const walker = () => boot.walker ?? "?"

    let hereAddr = null

    let routeEpoch = 0
    const beginRoute = () => {
        routeEpoch++
        const controller = selection()
        return { epoch: routeEpoch, controller, owner: controller?.current?.() ?? null }
    }
    const routeAlive = (route) => {
        if (route.epoch !== routeEpoch) return false
        if (route.controller == null) return selection() == null
        if (selection() !== route.controller) return false
        return route.owner == null
            ? route.controller.current() == null
            : route.controller.owns(route.owner)
    }
    const stillOwns = (route, controller, owner) => {
        if (!arena.alive) return false
        if (controller == null) return selection() == null && route.epoch === routeEpoch
        return selection() === controller && controller.owns(owner)
    }

    const trail = []

    function ambientNames() {
        const children = stage()?.scheduler?.root?.children
        if (!children) return []
        const names = []
        for (const [key, child] of children) {
            if (typeof key === "string" && parseAddress(key).owner === "~") continue
            if (child.name) names.push(child.name)
        }
        return names
    }

    function emitWalk(from, to, ref = null, walkKind = null) {

        const sig = S.walk(walker(), from, to, ref)
        nerve()?.push(sig)
        trail.unshift({ ...sig, walkKind })
        if (trail.length > TRAIL_MAX) trail.length = TRAIL_MAX
        renderTrail()
    }

    function renderTrail() {
        trailEl.replaceChildren()

        if (trail.length === 0) {
            const li = document.createElement("span")
            li.className = "weave-trail-step"
            li.style.setProperty("--trail-heat", "0.5")
            li.textContent = "getting started"
            li.title = "the first walk"
            li.addEventListener("click", () => openPage(DOORWAY))
            trailEl.appendChild(li)
            return
        }

        for (let i = 0; i < trail.length; i++) {
            const step = trail[i]
            const li = document.createElement("span")
            li.className = "weave-trail-step"
            if (step.walkKind === "unborn") li.classList.add("weave-unborn")
            const heat = Math.max(0.25, 1 - i / TRAIL_MAX)
            li.style.setProperty("--trail-heat", String(heat))
            if (i === 0) li.classList.add("weave-trail-kindled")
            const label = step.target ?? step.msg ?? "?"
            li.textContent = typeof label === "string"
                ? label.replace(/^~\//, "")
                : String(label)
            li.title = step.target ?? ""
            li.addEventListener("click", () => {
                const dest = step.target
                if (typeof dest !== "string" || !dest) return
                if (step.walkKind === "ambient") {
                    revealAmbient(dest)
                    return
                }
                if (step.walkKind === "unborn") return
                const { owner, name } = parseAddress(dest)
                if (owner === "~") {
                    openPage(name)
                    return
                }
                if (step.ref?.id) {
                    const route = beginRoute()
                    fragmentIndex().then((idx) => {
                        if (!arena.alive || !routeAlive(route)) return
                        const hit = idx?.[step.ref.id]
                        if (hit) openPage(hit.name, { id: step.ref.id, title: hit.title }, route)
                    })
                }
            })
            trailEl.appendChild(li)
        }
    }

    async function followPortal(word) {
        if (!arena.alive) return
        const route = beginRoute()
        const index = await fragmentIndex()
        if (!arena.alive || !routeAlive(route)) return

        const r = resolve(word, { ambients: ambientNames(), index })
        const to = r.kind === "fragment" ? `~/${r.name}`
            : r.kind === "ambient" ? r.name
            : word
        const ref = r.kind === "fragment" ? { id: r.id } : null

        emitWalk(hereAddr, to, ref, r.kind)

        if (r.kind === "ambient") revealAmbient(r.name)
        else if (r.kind === "fragment") await openPage(r.name, { id: r.id, title: r.title }, route)
    }

    async function openPage(name, meta = {}, route = null) {
        if (!name) return
        const myRoute = route ?? beginRoute()
        if (!arena.alive || !routeAlive(myRoute)) return

        const addr = `~/${name}`
        const intentCell = selection()
        const selector = { addr, view: "watch", draft_live: true, follow_peer: false }
        const owner = intentCell?.open(selector) ?? null
        if (intentCell && !owner) return
        if (intentCell) dispatchPhx("outerIntent", selector)

        const text = await fetchFragment(name)
        if (!stillOwns(myRoute, intentCell, owner)) return

        if (text == null) {

            if (trail[0]?.target !== name) emitWalk(hereAddr, name, null, "unborn")
            return
        }

        const { id, title, source } = transpile(text)
        const ast = parseProgram(source)
        const prev = hereAddr
        hereAddr = addr

        if (trail[0]?.target !== addr) {
            emitWalk(prev, addr, id ? { id } : null, "fragment")
        }

        const pageName = meta.title ?? title ?? name
        const diags = diagnostics(ast, [], addr)

        const ts = stamp().t
        const payload = outerShellPayload({
            addr,
            origin_name: pageName,
            source,
            commands: ast,
            diagnostics: diags,
            state: "success",
            view: "watch",
            draft_live: true,
            time: ts,

        })

        if (intentCell && !intentCell.install(owner, payload)) return
        const token = intentCell ? intentCell.supersede(addr) : null
        dispatchPhx("seeOuterShell", payload)
        if (!stillOwns(myRoute, intentCell, owner)) return

        requestSelection(
            intentCell,
            token,
            () => hook.pushEvent("seeWeave", { addr, name: pageName, source, ts }),
            (descriptor) => dispatchPhx("outerIntent", descriptor),
        )
    }

    arena.add(registerNavigator((word) => followPortal(word)))

    renderTrail()
    arena.add(() => trailEl.replaceChildren())

    const seed = link.read("weave")
    if (seed) openPage(seed)

    return { events: {}, arena, openPage }
}
