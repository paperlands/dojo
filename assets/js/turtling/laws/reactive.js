import { mapTuple, sameValue } from '../mafs/value.js'
import { projectionOfReading } from './use.js'

const snapshot = value => Array.isArray(value)
    ? mapTuple(value, snapshot) : value

const missingSample = Object.assign(new Error('unsampled input'), { blocked: true })
export function unsampled() { throw missingSample }

function contextOf(inputs) {
    const context = new Map()
    const remember = inputs => {
        for (const [origin, name, value] of inputs) {
            if (origin !== 'scope' && origin !== 'constant') continue
            const key = `${origin}:${name}`
            if (!context.has(key)) context.set(key, snapshot(value))
        }
    }
    remember(inputs)
    const bind = (origin, name, provide) => {
        const key = `${origin}:${name}`
        return context.has(key) ? context.get(key) : provide()
    }
    return { bind, remember }
}


export function reactiveReading(initial, evaluate, interpret = value => value) {
    let samples = snapshot(initial.reads.samples)
    const { bind, remember } = contextOf(initial.reads.inputs)
    const questionOf = reading => {
        const inputs = snapshot(reading.reads.inputs)
        if (reading.error) inputs.push(['failure', reading.error.name, reading.error.message])
        return inputs
    }
    return {
        initial: { question: questionOf(initial), value: interpret(initial.value) },
        projection: projectionOfReading(initial, evaluate.mathEvaluator, interpret),
        bound: evaluate.bound,
        capture: (_, renewal) => {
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
            if (renewal) renewal.projection = projectionOfReading(reading, evaluate.mathEvaluator, interpret)
            return questionOf(reading)
        },
        compute: () => {
            const reading = evaluate(null, bind)
            remember(reading.reads.inputs)
            samples = snapshot(reading.reads.samples)
            return { question: questionOf(reading), value: interpret(reading.value), error: reading.error }
        },
    }
}

export function sameFactorValues(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) if (!sameValue(a[i], b[i])) return false
    return true
}
