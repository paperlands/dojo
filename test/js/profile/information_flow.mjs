import { startHandTrace } from '../../../assets/js/turtling/profile/hand_trace.js'
import { createInformationFlow, writeFlow } from '../../../assets/js/turtling/profile/information_flow.js'
import { evaluateCandidate } from '../../../assets/js/turtling/detached_eval.js'
import { termInspection } from '../../../assets/js/editor/term-focus.js'
import { gesture } from './scrub_gesture.mjs'

function scrub(turns, mode) {
    const clock = () => 0
    const trace = startHandTrace(null, clock, 8, createInformationFlow)
    const hand = gesture(turns, mode, clock)
    try {
        for (const angle of [39, 40, 41, 40]) hand.sample(angle)
        return { mode, ...trace.read() }
    } finally {
        hand.dispose()
        trace.stop()
    }
}

function describe({ mode, rows }) {
    return rows.map(({ flow, ticks, id, omittedEvents }) => {
        const records = flow.filter(e => e.stage === 'record')
        const offer = flow.find(e => e.stage === 'offer')
        const answer = flow.find(e => e.stage.endsWith('answer'))
        const view = flow.find(e => e.stage === 'project' || e.stage === 'reuse-view')
        return {
            mode, step: ['first', 'new', 'new', 'return'][id - 1], ticks,
            recorded: records.map(e => '#' + e.witness).join(' '),
            rows: records.reduce((n, e) => n + e.rows, 0),
            offered: offer?.witness, accepted: answer?.witness, series: answer?.series,
            inspected: flow.reduce((n, e) => n + (e.inspected ?? 0), 0),
            lens: view?.lens, omitted: omittedEvents ?? 0,
        }
    })
}

function show({ links, stage, witness, kind, origin, ...summary }) {
    console.log(summary)
    console.table(links)
}

const args = process.argv.slice(2)
const json = args.includes('--json')
if (args.includes('--stdin')) {
    process.stdin.setEncoding('utf8')
    let source = ''
    for await (const chunk of process.stdin) source += chunk
    const result = evaluateCandidate(source, termInspection)
    if (result.status !== 'ready' || !result.witness) {
        console.error('No complete recording:', result.reason ?? result.status)
        process.exitCode = 1
    } else {
        const flow = writeFlow(result.witness)
        if (json) console.log(JSON.stringify(flow))
        else show(flow)
    }
} else {
    const turns = Number(args.find(arg => arg !== '--json') ?? 500)
    if (!Number.isInteger(turns) || turns < 2 || turns > 500) throw new RangeError('Expected 2–500 turns')
    const runs = ['mounted', 'replay'].map(mode => scrub(turns, mode))
    if (json) console.log(JSON.stringify({ turns, runs }))
    else {
        console.log('Witness, series and lens IDs are local to each mode. Replay withholds the preview witness.')
        console.table(runs.flatMap(describe))
        console.log('Second edit: writes → readers by source line. First pair by sighting sequence.')
        show(runs[0].rows[1].flow.find(e => e.stage === 'record'))
    }
}
