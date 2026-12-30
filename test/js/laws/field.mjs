import { Parser } from '../../../assets/js/turtling/mafs/parse.js'
import { Evaluator } from '../../../assets/js/turtling/mafs/evaluate.js'
import { readsDeferred } from '../../../assets/js/turtling/expressions.js'
import { finite3 } from '../../../assets/js/turtling/laws/vec3.js'

export function field(body, parameters = {}) {
    const parser = new Parser(), evaluator = new Evaluator()
    parser.defineFunction('wind(x,y,z)', body, parameters)
    evaluator.userFunctions = parser.userspace
    const tree = parser.parse('wind(x,y,z)')
    if (readsDeferred(tree, evaluator, {})) throw new Error('a field sample cannot draw randomness')
    return ([x,y,z]) => {
        const result = evaluator.run(tree, { x,y,z }).map(Number)
        if (!finite3(result)) throw new RangeError('outside the field domain')
        return result
    }
}

export const lorenzField = field('[s*(y-x), x*(r-z)-y, x*y-b*z]', { s: 10, r: 28, b: 8/3 })
export const oscillatorField = field('[y,-x,0]')
