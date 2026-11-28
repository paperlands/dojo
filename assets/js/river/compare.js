import { name } from "../keep/entry.js"
import { PRESENT } from "./mode.js"

// Not in fold.js: that fold names its page once (id:kb-vet4); a compare names both lanes.
export function compare(core, ghost, {
    coreHeadBase = null,
    currentBase = null,
    contextBase = null,
} = {}) {
    const coreVersions = core?.versions ?? []
    const peerVersions = ghost?.versions ?? []
    const all = [...coreVersions, ...peerVersions]

    const peerIds = new Set(peerVersions.map(name))
    const context = typeof contextBase === "string" ? contextBase : null
    const coreBase = coreHeadBase ?? currentBase ?? null
    const fork = coreBase && peerIds.has(coreBase)
        ? coreBase
        : (context && coreBase === context ? context : null)

    const lanes = {
        core: new Set(coreVersions.map(name)),
        peer: peerIds,
    }

    const baseBytes = fork ? all.find((bytes) => name(bytes) === fork) ?? null : null
    const cut = (versions) => {
        let arr = versions.slice()
        if (fork) {
            const at = arr.findIndex((bytes) => name(bytes) === fork)
            if (at >= 0) arr = arr.slice(0, at + 1)
        }
        return arr.reverse().filter((bytes) => name(bytes) !== fork)
    }
    const coreBranch = cut(coreVersions)
    const peerBranch = cut(peerVersions)

    const columns = []
    if (baseBytes) {
        columns.push({
            key: `base:${fork}`,
            sky: baseBytes,
            water: null,
            trunk: true,
            meet: true,
        })
    }
    for (let i = 0; i < Math.max(coreBranch.length, peerBranch.length); i++) {
        const sky = coreBranch[i] ?? null
        const water = peerBranch[i] ?? null
        const id = sky ? name(sky) : water ? name(water) : `slot:${i}`
        columns.push({ key: `cmp:${i}:${id}`, sky, water, trunk: false, meet: false })
    }

    const local = new Set((core?.held ?? []).map(name))
    const ids = new Set(all.map(name))
    const keptLocal = new Set([...local].filter((id) => ids.has(id)))
    const sharedIds = new Set([...ids].filter((id) => !local.has(id)))
    const newestId = coreVersions[0] ? name(coreVersions[0]) : peerVersions[0] ? name(peerVersions[0]) : null

    return {
        sharedIds,
        kept: (id) => local.has(id),
        keptLocal,
        settling: false,
        columns,
        siblingHead: null,
        heads: {
            core: coreVersions[0] ? name(coreVersions[0]) : null,
            peer: peerVersions[0] ? name(peerVersions[0]) : null,
        },
        hasMirror: columns.some((column) => column.water != null),
        headKey: baseBytes ? `base:${fork}` : columns[0]?.key ?? PRESENT,
        newestId,
        fork,
        lanes,
    }
}
