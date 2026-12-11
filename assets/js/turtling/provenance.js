export const MAX_PROVENANCE_TAGS = 4096

export function createProvenanceTable(maxTags = MAX_PROVENANCE_TAGS) {
    if (!Number.isSafeInteger(maxTags) || maxTags < 1 || maxTags > 0x10000) {
        throw new RangeError(`createProvenanceTable: capacity ${maxTags} exceeds the 16-bit tag space`)
    }
    const ownLine = new Int32Array(maxTags)
    const parent = new Uint16Array(maxTags)
    const children = [new Map()]
    let count = 1
    let overflowed = false

    return {
        get size() { return count },
        get capacity() { return maxTags },
        get overflowed() { return overflowed },
        ownLineOf(tag) { return tag >= 0 && tag < count ? ownLine[tag] : 0 },
        parentOf(tag) { return tag >= 0 && tag < count ? parent[tag] : 0 },
        intern(parentTag, line) {
            if (!Number.isSafeInteger(line) || line <= 0) return 0
            const p = parentTag >= 0 && parentTag < count ? parentTag : 0
            const bucket = children[p]
            const existing = bucket.get(line)
            if (existing !== undefined) return existing
            for (let cur = p; cur !== 0; cur = parent[cur]) {
                if (ownLine[cur] === line) {
                    bucket.set(line, p)
                    return p
                }
            }
            if (count >= maxTags) {
                overflowed = true
                return p || (children[0].get(line) ?? 0)
            }
            const id = count++
            ownLine[id] = line
            parent[id] = p
            children[id] = new Map()
            bucket.set(line, id)
            return id
        },
        resolveMask(coveredLines, out) {
            const mask = out && out.length >= count ? out : new Uint8Array(count)
            mask[0] = 0
            if (!coveredLines || coveredLines.size === 0) {
                mask.fill(0, 1, count)
                return mask
            }
            for (let id = 1; id < count; id++) {
                mask[id] = (coveredLines.has(ownLine[id]) || mask[parent[id]]) ? 1 : 0
            }
            return mask
        },
    }
}
