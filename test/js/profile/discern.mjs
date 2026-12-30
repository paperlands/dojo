function fact(value) {
    if (value === null || typeof value === 'boolean' || typeof value === 'string' || Number.isFinite(value)) {
        return JSON.stringify(value)
    }
    if (Array.isArray(value)) return '[' + Array.from(value, fact).join(',') + ']'
    if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
        return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + fact(value[k])).join(',') + '}'
    }
    throw new TypeError('Expected a finite JSON observation')
}

function prepare(rows, given, ask) {
    if (!rows.length) throw new Error('no observations')
    const keys = Object.keys(rows[0].seen)
    const questions = Object.keys(rows[0].answers)
    if (!questions.includes(ask)) throw new Error('choose a question: ' + questions.join(', '))
    if (given.includes(ask)) throw new Error('do not supply the answer as evidence')
    for (const key of given) if (!keys.includes(key)) throw new Error('choose evidence: ' + keys.join(', '))
    const facts = rows.map(row => {
        const read = (values, key) => Object.hasOwn(row.unavailable ?? {}, key) ? undefined : fact(values[key])
        const seen = Object.fromEntries(keys.map(key => [key, read(row.seen, key)]))
        return { row, seen, answer: read(row.answers, ask) }
    })
    return { facts, ask, keys: keys.filter(k => k !== ask && !given.includes(k)) }
}

function compare({ facts, ask, keys }, given, losses) {
    const unavailable = [], required = [ask, ...given]
    const rows = facts.filter(({ row }) => {
        const missing = required.find(key => Object.hasOwn(row.unavailable ?? {}, key))
        if (missing === undefined) return true
        unavailable.push({ label: row.label, reason: row.unavailable[missing] })
        return false
    })
    const unused = keys.filter(k => !given.includes(k))
    const additions = new Set(unused)
    let pairs = 0, conflicts = 0, witness = null
    for (const [i, right] of rows.entries()) {
        for (let j = 0; j < i; j++) {
            const left = rows[j]
            if (!given.every(k => left.seen[k] === right.seen[k])) continue
            pairs++
            if (left.answer === right.answer) continue
            conflicts++
            witness ??= [left, right].map(({ row: { label, answers, seen, note } }) => ({
                label, answer: answers[ask], seen, ...(note == null ? {} : { note }),
            }))
            for (const key of unused) {
                const missing = left.seen[key] === undefined || right.seen[key] === undefined
                if (missing && losses) losses[key]++
                if (missing || left.seen[key] === right.seen[key]) additions.delete(key)
            }
        }
    }
    return { given, ask, observations: rows.length, pairs, conflicts, witness, unavailable,
        additions: conflicts ? [...additions] : [] }
}

export function discern(rows, given, ask) {
    return compare(prepare(rows, given, ask), given)
}

export function differentiate(rows, given, ask) {
    const study = prepare(rows, given, ask)
    const losses = Object.fromEntries(study.keys.map(k => [k, 0]))
    const parent = compare(study, given, losses)
    const choices = study.keys.map(key => {
        const child = compare(study, [...given, key])
        const lost = losses[key]
        return { key, ...child, lost, separated: parent.conflicts - child.conflicts - lost }
    })
    return { ...parent, choices }
}
