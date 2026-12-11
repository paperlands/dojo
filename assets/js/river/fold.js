import { name } from "../keep/entry.js"
import { sharedIds } from "../keep/shared.js"
import { columnsOf, mirrorOf, namesOf } from "../keep/work.js"
import { DRAFT, PRESENT } from "./mode.js"

export const HEAD = "head"

export function fold(versions, held, {
    head = null,
    draft = null,
    faceOf = () => null,
    keptLocal: keptWas = new Set(),
} = {}) {

    const ids = namesOf(versions)

    const answered = new Set(sharedIds(ids, new Set(held.map(name))))
    const kept = (id) => !answered.has(id)
    const keptLocal = new Set(ids.filter(kept))
    let settling = false
    for (const id of keptWas) {
        if (!keptLocal.has(id) && answered.has(id)) {
            settling = true
            break
        }
    }

    const { line, sibling, meet, siblingHead, lineIds, siblingIds } =
        mirrorOf(versions, head, ids)
    let columns = columnsOf(line, sibling, meet, { line: lineIds, sibling: siblingIds })
    const shown = new Set(columns.flatMap(({ sky, water }) => [sky, water]))

    if (versions.some((bytes) => !shown.has(bytes))) columns = columnsOf(versions, [], null, { line: ids })
    const mirrored = columns.some(({ water }) => water != null)
    const headKey = columns.find(({ sky }) => sky === line[0])?.key ?? PRESENT
    const newestId = ids[0] ?? null

    columns.push({
        key: PRESENT,
        sky: null,
        water: null,
        trunk: false,
        meet: false,
    })

    if (draft) {
        const face = draft.face ?? (draft.from ? faceOf(draft.from) : null) ?? null
        columns.push({
            key: DRAFT,
            sky: null,
            water: null,
            trunk: false,
            meet: false,
            face,
        })
    }

    return {
        sharedIds: answered,
        kept,
        keptLocal,
        settling,
        columns,
        siblingHead: mirrored ? siblingHead : null,
        hasMirror: mirrored,
        headKey,
        newestId,
    }
}


export function restKey(rest, { columns, headKey }) {
    const key = rest === HEAD ? headKey : rest
    return key && columns.some((c) => c.key === key) ? key : null
}

export function landed(wasHead, newestId) {
    return newestId != null && newestId !== wasHead
}
