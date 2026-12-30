import { name, read } from "./entry.js"

export function namesOf(versions) {
    return versions.map(name)
}

export function ofWork(listed, work_id) {
    if (!work_id) return []
    return listed.filter((bytes) => ofWorkOne(bytes, work_id))
}

function ofWorkOne(bytes, work_id) {
    try {
        if (name(bytes) === work_id) return true
        return read(bytes).target === work_id
    } catch {

        return false
    }
}

export function adoptWork(listed, buffer_id, work_id) {
    if (work_id && listed.some((bytes) => ofWorkOne(bytes, work_id))) return work_id
    if (!buffer_id) return work_id ?? null
    for (const bytes of listed) {
        try {
            const v = read(bytes)
            if (v?.buffer_id !== buffer_id) continue

            if (v.target == null || v.target === undefined) return name(bytes)
            if (typeof v.target === "string" && v.target) return v.target
        } catch {

        }
    }
    return work_id ?? null
}

export function newerKeep(a, b) {
    if (!a) return b
    if (!b) return a
    try {
        const ta = read(a).ts
        const tb = read(b).ts
        if (!tb || typeof tb.t !== "number") return a
        if (!ta || typeof ta.t !== "number") return b
        const order = tb.t - ta.t || (tb.n ?? 0) - (ta.n ?? 0)
        return order > 0 || (order === 0 && name(b) > name(a)) ? b : a
    } catch {
        return a
    }
}

function linesOf(versions, ids = namesOf(versions)) {
    const byId = new Map()
    for (let i = 0; i < versions.length; i++) byId.set(ids[i], versions[i])

    const bodies = versions.map((bytes) => {
        try {
            return read(bytes)
        } catch {
            return {}
        }
    })

    const parent = new Map()
    for (let i = 0; i < ids.length; i++) {
        const named = bodies[i].prev
        const p = typeof named === "string" && named ? named : null
        parent.set(ids[i], p != null && byId.has(p) ? p : null)
    }

    const claimed = new Set()
    for (const p of parent.values()) if (p) claimed.add(p)
    const heads = ids.filter((id) => !claimed.has(id))

    return { ids, parent, byId, heads }
}

function walk(parent, byId, headId) {
    const out = []
    const seen = new Set()
    let at = headId
    while (at != null && byId.has(at) && !seen.has(at)) {
        seen.add(at)
        out.push(at)
        at = parent.get(at) ?? null
    }
    return out
}

function meetOfIds(idsA, idsB) {
    const inB = new Set(idsB)
    for (const id of idsA) if (inB.has(id)) return id
    return null
}

export function mirrorOf(versions, headId, ids = namesOf(versions)) {
    const { parent, byId, heads } = linesOf(versions, ids)
    const head = headId && byId.has(headId) ? headId : (ids[0] ?? null)
    if (head == null) {
        return EMPTY_MIRROR
    }

    const lineIds = walk(parent, byId, head)
    const lineIndex = new Map(lineIds.map((id, i) => [id, i]))

    let best = null
    for (const other of heads) {
        if (other === head) continue
        const sibIds = walk(parent, byId, other)
        const meet = meetOfIds(lineIds, sibIds)

        const depth = meet != null ? lineIndex.get(meet) : Infinity
        if (best == null || depth < best.depth) best = { other, sibIds, meet, depth }
    }

    const line = lineIds.map((id) => byId.get(id))
    if (!best) {
        return { head, line, lineIds, sibling: [], siblingIds: [], siblingHead: null, meet: null }
    }
    return {
        head,
        line,
        lineIds,
        sibling: best.sibIds.map((id) => byId.get(id)),
        siblingIds: best.sibIds,
        siblingHead: best.other,
        meet: best.meet,
    }
}

const EMPTY_MIRROR = Object.freeze({
    head: null,
    line: [],
    lineIds: [],
    sibling: [],
    siblingIds: [],
    siblingHead: null,
    meet: null,
})

export function columnsOf(line, sibling, meet, ids = {}) {
    const L = [...line].reverse()
    const S = [...sibling].reverse()

    const LK = [...(ids.line ?? namesOf(line))].reverse()
    const SK = [...(ids.sibling ?? namesOf(sibling))].reverse()

    const oneLine = () =>
        L.map((bytes, i) => ({
            key: LK[i],
            sky: bytes,
            water: null,
            trunk: false,
            meet: false,
        }))

    if (!S.length || meet == null) return oneLine()

    const li = LK.indexOf(meet)
    const si = SK.indexOf(meet)
    if (li < 0 || si < 0) return oneLine()

    const columns = []

    const depth = Math.min(li, si)
    for (let k = depth; k >= 0; k--) {
        const sky = L[li - k]
        columns.push({
            key: LK[li - k],
            sky,
            water: S[si - k] ?? sky,
            trunk: true,
            meet: k === 0,
        })
    }

    const LT = L.slice(li + 1)
    const ST = S.slice(si + 1)
    for (let k = 0; k < Math.max(LT.length, ST.length); k++) {
        columns.push({
            key: `div:${k}`,
            sky: LT[k] ?? null,
            water: ST[k] ?? null,
            trunk: false,
            meet: false,
        })
    }
    return columns
}
