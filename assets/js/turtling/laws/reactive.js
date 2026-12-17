import { asKind, kindOf, sameValue } from '../mafs/tower.js'

const snapshot = value => Array.isArray(value)
    ? asKind(value.map(snapshot), kindOf(value)) : value

const missingSample = Object.assign(new Error('unsampled input'), { blocked: true })
export function unsampled() { throw missingSample }

export function reactiveReading(initial, evaluate) {
    let samples = snapshot(initial.reads.samples)
    const context = new Map()
    const remember = inputs => {
        for (const [origin, name, value] of inputs) {
            if (origin !== 'scope' && origin !== 'constant') continue
            const key = `${origin}:${name}`
            if (!context.has(key)) context.set(key, snapshot(value))
        }
    }
    remember(initial.reads.inputs)
    const bind = (origin, name, provide) => {
        const key = `${origin}:${name}`
        return context.has(key) ? context.get(key) : provide()
    }
    const questionOf = reading => {
        const inputs = snapshot(reading.reads.inputs)
        if (reading.error) inputs.push(['failure', reading.error.name, reading.error.message])
        return inputs
    }
    const { facets = new Map(), scoped = new Map(), inputs } = initial.reads
    const functions = initial.reads.functions
    const staticScoped = [...scoped.entries()].map(([name, value]) => [name, snapshot(value)])
    const current = functions || (staticScoped.length && evaluate.scopedCurrent) ? (seen = new Set()) => {
        if (functions && !evaluate.current(functions)) return false
        if (staticScoped.length && evaluate.scopedCurrent && !evaluate.scopedCurrent(staticScoped)) return false
        return true
    } : null
    const project = !samples.length && inputs.every(([origin, name]) =>
        origin === 'function' || origin === 'scope' || origin === 'constant' ||
        (origin === 'external' && (facets.has(name) || scoped.has(name))))
        ? (pose, domain) => {
            const reading = evaluate(unsampled, bind, name => {
                const input = facets.get(name)
                if (input) return input.read(pose(input.target))
                if (scoped.has(name)) return scoped.get(name)
                return undefined
            }, domain, functions)
            return reading.error ? undefined : reading.value
        } : null
    const projectionInputs = new Set()
    for (const [name, f] of facets) projectionInputs.add(f.target)
    return {
        initial: { question: questionOf(initial), value: initial.value },
        projection: project || projectionInputs.size
            ? { project, current, inputs: projectionInputs, scoped: staticScoped } : null,
        capture: () => {
            let index = 0
            const reading = evaluate(name => {
                const entry = samples[index++]
                return entry?.[0] === name ? entry[1] : unsampled()
            }, bind)
            const absent = reading.reads.inputs.some(input =>
                (input[0] === 'external' && input[3] == null) ||
                ((input[0] === 'scope' || input[0] === 'constant') && input[2] == null))
            if (!absent && reading.error === missingSample) return null
            const domain = ['TowerRefusal', 'DomainRefusal'].includes(reading.error?.name)
            if (absent || (reading.error && !domain)) {
                throw reading.error ?? new Error('a driven input has no current value')
            }
            return questionOf(reading)
        },
        compute: () => {
            const reading = evaluate(null, bind)
            remember(reading.reads.inputs)
            samples = snapshot(reading.reads.samples)
            return { question: questionOf(reading), value: reading.value, error: reading.error }
        },
    }
}

export function sameFactorValues(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) if (!sameValue(a[i], b[i])) return false
    return true
}
