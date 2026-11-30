import { createArena } from "../../kernel/arena.js"
import { attach } from "../../kernel/attach.js"
import { link, liveForkRef, pullHistory, pullKeep } from "../../link.js"
import { name, read } from "../../keep/entry.js"
import { originRoot } from "../../keep/mint-verdict.js"
import { REACH } from "../../keep/page.js"
import { adoptWork, ofWork } from "../../keep/work.js"
import { askKeep, doorSeat, getDoor, peerOf, watchTouched } from "../../keep/cell.js"
import { selection } from "./selection-intent.js"
import { sessionName } from "./session-name.js"
import { nerve } from "../nerve.js"
import { signals as S } from "../../nerve/store.js"
import { seatOf as termSeatOf } from "./term-cell.js"
import { moodOf, paintSky } from "../../river/light.js"
import { pulse, whenDone } from "../../kernel/motion.js"
import { copyText } from "../../utils/clipboard.js"
import { temporal } from "../../utils/temporal.js"
import { wear } from "../../river/atoms.js"
import { readDraft, writeDraft } from "../../river/memory.js"
import { paint } from "../../river/paint.js"
import { mountWheel } from "../../river/wheel.js"
import { HEAD, fold, landed, restKey } from "../../river/fold.js"
import { compare } from "../../river/compare.js"
import { BEAT, paintChrome, titleOf } from "../../river/chrome.js"
import { DRAFT, modeOf, PRESENT } from "../../river/mode.js"
import { clear as clearKeeps, faceOf, ingest, prune } from "../../river/keeps.js"

export const river = {
    events: ["seeOuterShell", "outerSelect", "outerClose", "peerKeep"],

    // Only seeOuterShell: outer.js must stay sole first-ingester of outerClose.
    arrive: (name, payload) => {
        if (name === "seeOuterShell") selection()?.arrive(name, payload)
    },
    mount: mountRiver,
}

const NO_PAGE = Object.freeze({ versions: [], held: [] })

export function pageRootOf({ origin, work, fallback }) {
    return originRoot(origin, work) ?? fallback
}

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now())

function emptyView() {
    return {
        sharedIds: new Set(),
        siblingHead: null,
        keptLocal: new Set(),
        newestId: null,
    }
}

function mountRiver(hook) {
    const arena = hook.arena.child()
    const root = hook.el
    const rail = root.querySelector("[data-rail]")
    const sun = root.querySelector("[data-sun]")
    const word = root.querySelector("[data-word]")
    const message = root.querySelector("[data-message]")
    const drop = root.querySelector("[data-drop]")
    const copy = root.querySelector("[data-copy]")
    if (!rail || !word || !message) {
        console.error("river: the sky is missing its rail or its word")
        arena.destroy()
        return { events: {}, arena }
    }

    const term = termSeatOf("coreshell")

    const flag = document.getElementById("river-state")
    if (flag) {
        if (link.read("action") === "share") flag.classList.add("is-open")
        const mirror = () => {
            if (flag.classList.contains("is-open")) link.carry("action", "share")
            else if (link.read("action") === "share") link.carry("action", null)
        }
        const mo = new MutationObserver(mirror)
        mo.observe(flag, { attributes: true, attributeFilter: ["class"] })
        arena.add(() => mo.disconnect())
    }

    let work = null

    let peer = null

    let focus = "core"

    let lanes = { core: new Set(), peer: new Set() }

    let lineHead = null
    let at = { key: PRESENT, id: null }

    let draft = null

    const keeps = new Map()
    let view = emptyView()

    let seal = null
    const foldPass = arena.pass()
    const copyPass = arena.pass()

    const sealGuard = temporal.quiet(() => {
        if (seal) nerve()?.push(S.system("keep not confirmed yet — still waiting"))
    }, BEAT.KEEP_GUARD_MS)
    const flareOut = temporal.quiet(cool, BEAT.IGNITE_MS)

    let landHoldT = null

    const baseTitle = (id) => {
        const row = id ? keeps.get(id) : null
        return row ? (titleOf(row.bytes) || "an untitled moment") : "a shared moment"
    }
    const paintFocus = () => {
        root.dataset.compare = peer ? "true" : "false"
        root.dataset.focus = focus
    }
    const setFocus = (next) => {
        if (next === focus) return
        focus = next
        paintFocus()
    }

    function reconcilePeer(next) {
        const sameSubject = peer?.addr === next.addr
        const hadWork = Boolean(peer?.work)
        peer = next
        if (!sameSubject) {
            lineHead = null
            lanes = { core: new Set(), peer: new Set() }
            at = { key: PRESENT, id: null }
            focus = peer.work ? "peer" : "core"
            paintFocus()
            void refold({ rest: PRESENT })
            return
        }
        if (!peer.work) setFocus("core")
        else if (!hadWork) setFocus("peer")
        void refold()
    }

    function onSeeOuterShell(payload) {
        if (selection()?.accepted(payload) === false) return
        if (!payload?.addr) return
        reconcilePeer({
            addr: payload.addr,
            name: typeof payload.origin_name === "string" ? payload.origin_name : null,
            work: typeof payload.work_id === "string" ? payload.work_id : null,
            base: typeof payload.base_id === "string" ? payload.base_id : null,
        })
    }

    function onPeerKeep(payload) {
        if (!peer || !payload || payload.addr !== peer.addr) return
        reconcilePeer({
            ...peer,
            name: typeof payload.name === "string" && payload.name ? payload.name : peer.name,
            work: typeof payload.work === "string" ? payload.work : peer.work,
        })
    }

    function leavePeer() {
        if (!peer) return
        peer = null
        focus = "core"
        lanes = { core: new Set(), peer: new Set() }
        paintFocus()
        void refold({ rest: PRESENT })
    }

    function onOuterSelect(payload) {
        if (!payload || typeof payload.addr !== "string" || !payload.addr) return
        leavePeer()
    }

    function onOuterClose(payload) {
        if (payload?.local !== true && selection()?.pending() != null) return
        leavePeer()
    }

    const wheel = mountWheel(rail, { onCenter, onSettle, onTap })
    arena.on(rail, "pointerover", (event) => {
        if (!peer) return
        const place = event.target?.closest?.("[data-place]")?.dataset.place
        if (place === "sky") setFocus("core")
        else if (place === "water") setFocus("peer")
    })
    arena.add(wheel.release)
    arena.add(flareOut.cancel)
    arena.add(sealGuard.cancel)
    arena.add(() => clearTimeout(landHoldT))
    arena.add(() => clearKeeps(keeps))

    function setDraft(next) {
        draft = next
        if (work) writeDraft(work, next)
    }

    async function refold({ ignite = false, rest = null } = {}) {
        const alive = foldPass.take()

        if (reseat()) rest = PRESENT
        const page = await readPage(alive)
        const ghostPage = peer ? await readGhostPage(alive) : null
        if (!alive()) return

        ingest(keeps, peer ? [...page.versions, ...(ghostPage?.versions ?? [])] : page.versions)
        const folded = peer ? compareFold(page, ghostPage, peer) : reindex(page)
        retain(folded)

        if (!ignite && seal && landed(seal.head, folded.newestId)) {
            const wait = Math.max(0, BEAT.HOLD_MIN_MS - (now() - seal.at))
            if (wait > 0) {
                clearTimeout(landHoldT)
                landHoldT = setTimeout(landWhenReady, wait)
            } else {
                landWhenReady()
                return
            }
        }

        show(folded, ignite)
        void openFace()

        const key = restKey(rest, folded)
        if (key) wheel.restAt(key)
        else wheel.update()

        if (ignite && seal) endSeal()
        say()
    }

    function reseat() {
        const workNow = term.get()?.currentWorkId() ?? null
        if (workNow === work) return false
        work = workNow
        lineHead = null
        clearKeeps(keeps)
        view = emptyView()
        draft = readDraft(work)
        return true
    }

    async function readGhostPage(alive) {
        const ghost = peer
        if (!ghost?.work) return NO_PAGE
        const pulled = await pullHistory(ghost.work, { n: REACH })
        if (!alive()) return NO_PAGE
        const versions = []
        const seen = new Set()
        for (const row of pulled?.keeps ?? []) {
            if (typeof row?.message !== "string") continue
            const id = name(row.message)
            if (seen.has(id)) continue
            seen.add(id)
            versions.push(row.message)
        }
        if (ghost.base && !seen.has(ghost.base)) {
            const cut = await pullKeep(ghost.base)
            if (!alive()) return NO_PAGE
            if (cut && typeof cut.message === "string" && name(cut.message) === ghost.base) {
                versions.push(cut.message)
            }
        }
        return { versions, held: [] }
    }

    async function readPage(alive) {
        const door = getDoor()
        const shell = term.get()
        if (!door || !work) return NO_PAGE
        try {

            let origin = null
            try { origin = await door.get(work) } catch { origin = null }
            if (!alive()) return NO_PAGE

            let rootName = pageRootOf({ origin, work, fallback: null })
            if (!rootName) {
                rootName = await door.root()
                if (!alive()) return NO_PAGE
            }

            const [listed, held] = await Promise.all([
                door.list(rootName, REACH),
                door.local(rootName, REACH),
            ])
            if (!alive()) return NO_PAGE
            let versions = ofWork(listed, work)

            if (versions.length === 0) {
                const recovered = adoptWork(listed, shell?.currentBufferId?.(), work)
                if (recovered && recovered !== work) {
                    work = recovered
                    shell?.adoptWork?.(recovered)
                    versions = ofWork(listed, recovered)
                }
            }
            return { versions, held }
        } catch {
            return NO_PAGE
        }
    }

    function apply(folded) {
        view = {
            sharedIds: folded.sharedIds,
            siblingHead: folded.siblingHead,
            keptLocal: folded.keptLocal,
            newestId: folded.newestId,
        }
        lanes = folded.lanes ?? { core: new Set(), peer: new Set() }
        return folded
    }

    function retain({ columns }) {
        const want = new Set()
        for (const col of columns) {
            if (col.sky) want.add(name(col.sky))
            if (col.water) want.add(name(col.water))
        }
        if (draft?.from) want.add(draft.from)
        if (at?.id) want.add(at.id)
        prune(keeps, want)
    }

    function reindex({ versions, held }) {
        return apply(fold(versions, held, {
            head: lineHead,
            draft,
            faceOf: (id) => faceOf(keeps, id),
            keptLocal: view.keptLocal,
        }))
    }

    function compareFold(core, ghost, context) {
        const coreVersions = core?.versions ?? []
        let coreHeadBase = null
        try {
            coreHeadBase = coreVersions[0] ? read(coreVersions[0]).prev ?? null : null
        } catch {
            coreHeadBase = null
        }

        return apply(compare(core, ghost, {
            coreHeadBase,
            currentBase: term.get()?.currentBaseId?.() ?? null,
            contextBase: context?.base,
        }))
    }


    function show(folded, ignite) {
        root.classList.toggle("has-mirror", folded.hasMirror)
        const { seats, arrived } = paint(rail, folded.columns, {
            kept: folded.kept,
            faceOf: (id) => faceOf(keeps, id),
            fork: folded.fork ? { id: folded.fork, label: baseTitle(folded.fork) } : null,
            head: folded.heads?.core ? { id: folded.heads.core, label: "you" } : null,
            peerHead: folded.heads?.peer
                ? { id: folded.heads.peer, label: peer?.name ? `@${peer.name}` : "peer" }
                : null,
        })
        paintSky(root, moodOf({
            keptLocal: folded.keptLocal.size,
            landing: ignite,
            settling: folded.settling,
        }))
        if (!ignite) return
        for (const id of arrived) lightLand(seats.get(id))
        flare()
    }

    function lightLand(seatEl) {
        if (!seatEl) return

        pulse(seatEl, "is-landing", { names: ["river-land", "river-land-face", "river-land-radiate"], within: "*" })
        whenDone(seatEl, { ms: BEAT.LAND_MS }, () => seatEl.classList.remove("is-landing"))
    }

    function flare() {
        if (!sun) return
        sun.classList.remove("blush")
        pulse(sun, "flare", { names: ["river-flare"] })
        flareOut()
    }

    function cool() {
        sun?.classList.remove("flare")
        void refold()
    }

    function blush() {
        if (!sun) return
        pulse(sun, "blush", { names: ["river-blush"] })
        whenDone(sun, { animation: "river-blush", ms: BEAT.BLUSH_MS }, () => {
            sun.classList.remove("blush")
        })
    }

    function miss(title) {
        endSeal()
        if (typeof title === "string" && title) {
            message.value = title
            if (at.key === DRAFT && draft) setDraft({ ...draft, title })
        }
        blush()
        say()
    }

    async function roomFace(id) {
        try {
            const res = await fetch(`/keeps/${id}/image`, { headers: { accept: "image/png" } })
            return res.ok ? await res.blob() : null
        } catch {
            return null
        }
    }

    async function openFace() {
        const door = getDoor()
        const id = at.id
        if (!door || !id) return
        const row = keeps.get(id)
        if (!row || row.face) return

        const alive = foldPass.current()
        let blob
        try {
            blob = await door.image(id)
        } catch {
            return
        }

        if (blob == null) blob = await roomFace(id)
        if (!alive()) return
        if (keeps.get(id) !== row || row.face) {
            return
        }

        if (blob == null) return

        const url = URL.createObjectURL(blob)
        if (!alive() || keeps.get(id) !== row) {
            URL.revokeObjectURL(url)
            return
        }
        row.face = url
        const seat = seatFor(id)
        if (seat) wear(seat, { kept: view.keptLocal.has(id), face: url })
        if (draft?.from === id) {
            draft = { ...draft, face: url }
            const dSeat = rail.querySelector(`[data-key="${DRAFT}"] [data-place="sky"]`)
            if (dSeat) wear(dSeat, { kept: false, face: url })
        }
    }

    function say() {
        paintChrome({
            root,
            word,
            message,
            at,
            sharedIds: view.sharedIds,
            sealing: seal?.title ?? null,
            draft,
            keeps,
            empty: view.newestId == null,
        })
    }

    function beginSeal(title) {
        seal = { title, at: now(), head: view.newestId }
        sealGuard()
        message.value = ""
        message.blur()
        word.textContent = title
        say()
    }

    function endSeal() {
        sealGuard.cancel()
        clearTimeout(landHoldT)
        landHoldT = null
        seal = null
        say()
    }

    function landWhenReady() {
        clearTimeout(landHoldT)
        landHoldT = null
        if (!seal) return
        if (at.key === DRAFT) setDraft(null)
        lineHead = null
        void refold({ ignite: true, rest: HEAD })
    }

    function onCenter(where) {
        at = where ?? { key: PRESENT, id: null }
        root.dataset.centered = at.id ?? at.key
        say()
        void openFace()
    }

    function onSettle(where) {
        onCenter(where)
        projectStanding()
    }

    function hold(text, project, base_id = null) {
        const shell = term.get()
        if (!shell) return
        if (shell.getValue() === text && !!shell.projecting?.() === project && (!project || shell.currentBaseId?.() === base_id)) return
        shell.setValue(text, { project, base_id })
    }

    function projectStanding() {
        if (at.key === PRESENT) {

            const text = term.get()?.headContent?.()
            if (typeof text === "string") hold(text, false)
        } else if (at.key === DRAFT) {
            if (draft) hold(draft.text, true, draft.from)
        } else if (at.id) {
            void stand(at.id)
        }
    }

    async function stand(id) {
        const door = getDoor()
        const row = keeps.get(id)
        if (!row) return

        if (peer && lanes.core.has(id) && !lanes.peer.has(id)) setFocus("core")
        else if (peer && lanes.peer.has(id) && !lanes.core.has(id)) setFocus("peer")

        if (row.source == null) {
            const my = (focus === "peer" && peer) ? peer.work : work
            const sourceId = read(row.bytes).source_id
            let text = null
            if (door) {
                try {
                    text = await door.source(sourceId)
                } catch {
                    text = null
                }
            }
            if (text == null && peer) {
                const cut = await pullKeep(id)
                if (cut && typeof cut.message === "string" && name(cut.message) === id) {
                    row.bytes = cut.message
                    text = typeof cut.source === "string" ? cut.source : null
                }
            }
            if (!arena.alive || ((focus === "peer" && peer) ? peer.work : work) !== my || typeof text !== "string") return
            if (name(text) !== sourceId) return
            row.source = text
        }
        if (at.id !== id) return
        hold(row.source, true, id)
    }

    function seatFor(id) {
        const esc = typeof CSS?.escape === "function" ? CSS.escape(id) : id
        return rail.querySelector(`[data-place="sky"][data-id="${esc}"]`)
    }

    function drift() {
        const shell = term.get()
        if (!shell) return

        if (at.key === PRESENT) return

        if (at.key === DRAFT) {
            if (!draft) return
            const text = shell.getValue()
            if (text !== draft.text) setDraft({ ...draft, text })
            return
        }

        const held = at.id != null ? keeps.get(at.id)?.source : null
        if (held == null || shell.getValue() === held) return

        const from = at.id
        setDraft({
            from,
            text: shell.getValue(),
            title: typeof draft?.title === "string" && draft?.from === from ? draft.title : "",
            face: faceOf(keeps, from),
        })
        void refold({ rest: DRAFT })
    }

    function discardDraft() {
        if (!draft) return
        message.value = ""
        message.blur()
        setDraft(null)
        say()
        void refold({ rest: PRESENT })
    }

    function ready() {
        if (focus === "peer" && peer) return false
        return modeOf({
            at,
            sharedIds: view.sharedIds,
            sealing: seal?.title ?? null,
            caption: message.value,
        }).ready
    }

    function commitKeep() {
        if (!ready()) return false
        const title = message.value.trim()
        if (at.key === DRAFT && draft) setDraft({ ...draft, title: "" })
        beginSeal(title)
        const mine = seal
        const prev = at.key === DRAFT && draft?.from ? draft.from : null

        const asked = term.get()?.currentBufferId?.() ?? null
        const restoreCaption = () => {
            if (typeof title !== "string" || !title) return
            if (message.value) return
            message.value = title
            if (at.key === DRAFT && draft) setDraft({ ...draft, title })
            say()
        }
        void askKeep(title, {
            prev,
            name: sessionName(),
            peer: peerOf(term.get()),
        }).then((answer) => {
            if (!arena.alive) return
            const current = term.get()?.currentBufferId?.() ?? null
            if (answer?.prepared) {

                if (seal !== mine && seal != null) return
                if (current !== answer.prepared.bufferId) return
                if (seal === mine) endSeal()
                restoreCaption()
                return
            }
            if (seal !== mine) return
            if (current !== asked) {
                endSeal()
                return
            }
            if (answer?.cancelled) {
                endSeal()
                restoreCaption()
                return
            }
            if (!answer) miss(title)
            else sealGuard.cancel()
        })
        return true
    }

    function onTap(where) {
        if (where?.key !== at.key) return false
        return commitKeep()
    }

    arena.on(message, "input", () => {
        if (at.key === DRAFT && draft) setDraft({ ...draft, title: message.value })
        say()
    })

    arena.on(message, "keydown", (e) => {
        if (e.key === "Escape") {
            if (at.key === DRAFT && draft) {
                e.preventDefault()
                discardDraft()
                return
            }
            message.value = ""
            message.blur()
            say()
            return
        }
        if (e.key !== "Enter") return
        e.preventDefault()
        commitKeep()
    })

    if (drop) {
        arena.on(drop, "click", (e) => {
            e.preventDefault()
            e.stopPropagation()
            if (at.key === DRAFT) discardDraft()
        })
    }

    if (copy) {
        const uncopy = temporal.quiet(() => {
            copy.classList.remove("is-copied")
            copy.title = "copy link"
        }, BEAT.COPIED_MS)
        arena.add(uncopy.cancel)
        arena.on(copy, "click", async (e) => {
            e.preventDefault()
            e.stopPropagation()
            const stillFold = foldPass.current()
            const stillCopy = copyPass.take()
            const id = at.id
            const newestId = view.newestId
            const current = () => stillFold() && stillCopy() &&
                at.id === id && view.newestId === newestId

            const url = (async () => {
                const ref = await liveForkRef({ id, work: null })
                if (!current() || !ref) throw new Error("copy: stale or not live")
                return link.address({ addr: `/keeps/${id}` })
            })()
            const took = await copyText(url)
            if (!current() || !took) return
            copy.classList.add("is-copied")
            copy.title = "copied"
            uncopy()
        })
    }

    arena.on(rail, "click", (e) => {
        if (!view.siblingHead || !e.target.closest?.(".river-water")) return
        lineHead = view.siblingHead
        void refold()
    })

    arena.add(watchTouched(() => { void refold() }))

    attach(doorSeat, () => { void refold() }, arena.add)
    if (!arena.alive) return { arena }
    attach(term, (shell) => {
        void refold({ rest: PRESENT })
        return shell.bridge.sub(() => {
            if ((shell.currentWorkId() ?? null) !== work) void refold({ rest: PRESENT })
            else drift()
        })
    }, arena.add)
    if (!arena.alive) return { arena }

    if (typeof IntersectionObserver !== "undefined") {
        const io = arena.observe(
            new IntersectionObserver((entries) => {
                if (entries.some((e) => e.isIntersecting)) void refold()
            }),
        )
        io.observe(root)
    }

    return {
        reconnected: () => {
            if (peer) void refold()
        },
        events: {
            seeOuterShell: onSeeOuterShell,
            outerSelect: onOuterSelect,
            outerClose: onOuterClose,
            peerKeep: onPeerKeep,
        },
        arena,
    }
}
