export const reservedUnreached = (declaredHere, reached) => declaredHere && !reached

export function establishesSubject({ local = false, found = null, bound = null, declaredHere = false, mayEstablish = false } = {}) {
    if (!mayEstablish || local) return false
    if (bound) return declaredHere
    return declaredHere || !found
}

export function resolveTarget(intent, { local = false, found = null, bound = null, declaredHere = false, mayEstablish = false } = {}) {
    if (intent === 'declare') return local ? { kind: 'adopt' } : { kind: 'establish' }
    if (establishesSubject({ local, found, bound, declaredHere, mayEstablish })) return { kind: 'establish' }
    return found ? { kind: 'reference' } : { kind: 'refuse', reason: 'unknown' }
}
