export function prefixLength(ordered, includes) {
    let lo = 0, hi = ordered.length
    while (lo < hi) {
        const mid = (lo + hi) >>> 1
        if (includes(ordered[mid])) lo = mid + 1
        else hi = mid
    }
    return lo
}
export function rebaseEpoch(epoch, lastWallT, t, frameMs, idleGapMs) {
    if (epoch === null || lastWallT === null) return epoch
    const gap = t - lastWallT
    return gap > idleGapMs ? epoch + (gap - frameMs) : epoch
}

export function idleFloorMs(frameMs) {
    return Math.max(1000, frameMs * 4)
}
