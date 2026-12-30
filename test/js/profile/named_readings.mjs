export const glimpses = Object.freeze({ early: 2, dawn: 3, late: 8, dusk: 9 })
const position = value => Number.isInteger(value) && value >= 0 && value <= 12
const fields = ['id', 'name', 'op', 'left', 'right']

export function namedReadings(recipes) {
    if (!Array.isArray(recipes) || recipes.length > 64) throw Error('Use at most 64 readings.')
    const names = new Set(), nodes = new Map(), shapes = new Map()
    for (const recipe of recipes) {
        if (!recipe || Object.getPrototypeOf(recipe) !== Object.prototype || Object.keys(recipe).some(k => !fields.includes(k))) {
            throw Error('Each reading needs an ID, a name and two inputs.')
        }
        const { id, op = '==', left, right } = recipe
        if (typeof id !== 'string' || !/^r[1-9]\d{0,8}$/.test(id) || nodes.has(id)) throw Error('Expected a fresh reading ID like r1.')
        const name = typeof recipe.name === 'string' && recipe.name.trim().normalize()
        if (!name || [...name].length > 64 || /[\p{Cc}\p{Cf}]/u.test(name)) throw Error('Use 1–64 visible characters for the name.')
        if (names.has(name)) throw Error('That reading already has a name here. Choose another.')
        names.add(name)
        if (!['==', '!=', 'and'].includes(op)) throw Error('Compare with ==, != or and.')
        const a = nodes.get(left), b = nodes.get(right)
        if (!(a && b) && !(position(left) && position(right))) throw Error('Choose two steps (0–12) or two earlier readings.')
        if (op === 'and' && !a) throw Error('Use and with two yes/no readings.')
        const steps = new Set(a ? [...a.steps, ...b.steps] : [left, right])
        const dependencies = new Set(a ? [id, ...a.dependencies, ...b.dependencies] : [id])
        const operands = a ? [a.shape, b.shape] : ['s' + left, 's' + right]
        const test = (op === 'and' ? 'both' : 'compare') + ':' + operands.sort().join(':')
        const form = op + test
        if (!shapes.has(form)) shapes.set(form, shapes.size)
        nodes.set(id, { recipe: Object.freeze({ id, name, op, left, right }), dependencies, test,
            shape: shapes.get(form), steps: Object.freeze([...steps].sort((x, y) => x - y)) })
    }

    function allowed(id, ask) {
        if (id === ask) return false
        const target = nodes.get(ask), node = nodes.get(id)
        if (!target || !node) return true
        for (const key of node.dependencies) if (nodes.get(key).test === target.test) return false
        return true
    }

    function apply(row, { ask = 'faithful', hidden = [] } = {}) {
        const seen = { ...row.seen }, answers = { ...row.answers }, unavailable = { ...row.unavailable }
        const blocked = new Set(hidden)
        for (const step of blocked) if (!position(step)) throw Error('Hide a step from 0 to 12.')
        for (const [key, step] of Object.entries(glimpses)) {
            if (Object.hasOwn(unavailable, key)) blocked.add(step)
            if (blocked.has(step) && Object.hasOwn(seen, key)) {
                seen[key] = null
                unavailable[key] ??= 'Missing step ' + step
            }
        }
        const values = new Map(), visits = row.record?.visits
        const read = key => position(key) ? visits[key] : values.get(key)
        for (const { recipe, steps } of nodes.values()) {
            const { id, op, left, right } = recipe
            if (Object.hasOwn(seen, id) || Object.hasOwn(answers, id)) throw Error('Reading ID already in use: ' + id)
            const missing = steps.filter(step => blocked.has(step) || !Number.isFinite(visits?.[step]))
            let value = null
            if (!missing.length) {
                const a = read(left), b = read(right)
                value = op === 'and' ? a && b : op === '==' ? a === b : a !== b
            }
            values.set(id, value)
            if (id !== ask && !allowed(id, ask)) continue
            if (missing.length) unavailable[id] = 'Missing step' + (missing.length > 1 ? 's ' : ' ') + missing.join(', ')
            if (id === ask) answers[id] = value
            else seen[id] = value
        }
        return { ...row, seen, answers, unavailable }
    }

    return Object.freeze({
        recipes: Object.freeze([...nodes.values()].map(n => n.recipe)),
        steps: id => nodes.get(id)?.steps,
        depends: (id, other) => nodes.get(id)?.dependencies.has(other) ?? false,
        allowed, apply,
    })
}
