import { getOperator } from './operators.js'

function childText(child, parent, side) {
    const text = printTree(child)
    if (child.type !== 'operator') return text
    const op = getOperator(child.value, 'infix')
    return !parent || !op || op.prec < parent.prec || (op.prec === parent.prec && side !== parent.assoc)
        ? `(${text})` : text
}

export function printTree(node) {
    if (!node) return ''
    const { type, value, children } = node
    if (type === 'operator') {
        const op = getOperator(value, 'infix')
        return childText(children[0], op, 'left') + value + childText(children[1], op, 'right')
    }
    if (type === 'unary_operator') return value + childText(children[0], getOperator(value, 'prefix'), 'right')
    if (type === 'access') return childText(children[0]) + '.' + value
    if (type === 'point') return '(' + children.map(printTree).join(', ') + ')'
    if (type === 'vector' || type === 'function') {
        return (type === 'function' ? value : '') + '[' + children.map(printTree).join(', ') + ']'
    }
    return type === 'string' ? JSON.stringify(value) : String(value)
}
