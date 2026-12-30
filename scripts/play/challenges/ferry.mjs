import { at, buildWorld, drive, fork, worldOf } from '../../../test/js/laws/harness.mjs'

export const trips = [
    [60,60,'Can you lift both friends with one pull?'],
    [-60,60,'One up, one down. Which bead can do both?'],
    [0,60,'The left one is asleep. Can you move just the right one?'],
    [60,0,'Now let the right one sleep. Which way will you pull?'],
    [60,-30,'Two different heights. Can you get home in two pulls?'],
]

export function ferry(template, trip, link = 'same') {
    const [a,b] = trips[trip]
    const source = template.replace('targetA = 60', `targetA = ${a}`)
        .replace('targetB = 60', `targetB = ${b}`)
        .replace('second = mix same', `second = mix ${link}`)
    const s = buildWorld({ breathEvery: 0, clock: () => 0, capacity: 512 })
    const page = s.hotSwapChild('ferry',fork('ferry',source))
    const point = key => page.children.get(key)
    const value = key => Number(s.readScalar(key,'ferry').value)
    const height = key => worldOf(point(key))[1]
    function settle() {
        drive(s)
        if (s.errors.length || !s.done || page.unresolved) throw Error(s.errors[0]?.message ?? 'The ferry did not settle')
    }
    function pull(key,y) {
        const grip = point(key)
        const pose = at(worldOf(grip)[0],y)
        const result = s.requestMotion(grip,pose,s.motionRevision,'world')
        settle()
        return result.kind
    }
    settle()
    return { source, height, pull, target: key => value('target'+key), home: () => value('miss') < 0.001 }
}
