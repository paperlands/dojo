export function createCurrentAnnounce({ read, send }) {
    let wanted = false
    let holding = false
    let dead = false

    let epoch = 0

    const announce = () => {
        if (dead) return
        const mine = ++epoch
        const current = read()
        if (dead || mine !== epoch) return
        if (!current) {
            wanted = true
            return
        }
        wanted = false
        send(current)
    }

    const wake = () => {
        if (dead || holding || !wanted) return
        announce()
    }

    const sync = (flush) => {
        if (dead) return
        holding = true
        try {
            flush?.()
        } finally {
            holding = false
        }
        announce()
    }

    const release = () => {
        dead = true
        wanted = false
        epoch += 1
    }

    return { sync, wake, release }
}
