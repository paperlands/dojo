import { readFileSync } from 'node:fs'
import { compareReadingForms, formatDiagnostic, readingTransformationExperiment } from '../../test/js/laws/reading_transformations.mjs'
import { exploration, explore } from '../../test/js/laws/reading_exploration.mjs'

const KNOWN_FLAGS = new Set(['--explore', '--help', '--example', '--json'])

function parseArgs(argv) {
    const flags = new Set()
    const args = []
    let start
    for (const arg of argv) {
        if (arg.startsWith('--start=')) {
            const raw = arg.slice('--start='.length)
            const value = Number(raw)
            if (!raw.trim() || !Number.isFinite(value)) throw new Error(`invalid --start value: ${raw}`)
            start = value
        } else if (arg.startsWith('--')) {
            if (!KNOWN_FLAGS.has(arg)) throw new Error(`unknown flag: ${arg} (use --start=<number>)`)
            flags.add(arg)
        } else {
            args.push(arg)
        }
    }
    return { flags, args, start }
}

function experiment(args, search, start) {
    if (args.length === 1 && args[0] === '-') return JSON.parse(readFileSync(0, 'utf8'))
    const [expression = 'x/2', ...values] = args
    const xs = values.map(Number)
    if (!/\bx\b/.test(expression) || /[\r\n]/.test(expression) || !xs.every(Number.isFinite))
        throw new Error('expected one expression in x followed by finite numbers')
    const generate = search ? exploration : readingTransformationExperiment
    return generate(expression, xs.length ? xs : undefined, start)
}

function main() {
    const { flags, args, start } = parseArgs(process.argv.slice(2))
    const search = flags.has('--explore')
    if (flags.has('--help')) {
        console.log(`node scripts/play/readings.mjs ['x^2-3*x' 8 -4 8] [--start=<x>] [--example | --json]
node scripts/play/readings.mjs --explore 'mod(x,1)' -0.3 0 0.7
--start=<x> sets initial M.x independently of question order (default: first x).
--explore tries all one- and two-step rewrites and shrinks a disagreement.
node scripts/play/readings.mjs - < experiment.json
--example prints the input programs and questions. --json prints the results.`)
        return
    }
    const spec = experiment(args, search, start)
    if (flags.has('--example')) return console.log(JSON.stringify(spec, null, 2))
    const result = search ? explore(spec) : compareReadingForms(spec)
    if (!result.ok) process.exitCode = 1
    if (flags.has('--json')) return console.log(JSON.stringify(result, null, 2))
    if (!result.ok) {
        console.error(formatDiagnostic(result.diagnostic))
        if (result.witness) console.error('Replay with readings.mjs - :\n' + JSON.stringify(result.witness))
        return
    }
    if (search) return console.log(`Agree: ${result.count} variants × ${result.questions} questions`)
    console.log('Agree:', [result.baseline, ...result.variants].map(form => form.name).join(', '))
    for (const { question, answers, denied, current, leaves } of result.baseline.observations) {
        for (const target of question.targets) {
            const status = [denied[target] && 'denied', current[target] === false && 'stale'].filter(Boolean)
            const value = answers[target] == null ? 'unavailable' : JSON.stringify(answers[target])
            console.log(`${question.name} → ${target} = ${value} via ${leaves[target].join(', ')} ${status.join(', ')}`.trim())
        }
    }
}

try { main() }
catch (error) {
    console.error(error.message)
    if (error?.code === 'READING_SETUP_FAILED') {
        console.error('Setup failed before queries ran (not a denied query). Pass --start=<x> with a valid initial x.')
    }
    process.exitCode = 2
}
