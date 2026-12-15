import { asKind, kindOf } from '../mafs/tower.js'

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
    const { facets = new Map(), inputs } = initial.reads
    const functions = initial.reads.functions
    const current = functions && (() => evaluate.current(functions))
    const project = !samples.length && inputs.every(([origin, name]) =>
        origin === 'function' || origin === 'scope' || origin === 'constant' || (origin === 'external' && facets.has(name)))
        ? (pose, domain) => {
            const reading = evaluate(unsampled, bind, name => {
                const input = facets.get(name)
                return input && input.read(pose(input.target))
            }, domain, functions)
            return reading.error ? undefined : reading.value
        } : null
    return {
        initial: { question: questionOf(initial), value: initial.value },
        projection: project && { project, current, inputs: new Set(Array.from(facets.values(), f => f.target)) },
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
