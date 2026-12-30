export const isBeing = value => value != null && typeof value === 'object' &&
    typeof value.id === 'number' && value.transform != null && value.children != null &&
    value.installation !== true

class Reversed {
    #subject
    constructor(subject) {
        this.#subject = subject
        Object.freeze(this)
    }
    get subject() { return this.#subject }
    toString() { return '-' + this.#subject.name }
}

export const isReversed = value => value instanceof Reversed
export const referent = value => isReversed(value) ? value.subject : isBeing(value) ? value : null

const pair = Object.freeze(['addend', 'addend'])
const action = Object.freeze(['point', 'image', 'point', 'point'])
const unary = new Map([
    ['-', Object.freeze(['reference'])], ['inverse', Object.freeze(['point'])],
])
const operands = new Map([
    ['+', pair], ['-', pair], ['*', Object.freeze(['point', 'point'])],
    ['act', action], ['flip', action], ['cast', action],
])

export const rolesFor = (op, arity) => (arity === 1 ? unary : operands).get(op)

export function installReferences(tower) {
    tower.kind('being', isBeing)
    tower.kind('bearing', isReversed)
    const reversed = new WeakMap()
    tower.define('-', ['being'], subject => {
        if (!reversed.has(subject)) reversed.set(subject, new Reversed(subject))
        return reversed.get(subject)
    })
    tower.define('-', ['bearing'], referent)
    return tower
}
