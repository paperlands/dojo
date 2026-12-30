import { forEachTracePoint } from '../../../assets/js/turtling/trace_builder.js'

const MAX_POINTS = 2048
const unavailable = reason => Object.freeze({ status: 'unavailable', reason })
const lineNumber = n => Number.isSafeInteger(n) && n > 0
const validRange = r => lineNumber(r?.line) && lineNumber(r?.endLine) && r.endLine >= r.line
const spanInRange = (span, r) => span.line >= r.line && span.endLine <= r.endLine

function validateRootOwner(root, owner, maxPoints) {
    const source = owner?.source
    if (typeof source?.docId !== 'string' || !(typeof source.sourceRev === 'string' || Number.isSafeInteger(source.sourceRev)) ||
        !Number.isSafeInteger(owner.frameId) || !Number.isSafeInteger(owner.runIncarnation) ||
        root?.source?.docId !== source.docId || root.source.sourceRev !== source.sourceRev ||
        root.frameId !== owner.frameId || root.runIncarnation !== owner.runIncarnation) return unavailable('owner-mismatch')
    if (root.executionTruncated) return unavailable('execution-truncated')
    if (root.basis !== 'scheduler-embedding' || root.extent !== 'sealed' ||
        !root.intactFromBirth || root.truncatedAtTail) return unavailable('incomplete-walk')
    if (!Number.isSafeInteger(maxPoints) || maxPoints < 0 || !Number.isSafeInteger(root.pointCount) ||
        root.pointCount < 0 || root.pointCount > Math.min(maxPoints, MAX_POINTS)) {
        return unavailable('point-limit')
    }
    return null
}

export function selectWalkRegion(root, owner, region, { maxPoints = MAX_POINTS } = {}) {
    if (!validRange(region)) return unavailable('invalid-region')
    const denied = validateRootOwner(root, owner, maxPoints)
    if (denied) return denied

    const segments = []
    let from = null
    let unattributed = false
    forEachTracePoint(root, ({ pt, cont, span }) => {
        if (cont === 1 && from) {
            if (!validRange(span)) {
                unattributed = true
                return false
            }
            if (spanInRange(span, region)) segments.push(Object.freeze({ from, to: pt }))
        }
        from = pt
    })
    if (unattributed) return unavailable('unattributed-walk')
    return Object.freeze({ status: 'ready', basis: root.basis, segments: Object.freeze(segments) })
}
