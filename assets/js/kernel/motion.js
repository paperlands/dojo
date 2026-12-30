export function paintText(el, value) {
    const text = String(value)
    const node = el.firstChild
    if (node?.nodeType === 3 && !node.nextSibling) {
        if (node.data !== text) node.data = text
    } else if (el.textContent !== text) el.textContent = text
}

export function pulse(el, cls, beat) {
    el.classList.add(cls)
    const names = beat?.names
    const canWAAPI = typeof el.getAnimations === "function"
    if (!names?.length || !canWAAPI) {
        el.classList.remove(cls)
        void el.offsetWidth
        el.classList.add(cls)
        return
    }
    const scopes = beat.within === "*"
        ? [el]
        : [beat.within].flat().filter(Boolean).map(sel => el.querySelector(sel)).filter(Boolean)
    const pools = scopes.length ? scopes : [el]
    for (const scope of pools) {
        const anims = beat.within === "*"
            ? scope.getAnimations({ subtree: true })
            : scope.getAnimations()
        for (const a of anims) {

            if (!a.animationName || !names.includes(a.animationName)) continue
            a.cancel()
            a.play()
        }
    }
}

export function whenDone(el, { animation = null, ms }, done) {
    let over = false

    const finish = () => {
        if (over) return
        over = true
        clearTimeout(timer)
        el.removeEventListener("animationend", onEnd)
        done()
    }

    const onEnd = (e) => {
        if (animation == null || e.animationName === animation) finish()
    }

    const timer = setTimeout(finish, ms)
    el.addEventListener("animationend", onEnd)
    return finish
}

export function createEffect() {
    let gen = 0
    let stop = null
    const retire = () => {
        const prior = stop
        stop = null
        prior?.()
    }
    return {
        start(begin) {
            gen += 1
            const mine = gen
            retire()
            stop = begin(() => gen === mine) ?? null
        },
        end() {
            gen += 1
            retire()
        },
    }
}
