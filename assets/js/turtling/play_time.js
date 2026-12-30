export const servicedAt = scheduler => scheduler?.time?.current ?? scheduler?.lastTickTime
export const causalCut = root => root._turn?.at ?? root._derivedMove?.at
export const causalTime = root => causalCut(root) ?? root._time?.current ?? 0
export const dueAt = frame => Math.max(frame.logicalBirth ?? 0, frame.resumeAt ?? 0)

export function createPlayTime(measure) {
    let horizon = 0, current = 0, frontier = 0
    let floor = 0, certificate = null

    const view = Object.freeze({
        get horizon() { return horizon },
        get current() { return current },
        get frontier() { return frontier },
        get floor() { return floor },
    })

    const reopen = () => { certificate = null }

    function authorize(to) {
        if (!Number.isFinite(to) || to < horizon) return false
        if (to > horizon) {
            horizon = to
            reopen()
        }
        return true
    }

    function reach(at) {
        if (!(at > current && at <= horizon)) return false
        current = at
        reopen()
        return true
    }

    function admit(at, through) {
        if (through !== horizon || through > current || !Number.isFinite(at)) return null
        if (certificate) return certificate.covers(at, through) ? certificate : null
        let span
        const interval = Object.freeze({
            covers: (t, end = through) => certificate === interval && span?.to === end &&
                end === through && t >= span.from && t <= end,
        })
        certificate = interval
        try {
            span = measure(through)
            return interval.covers(at) ? interval : null
        } finally {
            if (!span && certificate === interval) reopen()
        }
    }

    return {
        view, authorize, reopen, admit,
        step(at) {
            reach(at)
            if (frontier === at) return false
            frontier = at
            return true
        },
        acknowledge(limit, clear) {
            return limit > current && limit <= horizon && clear(limit) && reach(limit)
        },
        commit(at = horizon) {
            reopen()
            if (Number.isFinite(at) && at > floor) floor = at
        },
        reset() {
            reopen()
            horizon = current = frontier = floor = 0
        },
    }
}
