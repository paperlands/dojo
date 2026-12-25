const PARSE_MEMO = new WeakMap()
const MAX_MEMO = 512

export function parseMemo(parser, expr, term = null, scope = null) {
    const epoch = parser.epoch ?? 0
    let entry = PARSE_MEMO.get(parser)
    if (!entry || entry.vocabulary !== parser.userspace || (entry.epoch !== epoch && !parser.rebindScalar)) {
        entry = { epoch, vocabulary: parser.userspace, map: new Map(), terms: null }
        PARSE_MEMO.set(parser, entry)
    }
    let cache = entry.map
    if (term !== null && (typeof term === 'object' || typeof term === 'function')) {
        entry.terms ??= new WeakMap()
        cache = entry.terms.get(term)
        if (!cache) { cache = new Map(); entry.terms.set(term, cache) }
    }
    const owned = cache.get(expr)
    const hit = owned?.epoch === epoch ? owned : entry.map.get(expr) ?? owned
    if (hit?.epoch === epoch && hit.required.every(name => parser.callableValue(name, scope))) {
        cache.set(expr, hit)
        return hit.tree
    }
    const required = []
    const refreshed = hit && hit.epoch !== epoch && !hit.required.length ? parser.rebindScalar(hit.tree) : null
    const tree = refreshed ?? parser.parse(expr, { scope, required })
    const parsed = { tree, required, epoch }
    if (entry.map.size >= MAX_MEMO && !entry.map.has(expr)) entry.map.clear()
    entry.map.set(expr, parsed)
    cache.set(expr, parsed)
    return tree
}
