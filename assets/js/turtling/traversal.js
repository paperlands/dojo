import { isPath, visits } from './geometry.js'
import { DomainRefusal } from './mafs/tower.js'
import { finiteScalar } from './mafs/number.js'

export const interpolate = ({ start, end }, u) => start === end ? start : (1-u)*start + u*end

export function stops(values, limit) {
    if (values.length > limit || !values.every(finiteScalar)) {
        throw new DomainRefusal('stops', 'at most ' + limit + ' finite numbers', values.length + ' inputs')
    }
    return Object.freeze({ kind: 'stops', values: Object.freeze(values) })
}

export function steps(span, n, limit) {
    if (span?.kind !== 'span' || !Number.isSafeInteger(n) || n < 1 || n >= limit) {
        throw new DomainRefusal('steps', 'a span and a positive subdivision count below ' + limit, n)
    }
    return stops(Array.from({ length: n+1 }, (_,i) => interpolate(span,i/n)), limit)
}

export function* finiteVisits(source, operation) {
    if (isPath(source)) return yield* visits(source)
    if (source?.kind !== 'stops') {
        throw new DomainRefusal(operation, 'a path or finite stops', source?.kind === 'span' ? 'a continuous span; use steps(span,n)' : 'another value')
    }
    let start = true
    for (const place of source.values) {
        yield { place, start }
        start = false
    }
}
