import { isDeepStrictEqual } from 'node:util'
import { walk } from './walk.mjs'
import { at } from './harness.mjs'
import { readingPlan } from '../../../assets/js/turtling/laws/reading_plan.js'
import { readConfiguration } from '../../../assets/js/turtling/passage_reading.js'
import { frameWorldTransform } from '../../../assets/js/turtling/scheduler.js'
import { resolveBeing } from '../../../assets/js/turtling/focus.js'
import { boundaryBetween } from '../../../assets/js/turtling/mafs/tower.js'
import { evaluateCandidate } from '../../../assets/js/turtling/detached_eval.js'

const clean = value => Array.isArray(value) ? value.map(clean) : typeof value === 'number' && Object.is(value, -0) ? 0 : value

function locate(world, ref) {
    if (typeof ref !== 'string' || !ref) throw new Error('expected a frame name or address')
    const key = ref.includes('/') && !ref.startsWith('host/') ? 'host/' + ref : ref
    return resolveBeing({ scheduler: world.s }, key)
}

function toPose(spec, frame, time) {
    if (spec === 'actual') return frameWorldTransform(frame, time)
    if (Array.isArray(spec)) {
        const [x = 0, y = 0, z = 0] = spec
        return { ...at(x, y), position: [x, y, z] }
    }
    if (!spec || typeof spec !== 'object') throw new Error(`invalid supplied pose: ${JSON.stringify(spec)}`)
    const position = Array.isArray(spec.position) ? [...spec.position] : [spec.x ?? 0, spec.y ?? 0, spec.z ?? 0]
    if (position.length === 2) position.push(0)
    return { ...spec, position, rotation: { ...(spec.rotation ?? at(0, 0).rotation) } }
}

function leavesOf(row, seen = new Set()) {
    if (!row || seen.has(row)) return []
    seen.add(row)
    if (row.upstream) return row.upstream.flatMap(input => leavesOf(input, seen))
    return [row.target.address.replace(/^host\//, '')]
}
const formOf = (form, name) => typeof form === 'string' ? { name, source: form } : { name, ...form }
export const variantsOf = variants => Array.isArray(variants)
    ? variants.map((form, index) => formOf(form, `variant-${index + 1}`))
    : Object.entries(variants ?? {}).map(([name, form]) => formOf(form, name))

function inspect(source) {
    return [false, true].map(terms => {
        const result = evaluateCandidate(source, { witness: { terms } })
        return result.status === 'ready' ? result.terminalPose.position : result.error ?? result.reason
    })
}
function failSetup(name, { errors }, t) {
    const detail = errors.length
        ? errors.map(e => (e.span?.line ? `line ${e.span.line}: ${e.message}` : e.message)).join('; ')
        : `did not settle at t=${t}`
    const error = new Error(`setup failed for ${name}: ${detail}`)
    error.code = 'READING_SETUP_FAILED'
    error.errors = errors
    throw error
}
export function runReadingQuestions(form, questions, options = {}) {
    const spec = formOf(form, 'form')
    if (!spec.source || !Array.isArray(questions) || !questions.length) throw new Error('form source and non-empty questions are required')
    const world = walk(spec.source, {
        ...options,
        ...(spec.options ?? {}),
        onSetupFail: (result, t) => failSetup(spec.name, result, t),
    })
    const inspection = options.inspect ? inspect(spec.source) : null
    const state = { time: 0, lastPlan: null, lastRegions: new Map() }
    const observations = questions.map((question, index) => {
        const name = question.name ?? `question-${index + 1}`
        if (!Array.isArray(question?.targets) || !question.targets.length) throw new Error(`${name}: targets required`)
        const time = question.time ?? state.time
        if (!Number.isFinite(time) || time < state.time) throw new Error(`${name}: time must be non-decreasing`)
        if (time !== state.time) { world.advance(time); state.time = time }
        const supplied = new Map(), suppliedPositions = {}
        for (const [key, value] of Object.entries(question.supplied ?? {})) {
            const frame = locate(world, key)
            if (!frame) throw new Error(`${name}: missing or ambiguous input ${key}`)
            const pose = toPose(value, frame, time)
            supplied.set(frame, pose)
            suppliedPositions[key] = clean(pose.position)
        }
        const memberNames = question.members ?? Object.keys(question.supplied ?? {})
        const members = memberNames.map(key => {
            const frame = locate(world, key)
            if (!frame) throw new Error(`${name}: missing or ambiguous member ${key}`)
            return frame
        })
        const targets = question.targets.map(key => ({ name: key, frame: locate(world, key) }))
        const planMode = question.plan ?? 'fresh'
        if (!['fresh', 'previous'].includes(planMode)) throw new Error(`${name}: invalid plan mode`)
        const plan = planMode === 'previous'
            ? state.lastPlan
            : (state.lastPlan = readingPlan(members, targets.flatMap(t => t.frame ?? []), world.s, time))
        if (!plan) throw new Error(`${name}: no previous plan`)
        const revision = () => [world.s.motionRevision, world.s.laws.version, world.s.readouts.generation]
        const before = revision()
        const original = new Map([...supplied].map(([frame, pose]) => [frame, structuredClone(pose)]))
        const first = readConfiguration(plan, supplied)
        const second = readConfiguration(plan, supplied)
        const stable = {
            ...(inspection && { inspection: Array.isArray(inspection[0]) && isDeepStrictEqual(...inspection) }),
            repeat: isDeepStrictEqual(first, second),
            supplied: original.size === supplied.size && [...original].every(([key, pose]) =>
                isDeepStrictEqual(pose, structuredClone(supplied.get(key)))),
            world: isDeepStrictEqual(revision(), before),
        }
        const rows = new Map(plan.map(row => [row.target, row]))
        const out = { answers: {}, denied: {}, boundary: {}, current: {}, leaves: {}, actual: {} }
        for (const target of targets) {
            const value = target.frame ? first.poses.get(target.frame) : null
            const row = target.frame ? rows.get(target.frame) ?? null : null
            const isDenied = target.frame ? first.denied.has(target.frame) : null
            out.answers[target.name] = value == null ? null : clean(Array.isArray(value.position) ? value.position : value)
            out.denied[target.name] = isDenied
            if (value == null || isDenied) {
                out.boundary[target.name] = 'absent'
            } else {
                const region = value.region ?? null
                out.boundary[target.name] = state.lastRegions.has(target.name)
                    ? boundaryBetween(state.lastRegions.get(target.name), region)
                    : null
                state.lastRegions.set(target.name, region)
            }
            out.current[target.name] = row?.current?.() ?? null
            out.leaves[target.name] = [...new Set(leavesOf(row))].sort()
            out.actual[target.name] = target.frame ? clean(frameWorldTransform(target.frame, time).position) : null
        }
        return {
            question: { name, time: state.time, supplied: question.supplied ?? {}, members: [...memberNames], targets: [...question.targets], plan: planMode },
            supplied: suppliedPositions, ...out, stable, ...(inspection && { inspection }),
        }
    })
    return { name: spec.name, source: spec.source, observations }
}

const comparable = ({ question, ...facts }) => facts
const valid = o => Object.values(o.stable).every(Boolean) &&
    o.question.targets.every(name => o.actual[name] != null && (o.current[name] != null || o.answers[name] != null))

export function compareReadingForms({ baseline, variants, questions, options = {} }) {
    const baseForm = formOf(baseline, 'baseline'), forms = variantsOf(variants)
    if (!baseForm.source || !forms.length) throw new Error('baseline and at least one variant are required')
    const baselineRun = runReadingQuestions(baseForm, questions, options)
    const variantRuns = forms.map(form => runReadingQuestions(form, questions, options))
    const diagnostics = []
    forms.forEach((form, index) => {
        const observations = variantRuns[index].observations
        const atIndex = baselineRun.observations.findIndex((observation, i) => !valid(observation) ||
            !valid(observations[i]) || !isDeepStrictEqual(comparable(observation), comparable(observations[i])))
        if (atIndex < 0) return
        const base = comparable(baselineRun.observations[atIndex]), other = comparable(observations[atIndex])
        diagnostics.push({
            index: atIndex, form: form.name, source: form.source, baselineSource: baseForm.source,
            question: baselineRun.observations[atIndex].question,
            answers: { baseline: base.answers, variant: other.answers }, baseline: base, variant: other,
            differing: Object.keys(base).filter(key => !isDeepStrictEqual(base[key], other[key])),
        })
    })
    diagnostics.sort((a, b) => a.index - b.index)
    return { ok: !diagnostics.length, baseline: baselineRun, variants: variantRuns, diagnostic: diagnostics[0] ?? null, diagnostics }
}

const roundPt = (p, digits = 6) => p.map(x => {
    const n = Number(x.toFixed(digits))
    return Object.is(n, -0) ? 0 : n
})

export function runPassageSummary(form, { trace = 'ink', times = [1000], options = {} } = {}) {
    const spec = formOf(form, 'form')
    if (!spec.source) throw new Error('form source is required')
    const world = walk(spec.source, { ...options, ...(spec.options ?? {}) })
    for (const t of times) world.advance(t)
    const runs = world.s.readScalar(trace)?.value?.runs
    const present = Array.isArray(runs)
    return {
        name: spec.name,
        source: spec.source,
        present,
        runCount: present ? runs.length : null,
        endpoints: present ? runs.map(run => [roundPt(run[0]), roundPt(run.at(-1))]) : null,
    }
}

export function comparePassageForms({ baseline, variants, trace = 'ink', times = [1000], options = {} }) {
    const baseForm = formOf(baseline, 'baseline'), forms = variantsOf(variants)
    if (!baseForm.source || !forms.length) throw new Error('baseline and at least one variant are required')
    const baseSummary = runPassageSummary(baseForm, { trace, times, options })
    const variantSummaries = forms.map(form => runPassageSummary(form, { trace, times, options }))
    const diagnostics = []
    variantSummaries.forEach(summary => {
        if (baseSummary.present && summary.present &&
            baseSummary.runCount === summary.runCount &&
            isDeepStrictEqual(baseSummary.endpoints, summary.endpoints)) return
        diagnostics.push({
            form: summary.name,
            baseline: { present: baseSummary.present, runCount: baseSummary.runCount, endpoints: baseSummary.endpoints },
            variant: { present: summary.present, runCount: summary.runCount, endpoints: summary.endpoints },
            baselineSource: baseForm.source,
            source: summary.source,
        })
    })
    return { ok: !diagnostics.length, baseline: baseSummary, variants: variantSummaries, diagnostic: diagnostics[0] ?? null, diagnostics }
}

export function readingSeed(expression, xs = [8, -4, 8], start = xs[0]) {
    const image = name => expression.replace(/\bx\b/g, name + '.x')
    const point = expr => `let Q=(${expr},3,0)`
    const form = body => `let M\nas M do\n  jmpto (${start},1,0)\nend\n${body}`
    const questions = xs.map((x, i) => ({ name: `${i + 1}: x=${x}`, supplied: { M: [x, 1] }, targets: ['Q'] }))
    return { image, point, form, questions }
}

export function readingTransformationExperiment(expression = 'x/2', xs, start) {
    const { image, point, form, questions } = readingSeed(expression, xs, start)
    return {
        name: expression, questions,
        baseline: form(point(image('M'))),
        variants: {
            named: form(`let h=${image('M')}\n${point('h')}`),
            function: form(`fn image(x) ${expression}\n${point('image(M.x)')}`),
            subject: form(`fn image(p) ${image('p')}\n${point('image(M)')}`),
            alias: form(`let pilot=M\n${point(image('pilot'))}`),
            inherited: form(`let pilot=M\nlet holder\nas holder do\n  ${point(image('pilot'))}\nend`),
        },
    }
}
export function formatDiagnostic(diagnostic) {
    if (!diagnostic) return 'no divergence'
    const { form, question, differing, baseline, variant, baselineSource, source } = diagnostic
    return [
        `divergence in ${form} at ${question.name}`,
        `differing: ${differing.join(', ') || 'neither form gave a stable, complete reading'}`,
        `question: ${JSON.stringify(question)}`,
        `baseline: ${JSON.stringify(baseline)}`,
        `variant:  ${JSON.stringify(variant)}`,
        '--- baseline source ---', baselineSource, '--- variant source ---', source,
    ].join('\n')
}
