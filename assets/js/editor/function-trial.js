import { compile, lend } from '../turtling/function_experiment.js'

const degrees = Array.from({ length: 361 }, (_, i) => i)
const shares = Array.from({ length: 101 }, (_, i) => i / 100)

function startingCall(model) {
    if (model.params.length !== 1) return null
    const [input] = model.params
    return lend(model, { input, domain: input === 't' ? shares : degrees })
}

export const trialSite = line => /^\s*fn\s+\w+[[(]/.test(line.text)
export function functionTrial(line, selection = null, options = null) {
    if (!trialSite(line)) return null
    try {
        const model = compile(line.text)
        const part = selection
            ? model.termAt(selection.from - line.from, selection.to - line.from)
            : model.terms[0]
        if (!part) return null
        const caller = options?.caller ?? (options ? lend(model, options) : startingCall(model))
        if (!caller) return null
        const from = selection?.from ?? line.from + part.from
        const to = selection?.to ?? line.from + part.to
        const term = Object.freeze({ from, to, text: line.text.slice(from - line.from, to - line.from) })
        return { caller, term, line: line.number, values: caller.ask(model, part) }
    } catch {
        return null
    }
}
