export function rebaseEpoch(epoch, lastWallT, t, frameMs, idleGapMs) {
    if (epoch === null || lastWallT === null) return epoch
    const gap = t - lastWallT
    return gap > idleGapMs ? epoch + (gap - frameMs) : epoch
}

export function idleFloorMs(frameMs) {
    return Math.max(1000, frameMs * 4)
}
