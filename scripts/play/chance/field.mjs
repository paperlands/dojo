import { at, buildWorld, fork, worldOf, worldPaths } from '../../../test/js/laws/harness.mjs'

export function field(source) {
    const scheduler = buildWorld({ clock: () => 0, capacity: 512, breathEvery: 128, strokeMax: 64 })
    const host = scheduler.hotSwapChild('host', fork('host', source))
    let now = 0, marks = []
    function settle() {
        const next = []
        for (let i = 0; i < 512; i++) {
            scheduler.tick(now += 1000)
            for (const frame of scheduler.registry.values()) {
                for (const e of worldPaths(frame, frame.channel.drain(), scheduler.lastTickTime)) {
                    next.push({ points: e.points, color: e.color, width: e.thickness })
                }
            }
            if (scheduler.errors.length) throw new Error(scheduler.errors[0].message)
            if (scheduler.done) {
                if (next.length) marks = next
                if (!marks.length) throw new Error('No ink yet. Try a short fw after jmpto.')
                return marks
            }
        }
        throw new Error('Try a smaller loop for this study.')
    }
    settle()
    return x => {
        const hand = host.children.get('hand')
        if (!hand || worldOf(hand)[0] === x) return marks
        const result = scheduler.requestMotion(hand, at(x, worldOf(hand)[1]), scheduler.motionRevision, 'world')
        if (result.kind !== 'accept') throw new Error('The hand could not reach that position.')
        return settle()
    }
}
