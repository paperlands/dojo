import { collectErrors, isBrokenOpen, isStrayEnd, phaseCells, phaseAt, cellAtLine, cellIdentities, dependentsOf, outlineFromAst } from "../turtling/parse.js"
import { cellKey, isSeatOf, rebase } from "../turtling/address.js"

const unitMemo = new WeakMap()

export function nodeDiagnostics(node) {
    if (node == null || typeof node !== "object") return []
    let answer = unitMemo.get(node)
    if (!answer) {
        answer = collectErrors([node])
        unitMemo.set(node, answer)
    }
    return answer
}

export function ailmentsFor(errors, seat, key = seat) {
    if (!errors || seat == null) return []
    const out = []
    for (const e of errors) {
        if (!isSeatOf(e.address, seat)) continue
        out.push(key === seat ? e : { ...e, address: rebase(e.address, seat, key) })
    }
    return out
}

export function standingAilments({ frames = [], seats = [], rehearsals = [] } = {}) {
    const out = [...frames, ...seats]
    const seen = new Set()
    for (const w of rehearsals) {
        const at = `${w.message}@${w.span?.line ?? "?"}`
        if (seen.has(at)) continue
        seen.add(at)
        out.push(w)
    }
    return out
}

const parseWounds = (nodes, key) => {
    const wounds = []
    const suppressed = new Set()
    let brokenOpens = 0
    for (const node of nodes) {
        if (node?.meta?.cellFence) { brokenOpens = 0; continue }
        if (isStrayEnd(node) && brokenOpens > 0) {
            brokenOpens--
            if (node.span?.line > 0) suppressed.add(node.span.line)
            continue
        }
        if (isBrokenOpen(node)) brokenOpens++
        for (const d of nodeDiagnostics(node)) wounds.push({ ...d, address: key })
    }
    return { wounds, suppressed }
}

const ailmentWounds = (ailments, key) =>
    (ailments ?? []).map((a) => ({
        message: a.message,
        span: a.span ?? null,
        kind: a.kind ?? "walk",
        source: a.name ?? null,
        address: a.address ?? key,
    }))

const spanEnd = (s) => s?.endLine ?? s?.line ?? null
const isParseEcho = (treeWounds, a, key, suppressed) =>
    a?.kind === "parse" &&
    a.span?.line > 0 &&
    a.address != null && key != null && isSeatOf(a.address, key) &&
    (suppressed.has(a.span.line) || treeWounds.some((w) =>
        w.kind === "parse" &&
        w.span?.line === a.span.line &&
        spanEnd(w.span) === spanEnd(a.span)))

const dropParseEcho = (treeWounds, ailments, key, suppressed) => {
    if ((!treeWounds.length && !suppressed.size) || !ailments.length) return ailments
    return ailments.filter((a) => !isParseEcho(treeWounds, a, key, suppressed))
}

const nameWounds = (cells, ids, key) =>
    ids.flatMap((id, i) => !id.collides ? [] : [{
        kind: "name",
        why: id.why,
        word: cells[i].name,
        answersTo: id.id,
        span: cells[i].open == null ? null : { line: cells[i].open },
        source: null,
        address: key,
    }])

const attachDependents = (cells, ids, wounds, key) => {
    const dead = new Map()
    for (const w of wounds) {
        if (w.kind !== "walk" || w.span?.line == null) continue
        const at = cellAtLine(cells, w.span.line)
        if (at != null && !dead.has(at)) dead.set(at, w)
    }
    if (!dead.size) return

    const spoken = new Set(dead.keys())
    for (const [i, parent] of dead) {
        for (const k of dependentsOf(cells, i)) {
            if (spoken.has(k)) continue
            spoken.add(k)
            ;(parent.children ??= []).push({
                kind: "dependent",
                standsOn: ids[i].name ?? ids[i].id,
                span: cells[k].open == null ? null : { line: cells[k].open },
                source: null,
                address: cellKey(key, ids[k].id),
            })
        }
    }
}

const locate = (w, nodes, cells, ids, marks) => {

    const kids = w.children?.map((c) => locate(c, nodes, cells, ids, marks))
    if (w.span?.line == null) return kids ? { ...w, children: kids } : w
    const at = cellAtLine(cells, w.span.line)
    return {
        ...w,
        ...(kids ? { children: kids } : null),

        phase: phaseAt(nodes, w.span.line, marks),
        cell: at,

        cellName: (at == null ? null : ids[at]?.name) ?? null,
    }
}

const anyNamed = (nodes) => nodes.some((n) => n?.meta?.cellFence && n.meta.info?.trim())

export function diagnostics(ast, ailments = [], key = null) {
    const nodes = ast ?? []
    const { wounds: treeWounds, suppressed } = parseWounds(nodes, key)
    const gathered = [...treeWounds, ...ailmentWounds(dropParseEcho(treeWounds, ailments ?? [], key, suppressed), key)]
    if (!gathered.length && !anyNamed(nodes)) return gathered

    const marks = outlineFromAst(nodes)
    const cells = phaseCells(nodes, marks)
    const ids = cellIdentities(cells)

    attachDependents(cells, ids, gathered, key)
    const all = [...gathered, ...nameWounds(cells, ids, key)]
    return all.length ? all.map((w) => locate(w, nodes, cells, ids, marks)) : all
}

export const everyWound = (found) =>
    (found ?? []).flatMap((w) => (w.children ? [w, ...everyWound(w.children)] : [w]))

export const fingerprint = (w) =>
    `${w.kind}:${w.address ?? "?"}:${w.message ?? ""}:${w.span?.line ?? "?"}`

export const KINDS = {

    parse:          { severity: "error" },
    walk:           { severity: "error" },
    rehearsal:      { severity: "error" },
    ink:            { severity: "error" },

    motion:         { severity: "error" },
    relation:       { severity: "error" },
    unsupported:    { severity: "error" },
    unresolved:     { severity: "error" },
    contradiction:  { severity: "error" },
    obstructed:     { severity: "error" },
    stale:          { severity: "error" },
    busy:           { severity: "error" },

    "not-a-number": { severity: "error" },
    nan:            { severity: "warning" },
    infinite:       { severity: "warning" },

    name:           { severity: "warning" },
    dependent:      { severity: "warning" },
}

export const severityOf = (w) => KINDS[w?.kind]?.severity ?? "error"

export const announcements = (found) =>
    (found ?? []).filter((w) => severityOf(w) === "error")

export const primaryWound = (found, key) => {
    const faults = announcements(found)
    return faults.find((w) => w.address === key) ?? faults[0] ?? null
}

export function verdict(found, key) {
    const wound = primaryWound(found, key)
    return { state: wound ? "error" : "success", wound }
}
