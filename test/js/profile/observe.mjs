import { parseArgs } from 'node:util'
import { readFileSync } from 'node:fs'
import { settle } from '../laws/walk.mjs'
import { at, buildWorld, fork } from '../laws/harness.mjs'
import { createObservation } from '../../../assets/js/turtling/optics.js'
import { startObservatory } from '../../../assets/js/turtling/profile/observatory.js'
import { inventory } from '../../../assets/js/turtling/profile/observatory_model.js'
import { difference } from '../../../assets/js/turtling/profile/observatory_diff.js'
import { inspectCapture } from '../../../assets/js/turtling/profile/observatory_report.js'
import { replayPath } from '../../../assets/js/turtling/profile/paths.js'
import { quantities } from './quantities.mjs'

const string = { type: 'string' }
const flag = { type: 'boolean' }
const { values: opts, positionals: queries } = parseArgs({ allowPositionals: true, options: {
    at: string, move: { ...string, multiple: true }, ask: string, load: string, compare: string,
    measure: string, json: flag, stdin: flag, trace: flag, help: flag,
} })

if (opts.help) {
    console.log(`node test/js/profile/observe.mjs [--stdin | --load=capture.json] [--json]
   [--trace] [--at=500] [--move=A:2,0] [--ask=B,tip] [--measure=k] [--compare=other.json]
   "why B" "timeline f3" "flow h4" "journey pointer" wake hot profile memory
   "upstream #42 direct" "downstream p3" "between #8 #42 scoped" "common #7 #8 writes"
   "diff move1 move2" "diff ask ask" "diff h2 h4" "diff #1..8 #9..16" or diff (Mark)
--compare=before.json compares the two captures, left → right.
Use --json with diff for structured evidence instead of text.
Default: a small moving carrier. --at is logical milliseconds.
--move requests world x,y at z=0, in order at the same instant. --ask observes a batch.
--trace retains drawn geometry for scores that read a participant's path.
--measure=a,b reads named host scalars after settling and after each move.
This is an explicit intervention; --load only displays readings already saved.
IDs win over names. Use @f3 to name a being literally called f3.
--load inspects an exported snapshot without executing a score.
With no query it replays the exported path, if any; explicit queries use the full record.`)
    process.exit(0)
}

const fixture = `let A
let k = A.x*A.x
let B = (k,3,0)
as B do
  as tip do
    jmp 5
  end
end
as A do
  speed 4
  fw 4
end
wait 2`

function finish(scheduler, time) {
    let cut
    for (let batch = 0; batch < 32; batch++) {
        cut = settle(scheduler, time)
        if (cut.settled || cut.errors.length) break
    }
    return cut
}

function capture() {
    const time = Number(opts.at ?? 500)
    if (!Number.isFinite(time) || time < 0) throw new Error('expected nonnegative milliseconds')
    const source = opts.stdin ? readFileSync(0, 'utf8') : fixture
    const scheduler = buildWorld({ clock: () => 0, capacity: 512, trace: !!opts.trace })
    const turtle = { scheduler }
    const recording = startObservatory(turtle)
    const resolve = name => {
        const id = /^f(\d+)$/.exec(name)
        const direct = id && scheduler.registry.get(Number(id[1]))
        if (direct) return direct
        const label = name.replace(/^@/, '')
        const matches = [...scheduler.registry.values()].filter(f => f.name === label || f.address === label)
        if (matches.length !== 1) throw new Error('expected one being named ' + name)
        return matches[0]
    }
    try {
        scheduler.hotSwapChild('host', fork('host', source), { deferStart: true })
        let cut = finish(scheduler, 0)
        if (cut.settled && !cut.errors.length && time > 0) cut = finish(scheduler, time)
        const moves = []
        const measurements = opts.measure === undefined ? undefined : []
        const sample = after => {
            if (!measurements) return
            if (cut.errors.length) throw new Error(cut.errors[0].message)
            if (!cut.settled) throw new Error('cannot measure an unsettled score')
            const from = recording.read().total
            const values = quantities(scheduler, opts.measure.split(','))
            measurements.push({ after, time, from, through: recording.read().total, values })
        }
        sample('initial')
        for (const move of opts.move ?? []) {
            const [name, pair] = move.split(':')
            const xy = pair?.split(',').map(Number)
            if (xy?.length !== 2 || !xy.every(Number.isFinite)) throw new Error('expected --move=name:x,y')
            const first = recording.read().total + 1
            scheduler.requestMotion(resolve(name), at(...xy), scheduler.motionRevision, 'world')
            cut = finish(scheduler, time)
            moves.push({ id: 'move' + (moves.length + 1), input: move, first, last: recording.read().total })
            sample(moves.at(-1).id)
        }
        const ask = opts.ask ?? (opts.stdin ? null : 'B,tip')
        let observation
        if (ask) {
            const subjects = ask.split(',').map(resolve)
            const first = recording.read().total + 1
            const states = createObservation(scheduler, time).motions(subjects)
            observation = { subjects: subjects.map(f => 'f' + f.id), names: subjects.map(f => f.address ?? f.name),
                first, last: recording.read().total, time, positions: states?.map(s => s.position) ?? null }
        }
        recording.stop()
        return { ...recording.read(), world: inventory(turtle), observation, moves, measurements,
            settled: cut.settled, errors: cut.errors.length }
    } finally {
        recording.stop()
    }
}
const load = file => JSON.parse(readFileSync(file === '-' ? 0 : file, 'utf8'))
if (opts.load && (opts.stdin || opts.trace || opts.ask || opts.move || opts.at || opts.measure !== undefined))
    throw new Error('a retained capture cannot be run')
const data = opts.load ? load(opts.load) : capture()
const prior = opts.compare ? load(opts.compare) : null
const isDiff = query => /^diff(?:\s|$)/.test(query)
if (prior && !queries.some(isDiff)) queries.push('diff')
if (opts.json) {
    if (queries.length && (queries.length !== 1 || !isDiff(queries[0]))) throw new Error('--json expects a capture or a single diff')
    console.log(JSON.stringify(queries.length ? difference(data, queries[0].trim().split(/\s+/).slice(1), prior) : data))
} else {
    if (!queries.length && data.path) console.log(inspectCapture(replayPath(data), data.path.query))
    else if (!queries.length && !data.measurements) queries.push('')
    for (const query of queries) console.log(inspectCapture(data, query, prior))
    if (data.measurements && (!queries.length || queries.some(q => !isDiff(q)))) {
        for (const { after, time, values } of data.measurements) {
            const readings = Object.entries(values).map(([name, value]) => name + ' = ' + value)
            console.log(after + ' @ ' + time + ' ms · ' + readings.join('   '))
        }
    }
    if (data.observation && queries.some(q => !isDiff(q))) {
        const { subjects, positions, time } = data.observation
        console.log('World at ' + time + ' ms · ' + (positions ? subjects.map((s, i) => s + ' [' + positions[i] + ']').join('   ') : 'unavailable'))
    }
}
