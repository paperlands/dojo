import { ASTNode } from '../ast.js'

const templates = new Map()
const input = new ASTNode('operand', '$')

export function ruleIn(scope, name) {
    const value = scope && Object.getOwnPropertyDescriptor(scope, name)?.value
    return value instanceof Rule ? value : undefined
}
export class Rule {
    constructor(name, entry, operands = null) {
        this.name = name
        this.entry = entry
        this.operands = operands
        Object.freeze(this)
    }

    static primitive(name) {
        return new Rule(name, [new ASTNode('primitive', name, [input]), ['$']])
    }

    static lift(op, values) {
        const key = op + ':' + values.map(v => v instanceof Rule ? 'f' : 'v').join('')
        let entry = templates.get(key)
        if (!entry) {
            const slots = values.map((_, i) => '$' + i)
            const args = slots.map((slot, i) => values[i] instanceof Rule
                ? new ASTNode('function', slot, [input]) : new ASTNode('operand', slot))
            entry = [new ASTNode('primitive', op, args), ['$', ...slots]]
            templates.set(key, entry)
        }
        return new Rule(op, entry, values)
    }

    bind(args, domain, convert = null) {
        if (!this.operands) return args
        const slots = [...args, ...(convert ? this.operands.map(convert) : this.operands)]
        domain?.carry?.(args, slots)
        return slots
    }
}
