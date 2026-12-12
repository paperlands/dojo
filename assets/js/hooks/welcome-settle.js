import { makeHook } from '../kernel/hook.js'

const crestOf = el => el.querySelector('#logo > g')?.getScreenCTM()
const animationsOf = node => node.getAnimations?.() ?? []
const waitFor = animations => Promise.allSettled(animations.map(animation => animation.finished))
const quiet = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

function flight(arena, node, frames, timing) {
    const animation = node.animate(frames, timing)
    arena.add(() => animation.cancel())
    return animation
}

function seatSun(arena, el, crest) {
    const dawn = el.querySelector('.shell-arrival-desk')
    const sun = dawn.querySelector('.shell-arrival-sun')
    if (crest) {
        const { x, y, width } = sun.viewBox.baseVal
        const point = new DOMPoint(x, y).matrixTransform(crest)
        const box = sun.getBoundingClientRect()
        const from = `translate(${point.x - box.left}px, ${point.y - box.top}px) scale(${crest.a * width / box.width})`
        const fade = animationsOf(el.querySelector('#logo')).find(animation => animation.transitionProperty === 'opacity')
        flight(arena, sun, [{ transform: from }, { transform: 'none' }], {
            delay: fade?.effect.getComputedTiming().endTime ?? 0,
            fill: 'backwards', duration: 320, easing: 'cubic-bezier(0.24, 0.74, 0.25, 1)',
        })
    }
    return waitFor([...animationsOf(dawn), ...animationsOf(sun)])
}

function sinkPost(arena, el) {
    const post = el.querySelector('#login')
    if (!post) return Promise.resolve()
    return waitFor([flight(arena, post, [
        { transform: 'none', opacity: 1, easing: 'cubic-bezier(0.32, 0.04, 0.22, 1)' },
        { transform: 'translateY(20px)', opacity: 0 },
    ], { duration: 260, fill: 'forwards' })])
}

async function cross(arena, el, crest) {
    if (!quiet()) {
        await seatSun(arena, el, crest)
        if (arena.alive) await sinkPost(arena, el)
    }
    if (arena.alive) arena.raf(() => arena.raf(() => window.location.assign(el.dataset.destination)))
}

export default makeHook({
    mounted() { this.settle() },
    beforeUpdate() {
        if (!this.departing) this.crest = crestOf(this.el)
    },
    updated() { this.settle() },
    settle() {
        if (this.departing || !this.el.querySelector('#welcome-rise').inert) return
        this.departing = true
        void cross(this.arena, this.el, this.crest ?? crestOf(this.el))
    },
})
