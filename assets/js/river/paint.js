import { name } from "../keep/entry.js"
import { column, KIND, ripple, wear } from "./atoms.js"
import { DRAFT, isOpen } from "./mode.js"

export function paint(rail, columns, { kept, faceOf, fork = null, head = null, peerHead = null }) {
    const held = new Map()
    const marks = annotate(columns, { fork, head, peerHead })

    const strays = []
    for (const el of rail.children) {
        if (el.dataset?.key) held.set(el.dataset.key, el)
        else strays.push(el)
    }
    for (const el of strays) el.remove()

    const seats = new Map()
    const arrived = []

    for (const col of columns) {
        let el = held.get(col.key)
        const fresh = !el
        if (fresh) el = column(col.key)
        held.delete(col.key)
        annotateColumn(el, marks.get(col.key))

        const skySeat = fill(el, "sky", col.sky, {
            key: col.key,
            face: col.face ?? null,
            kept,
            faceOf,
        })
        annotateFork(skySeat, marks.get(col.key))
        fill(el, "water", col.water, {
            key: col.key,
            water: true,
            kept,
            faceOf,
            fog: !col.trunk,
        })
        mark(el, col.meet)

        if (skySeat && col.sky) {
            const id = name(col.sky)
            seats.set(id, skySeat)
            if (fresh) arrived.push(id)
        }

        rail.appendChild(el)
    }

    for (const el of held.values()) el.remove()
    return { seats, arrived }
}

function kindOf(place, bytes, key) {
    if (bytes) return "seat"

    if (place === "sky" && isOpen(key)) return key
    return "slot"
}

function fill(col, place, bytes, {
    key,
    water = false,
    face = null,
    kept,
    faceOf,
    fog = false,
}) {
    const wanted = kindOf(place, bytes, key)
    let el = col.querySelector(`[data-place="${place}"]`)

    if (!el || el.dataset.kind !== wanted) {
        const made = KIND[wanted]({ water })
        made.dataset.place = place
        made.dataset.kind = wanted
        if (el) el.replaceWith(made)
        else insert(col, place, made)
        el = made
    }

    if (!bytes) {
        delete el.dataset.id
        if (wanted === DRAFT) wear(el, { kept: false, face })

        return null
    }

    const id = name(bytes)
    el.dataset.id = id
    wear(el, { kept: kept(id), face: faceOf(id) })
    if (water) el.classList.toggle("foggy", fog)
    return el
}

function insert(col, place, el) {
    if (place === "sky") col.prepend(el)
    else {
        const rip = col.querySelector(".river-ripple")
        if (rip) col.insertBefore(el, rip)
        else col.appendChild(el)
    }
}

export function annotate(columns, { fork = null, head = null, peerHead = null } = {}) {
    const marks = new Map()

    const at = (key) => {
        let mark = marks.get(key)
        if (!mark) marks.set(key, mark = {})
        return mark
    }

    for (const col of columns) {
        const sky = col.sky ? name(col.sky) : null
        const water = col.water ? name(col.water) : null

        if (fork && sky === fork.id) {
            Object.assign(at(col.key), { fork: "true", forkLabel: fork.label ?? "" })
        }
        if (head && sky === head.id) {
            Object.assign(at(col.key), { head: "core", label: head.label ?? "" })
        }
        if (peerHead && water === peerHead.id) {
            Object.assign(at(col.key), { peerHead: "peer", peerLabel: peerHead.label ?? "" })
        }
    }

    return marks
}

const NO_MARKS = Object.freeze({})

function annotateColumn(el, marks = NO_MARKS) {
    delete el.dataset.head
    delete el.dataset.label
    delete el.dataset.peerHead
    delete el.dataset.peerLabel

    if (marks.head) {
        el.dataset.head = marks.head
        el.dataset.label = marks.label
    }
    if (marks.peerHead) {
        el.dataset.peerHead = marks.peerHead
        el.dataset.peerLabel = marks.peerLabel
    }
}

function annotateFork(seatEl, marks = NO_MARKS) {
    if (!seatEl) return

    if (marks.fork) {
        seatEl.dataset.fork = marks.fork
        seatEl.dataset.forkLabel = marks.forkLabel
        return
    }

    delete seatEl.dataset.fork
    delete seatEl.dataset.forkLabel
}

function mark(col, isMeet) {
    const standing = col.querySelector(".river-ripple")
    if (isMeet && !standing) col.appendChild(ripple())
    if (!isMeet && standing) standing.remove()
}
