import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { at, buildWorld, fork } from '../laws/harness.mjs'
import { settle } from '../laws/walk.mjs'
import { AXIS_Z, SE3 } from '../../../assets/js/turtling/se3.js'
import { createObservation } from '../../../assets/js/turtling/optics.js'
import { inFrame, position, velocityAt } from '../../../assets/js/turtling/quantity.js'

const score = readFileSync(new URL('../../../scripts/play/rungs/whose-field.plang', import.meta.url), 'utf8')

export function crossing(origin = SE3.identity()) {
    const s = buildWorld({ clock: () => 0, capacity: 512 })
    const host = s.hotSwapChild('host', fork('host', score, origin), { deferStart: true })
    function advance(ms) {
        const { settled, errors } = settle(s, ms)
        if (!settled || errors.length) throw new Error(errors[0]?.message ?? `unsettled at ${ms} ms`)
        return createObservation(s, ms)
    }
    advance(0)
    const ferry = host.children.get('ferry'), wheel = ferry.children.get('wheel')
    const observers = [ferry, ferry.children.get('rider'), ferry.children.get('against')]
    const marks = ['A', 'B', 'C'].map(name => wheel.children.get(name))
    return { s, advance, wheel, observers, marks }
}

export function fieldAt(point, wheel, observer) {
    const velocity = velocityAt(point, wheel)
    return velocity ? inFrame({ ...point, rate: velocity.value }, observer)?.rate ?? null : null
}

function grid(wheel, observer) {
    const cells = [-40, -20, 0, 20, 40]
    return cells.toReversed().map(y => cells.map(x => {
        const value = SE3.apply(observer, [x, y, 0])
        const rate = fieldAt({ time: observer.time, side: observer.side, value }, wheel, observer)
        if (!rate) return '?'
        if (Math.hypot(...rate) < 1e-10) return '·'
        const octant = Math.round(4 * Math.atan2(rate[1], rate[0]) / Math.PI)
        return '→↗↑↖←↙↓↘'[(octant + 8) % 8]
    }).join('   '))
}

const number = n => String(Number(n.toFixed(3)))
const xy = v => v ? `(${number(v[0])}, ${number(v[1])})` : '?'

export function report({ seconds, probe, origin }) {
    const { s, advance, wheel, observers, marks } = crossing(origin)
    const ms = seconds * 1000
    const deck = advance(ms).motion(observers[0])
    const beacon = s.ambients.mount('beacon')
    beacon.update({ rotation: deck.rotation, position: SE3.apply(deck, [...probe, 0]) })
    const [rotor, A, sample, ...frames] = advance(ms).motions([wheel, marks[0], beacon.frame, ...observers])
    const columns = frames.map((frame, i) => {
        const a = inFrame(position(A), frame), p = position(sample)
        return [observers[i].name, ...grid(rotor, frame), xy(a.value), xy(a.rate), xy(inFrame(p, frame).value),
            xy(fieldAt(p, rotor, frame))]
    })
    const labels = ['observer', '', '', '', '', '', 'A', 'dA/dt', 'beacon', 'field there']
    const table = labels.map((name, i) => [name.padEnd(14), ...columns.map(c => c[i].padEnd(22))].join('').trimEnd())
    return [`WHOSE FIELD?   ${seconds} s   · rest   ? unavailable`, ...table,
        `World beacon ${xy(sample.position)} · field there is predicted transport, not measured beacon speed.`].join('\n')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const string = { type: 'string' }
    const { values } = parseArgs({ options: { at: string, probe: string, shift: string, yaw: string } })
    const pair = value => {
        const xy = value.split(',').map(Number)
        if (xy.length !== 2 || !xy.every(Number.isFinite)) throw new Error('expected x,y')
        return xy
    }
    const seconds = Number(values.at ?? 3), yaw = Number(values.yaw ?? 0)
    if (!(seconds >= 0 && seconds <= 10) || !Number.isFinite(yaw)) throw new Error('expected --at=0..10 seconds and finite --yaw=degrees')
    const origin = SE3.rotateLocal(at(...pair(values.shift ?? '0,0')), AXIS_Z, yaw)
    console.log(report({ seconds, probe: pair(values.probe ?? '20,10'), origin }))
}
