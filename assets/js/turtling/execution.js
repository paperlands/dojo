export function createExecution({ current, depends, blockers, onRelease = () => {} }) {
    const revisions = new Map()
    let blocked

    const permits = owner => {
        if (!revisions.size) return current(owner)
        if (revisions.has(owner) || !current(owner)) return false
        if (blockers) {
            blocked ??= blockers(revisions)
            return !blocked(owner)
        }
        for (const input of revisions.keys()) {
            if (current(input) && depends(owner, input)) return false
        }
        return true
    }

    return {
        permits,
        run(owner, work) {
            if (!permits(owner)) return false
            work()
            return true
        },
        defer(input) {
            if (!current(input)) return () => false
            const token = {}
            if (!revisions.has(input)) {
                revisions.set(input, new Set())
                blocked = null
            }
            const scopes = revisions.get(input)
            scopes.add(token)
            return opts => {
                if (!scopes.delete(token)) return false
                if (scopes.size === 0) {
                    revisions.delete(input)
                    blocked = null
                }
                if (current(input)) onRelease(opts)
                return true
            }
        },
    }
}
