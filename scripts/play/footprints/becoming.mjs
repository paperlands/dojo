import { buildWorld, fork, settleThrough, worldOf } from '../../../test/js/laws/harness.mjs'
import { createObservation } from '../../../assets/js/turtling/optics.js'
import { overTime, position, distanceReading, sum } from '../../../assets/js/turtling/quantity.js'

export const beads = [...'ABCDEFGHIJKLMNOP']
export const arcs = ['northEast', 'northWest', 'southWest', 'southEast']
export const seams = ['seamD', 'seamH', 'seamL', 'seamP']

export const studies = {
    'invisible-velocity': {
        title: 'The invisible velocity',
        question: 'Can both walkers turn without leaving a corner in the gold line?',
        controls: { drift: [-40, -20, 0], spread: [0, 5, 10] },
        paths: ['rail', 'seam', 'base', 'floorLine', 'link', 'centre', 'leftMark', 'rightMark'],
        points: ['gap', 'middle'],
        dt: () => 100, duration: 4000, rates,
    },
    'living-river': {
        title: 'The living river',
        question: 'Reverse the current. Which traveller finds its way home?',
        controls: { shear: [0.5, 0, 0.75], stepsOut: [32, 16, 64], returnSign: [-1, 1] },
        paths: ['bank', 'gate', 'raft', 'flag', 'bubble'],
        points: ['A', 'B', 'C', 'D', 'foam'],
        readings: ['area', 'driftError'],
        dt: ({ stepsOut }) => 4000 / stepsOut, duration: 8000,
    },
    'dividing-wheel': {
        title: 'The dividing wheel',
        question: 'Which neighbours will part? Can you change when, or prevent it altogether?',
        controls: { squeeze: [0.05, 0.025, 0, -0.025, -0.05], limit: [23, 12, 36] },
        paths: [...arcs, ...seams, 'gauge', 'loadX', 'loadY'],
        points: beads,
        readings: ['whole', 'across', 'upright'],
        dt: () => 250, duration: 14000,
    },
}

function rates(s, host) {
    const [a, b] = createObservation(s, 4000).histories(['A', 'B'].map(name => host.children.get(name)))
    const A = overTime(position, a), B = overTime(position, b)
    const read = (q, component = x => x) => ['left', 'at', 'right'].map(side => {
        const value = q.observe(2, side)
        if (!value) throw Error('Missing passage at the turn')
        return value.rate == null ? null : component(value.rate)
    })
    return { A: read(A, v => v[0]), B: read(B, v => v[0]),
        gap: read(overTime(distanceReading, a, b)), middle: read(overTime(sum, A, B), v => v[0]/2) }
}

function extent(study, frames) {
    let scale = 1
    const fit = ([x, y]) => { scale = Math.max(scale, Math.abs(x)/136, Math.abs(y)/122) }
    for (const frame of frames) {
        for (const key of study.points) fit(frame[key])
        for (const key of study.paths) frame[key].forEach(fit)
    }
    return [144*scale,130*scale]
}
export function perform(name, paper, settings = {}) {
    const study = studies[name]
    const choices = {}
    for (const [key, values] of Object.entries(study.controls)) {
        const value = settings[key] ?? values[0]
        if (!values.includes(value)) throw Error(`Unknown ${key}: ${value}`)
        choices[key] = value
        const line = new RegExp(`^let ${key} = .+$`, 'm')
        if (!line.test(paper)) throw Error(`Missing control: ${key}`)
        if (value !== values[0]) paper = paper.replace(line, `let ${key} = ${value}`)
    }
    const s = buildWorld({ clock: () => 0, capacity: 512 })
    const frames = [], dt = study.dt(choices)
    try {
        const host = s.hotSwapChild('host', fork('host', paper), { deferStart: true })
        for (let t = 0; t <= study.duration; t += dt) {
            const { errors, settled } = settleThrough(s, t)
            if (errors.length) throw Error(errors[0].message)
            if (!settled) throw Error(`Unsettled at ${t} ms`)
            const frame = { t }
            for (const key of study.points) frame[key] = worldOf(host.children.get(key))
            for (const key of study.paths) frame[key] = s.readScalar(key).value.runs[0]
            for (const key of study.readings ?? []) frame[key] = Number(s.readScalar(key).value)
            frames.push(frame)
        }
        return { name, frames, dt, paper, choices, extent: extent(study, frames), rates: study.rates?.(s, host) }
    } finally {
        s.removeChild('host')
    }
}
