import { buildWorld, fork, worldOf } from '../laws/harness.mjs'
import { record } from './world_record.mjs'

export const scoreURL = new URL('../../../scripts/play/rungs/the-other-answer.plang', import.meta.url)
const fs = typeof window === 'undefined' ? await import('node:fs') : null
const modes = [
    'count+1', '(1-(-1)^(count+1))/2', '-(count+1)', '((-1)^(count+1)-1)/2',
    '2-abs(count-1)', 'abs(count-1)-2', 'abs(count-2)-1', '1-abs(count-2)',
]
export const challenge = [4, 0]
const names = ['sun', 'rose', 'pine']
const edges = [0, 1, 6, 7, 12]
const near = (a, b) => Math.abs(a - b) < 1e-7
const requireFact = (ok, what) => { if (!ok) throw Error('Sun study: ' + what) }

export function* experiments() {
    for (let first = 0; first < 4; first++) for (let second = 0; second < 4; second++) yield [first, second]
}

export function* skies() {
    yield* experiments()
    yield challenge
    for (let a = 0; a < modes.length; a++) for (let b = 0; b < modes.length; b++) {
        if (a < 4 && b < 4 || a === challenge[0] && b === challenge[1]) continue
        yield [a, b]
    }
}

function episode(index, mode) {
    return `when count == ${index} do
      loop 4 do
        goto orbit(${90 * index}+90*(${modes[mode]}))
        wait 0
      end
    end`
}

function journey(source, watching) {
    const letters = []
    const s = buildWorld({ trace: true, clock: () => 0,
        onShout: (from, topic, value) => {
            requireFact(from === 'sun' && topic === 'sunlight', 'unexpected speaker or topic')
            letters.push([s.time.current, value])
        } })
    const host = s.hotSwapChild('host', fork('host', source), { deferStart: true })
    function run() {
        const poses = edges.map((_, i) => {
            const t = 125 * i
            for (let pass = 0; pass < 64; pass++) {
                s.tick(t)
                for (const frame of s.registry.values()) frame.channel.drain()
                if (s.isSettledThrough(t)) break
            }
            requireFact(!s.errors.length && s.isSettledThrough(t), 'unsettled bell ' + i)
            return names.map(name => worldOf(host.children.get(name)))
        })
        const { runs } = s.readPlace(['host', 'sun'], 'path').value
        requireFact(runs.length === 1, 'expected one unbroken solar path')
        return { poses, letters, path: runs[0] }
    }
    if (!watching) return run()
    return { ...record(s, run), sun: host.children.get('sun').id }
}

function bearing(point, radius, divisions) {
    requireFact(Array.isArray(point) && point.length === 3 && point.every(Number.isFinite), 'missing position')
    const [x, y, z] = point
    const angle = Math.atan2(y, x) * divisions / (2 * Math.PI)
    requireFact(near(z, 0) && near(Math.hypot(x, y), radius) && near(angle, Math.round(angle)), 'off dial')
    return (Math.round(angle) + divisions) % divisions
}

export function check({ letters, poses, path, capture, sun }) {
    requireFact(capture.dropped === 0 && capture.gaps.length === 0 && capture.events.length === capture.total &&
        capture.events.every((e, i) => e.seq === i + 1), 'incomplete capture')
    requireFact(letters.length === 4 && poses.length === 5 && path.length === 13, 'incomplete itinerary')
    const writes = capture.events.filter(e => e.lane === 'world' && e.stage === 'write' && e.moved && e.frame === sun)
    requireFact(writes.length === path.length, 'missing solar write')
    const visits = path.map(p => bearing(p, 90, 4))
    const moves = visits.slice(1).map((end, i) => {
        const delta = (end - visits[i] + 4) % 4
        requireFact(delta === 1 || delta === 3, 'not a quarter turn')
        return delta === 1 ? 1 : -1
    })
    const leg = start => moves.slice(start, start + 4).map(n => n === 1 ? '+' : '-').join('')
    const original = ['++++', '----', '+-+-', '-+-+']
    const extra = leg(1) === '++--' && leg(7) === '++++'
    const sample = original.includes(leg(1)) && original.includes(leg(7))
    requireFact(visits[1] === visits[5] && visits[7] === visits[11], 'open interlude')
    const bells = poses.map(([sun, rose, pine], i) => {
        const a = bearing(sun, 90, 4), b = bearing(rose, 48, 8), c = bearing(pine, 48, 8)
        requireFact(a === i % 4 && a === visits[edges[i]] && b === i && c === (i + 4) % 8, 'inconsistent listeners')
        for (let j = i ? edges[i-1] + 1 : 0; j <= edges[i]; j++) {
            requireFact(writes[j].time === 125 * i, 'wrong interval for a solar write')
        }
        if (i) {
            const [time, point] = letters[i - 1]
            requireFact(time === 125 * i && bearing(point, 90, 4) === a, 'letter disagrees with the sun')
        }
        return [a, b, c]
    })
    const winding = moves.reduce((a, b) => a + b, 0) / 4
    const faithful = bells.at(-1)[1] === (winding * 4 + 8) % 8
    return [{
        label: moves.map(n => n === 1 ? '+' : '-').join(''),
        seen: {
            letters: letters.map(([t, p]) => [t, bearing(p, 90, 4)]), poses: bells, steps: moves.length,
            dawn: visits[3], dusk: visits[9], early: visits[2], late: visits[8],
        },
        answers: { faithful, winding },
        record: { sample, extra, visits, writes: writes.map(e => e.seq) },
    }]
}

export function compare([first, second], score = fs.readFileSync(scoreURL, 'utf8')) {
    const source = score.replace('loop 48 do', 'loop 4 do').replace('15*', '90*')
        .replace('wait 0.125', `wait 0.125\n    ${episode(1, first)}\n    ${episode(3, second)}`)
    const history = journey(source, true)
    const { poses, letters, path } = history
    requireFact(JSON.stringify({ poses, letters, path }) === JSON.stringify(journey(source, false)), 'recording changed the walk')
    return { history, trials: check(history) }
}

export const readings = ({ trials }) => trials
