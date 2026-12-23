const PARSE_MEMO = new WeakMap()
const MAX_MEMO = 512

export function parseMemo(parser, expr, term = null, scope = null) {
    const epoch = parser.epoch ?? 0
    let entry = PARSE_MEMO.get(parser)
    if (entry === undefined || entry.epoch !== epoch) {
        entry = { epoch, map: new Map(), terms: new WeakMap() }
        PARSE_MEMO.set(parser, entry)
    }
    let cache = entry.map
    if (term !== null && (typeof term === 'object' || typeof term === 'function')) {
        cache = entry.terms.get(term)
        if (!cache) { cache = new Map(); entry.terms.set(term, cache) }
    }
    const hit = cache.get(expr) ?? entry.map.get(expr)
    if (hit && hit.required.every(name => parser.callableValue(name, scope))) {
        cache.set(expr, hit)
        return hit.tree
    }
    const required = []
    const tree = parser.parse(expr, { scope, required })
    const parsed = { tree, required }
    if (entry.map.size >= MAX_MEMO) entry.map.clear()
    entry.map.set(expr, parsed)
    cache.set(expr, parsed)
    return tree
}
