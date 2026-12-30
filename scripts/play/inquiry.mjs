import { study, at, fibre, compareRules, graph, exclusions, excludedCount } from '../../test/js/laws/inquiry.mjs'
import { intersectSections, guideSection } from '../../assets/js/turtling/laws/section.js'
import { line } from '../../assets/js/turtling/laws/meet.js'
import { finiteScalar, readNumber } from '../../assets/js/turtling/mafs/number.js'

function set(values, count) {
    if (count === Infinity) return 'ℝ'
    if (!values) return count == null ? 'unresolved' : `${count} real input${count === 1 ? '' : 's'} (names unresolved)`
    return values.length ? `{${values.join(', ')}}` : '∅'
}

function solutions(result) {
    if (result.kind === 'family') return result.except?.length === 0 ? 'ℝ' : `ℝ except ${set(result.except,result.exceptCount)}`
    return set(result.inputs,result.count)
}

function describe(result) {
    if (result.kind === 'hole') return `undefined (extension ${result.extension})`
    return result.value ?? result.kind
}

function compare(left, right, x, y) {
    const a = study(left), b = study(right)
    for (const [expr,form] of [[left,a],[right,b]]) {
        console.log(`\n${expr}`)
        console.log(`  Excluded inputs: ${set(exclusions(form),excludedCount(form))}`)
        console.log(`  At ${x}: ${describe(at(form,x))}`)
        console.log(`  Inputs giving ${y}: ${solutions(fibre(form,y))}`)
    }
    const result = compareRules(a,b)
    const verdict = answer => answer == null ? 'unresolved' : answer ? 'yes' : 'no'
    console.log(`\nSame rational function? ${verdict(result.identical)}`)
    console.log(`Same domain? ${verdict(result.sameDomain)}`)
    console.log(`Same partial function? ${verdict(result.samePartial)}`)
    console.log(`Where do they agree? ${solutions(result.agree)}`)
    if (result.witness) console.log(`Different domains at x = ${result.witness}`)
}

function garden() {
    compare('(x^2-1)/(x-1)','x+1',1,2)
    compare('x/x','(x*x)/(x*x)',0,1)
    compare('sin(x)+1/x','1/x',2,1)
    const folded = study('1/((4*x*(1-x)-0.5)^2)')
    const side = folded.restriction.rank
    console.log('\nFold a punctured rule over 0..1: 1/((4*x*(1-x)-0.5)^2)')
    console.log(`  Exact names of excluded inputs: ${set(exclusions(folded))}`)
    console.log(`  Distinct roots of this denominator inside: ${side(0)-side(1)}`)

    const square = graph(study('x^2'))
    const possible = intersectSections([square],[line([0,4,0],[1,0,0])])
    console.log('\nx² = 4: choose without changing the relationship')
    for (const x of [-1,0,1]) {
        const choice = guideSection(possible,[x,4,0])
        console.log(`  Guide at ${x}: ${choice.at?.[0] ?? choice.kind}`)
    }
}

const DECIMAL = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/
const parseScalar = text => {
    const trimmed = String(text ?? '').trim()
    if (!DECIMAL.test(trimmed)) return NaN
    const value = readNumber(trimmed.startsWith('+') ? trimmed.slice(1) : trimmed)
    return finiteScalar(value) ? value : NaN
}

const [left,right,x = '1',y = '2'] = process.argv.slice(2)
try {
    if (!left) garden()
    else {
        const parsedX = parseScalar(x), parsedY = parseScalar(y)
        if (right && finiteScalar(parsedX) && finiteScalar(parsedY)) compare(left,right,parsedX,parsedY)
        else throw new Error("Usage: node scripts/play/inquiry.mjs 'expression in x' 'other expression' [input] [output]")
    }
} catch (error) {
    console.error(error.message)
    process.exitCode = 1
}
