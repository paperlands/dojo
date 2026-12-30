import { tagTuple } from './value.js'

const empty = new Set()
const numeric = {
    required: kind => kind === 'side',
    admit(args, domain) {
        if (args.some(Number.isNaN)) domain.push('side', null)
    },
}

export const numericDomain = parts => new Projection(numeric, parts)
export const projectionDomain = options => new Projection(options, options?.parts)

export function projectedPosition(domain, position) {
    const region = []
    for (const [kind, value] of domain.cells) {
        if (kind === 'side' && value === null) return null
        region.push(kind, value)
    }
    return { position, region: region.length ? region : null }
}

class Projection {
    #cells
    #parts
    #policy

    constructor(policy, parts) {
        this.#policy = policy
        this.#parts = parts
        this.operation = policy?.operation
    }

    get cells() { return this.#cells ?? empty }

    push(...entries) {
        this.#cells ??= new Set()
        for (let i = 0; i < entries.length; i += 2) this.#cells.add([entries[i], entries[i+1]])
    }

    include(source, filter) {
        if (!source) return
        for (const cell of source) {
            if (filter && !filter(cell[0])) continue
            this.#cells ??= new Set()
            this.#cells.add(cell)
        }
    }

    lanes(count, evaluate, kind) {
        const items = tagTuple(new Array(count), kind)
        const outer = this.#cells
        let list
        try {
            for (let i = 0; i < count; i++) {
                this.#cells = undefined
                items[i] = evaluate(i)
                if (this.#cells) {
                    list ??= []
                    list[i] = this.#cells
                }
            }
        } finally { this.#cells = outer }
        if (list) {
            this.#parts ??= new WeakMap()
            this.#parts.set(items, list)
        }
        return items
    }

    #collect(value, count, filter) {
        const list = this.#parts?.get(value)
        if (list) for (let i = 0; i < Math.min(list.length, count); i++) this.include(list[i], filter)
    }

    consume(args, count = Infinity) {
        if (this.#parts) for (const arg of args) this.#collect(arg, count)
    }

    require(value, count = Infinity) {
        this.#collect(value, count, this.#policy?.required)
    }

    arguments(children, read) {
        const args = this.lanes(children.length, i => read(children[i]))
        this.require(args)
        this.#policy?.admit?.(args, this)
        return args
    }

    tuple(ast, read) {
        return this.lanes(ast.children.length, i => read(ast.children[i]), ast.type)
    }

    select(value, index) {
        this.include(this.#parts?.get(value)?.[index])
        return value?.[index]
    }

    carry(from, to) {
        const list = this.#parts?.get(from)
        if (list && to && to !== from) this.#parts.set(to, list)
    }
}
