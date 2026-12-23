import { gcd, rational, rationalOfValue, ratioAdd, ratioMul, ratioDiv, ratioNeg, ratioSub, ratioEqual } from './rational.js'

export { accumulate, product, leading, unit, one, zero }
const one = rationalOfValue(1)
const unit = new Map([['', one]])
const coefficientLimit = 1n << 8192n
const zero = rationalOfValue(0)
const two = rationalOfValue(2)

function accumulate(sum, key, value) {
    if (sum.has(key)) value = ratioAdd(sum.get(key), value)
    if (value.numerator >= coefficientLimit || value.numerator <= -coefficientLimit || value.denominator >= coefficientLimit)
        throw new Error('Coefficient limit exceeded')
    if (!value.numerator) sum.delete(key)
    else sum.set(key, value)
}

function product(a, b) {
    const terms = new Map()
    for (const [u, x] of a) for (const [v, y] of b) {
        if (u.length + v.length > 6) throw new Error('Product exceeds degree six')
        accumulate(terms, [...u, ...v].sort().join(''), ratioMul(x, y))
    }
    return terms
}

function leading(terms) {
    let lead = ''
    for (const key of terms.keys()) if (key.length > lead.length || key.length === lead.length && key > lead) lead = key
    return lead
}

function quotient(terms, divisor) {
    const lead = leading(divisor), rest = new Map(terms), out = new Map()
    while (rest.size) {
        const head = leading(rest)
        let key = head
        for (const axis of lead) {
            if (!key.includes(axis)) return null
            key = key.replace(axis, '')
        }
        const q = ratioDiv(rest.get(head), divisor.get(lead))
        accumulate(out, key, q)
        for (const [k, c] of divisor) accumulate(rest, [...k, ...key].sort().join(''), ratioNeg(ratioMul(c, q)))
    }
    return out
}

function primitive(coefficients) {
    let content = 0n
    for (const c of coefficients) {
        if (c) content = gcd(content, c)
        if (content === 1n) break
    }
    if (content > 1n) for (let i = 0; i < coefficients.length; i++) coefficients[i] /= content
    if (coefficients.some(c => c >= coefficientLimit || c <= -coefficientLimit))
        throw new Error('Coefficient limit exceeded')
    return coefficients
}

function integers(terms) {
    if (!terms.size) return []
    let scale = 1n
    for (const c of terms.values()) scale *= c.denominator / gcd(scale, c.denominator)
    const coefficients = Array(leading(terms).length + 1).fill(0n)
    for (const [key,c] of terms) coefficients[key.length] = c.numerator * (scale / c.denominator)
    return primitive(coefficients)
}

function negativeRemainder(a, b) {
    const rest = a.slice(), lead = b.at(-1)
    const magnitude = lead < 0n ? -lead : lead
    while (rest.length >= b.length) {
        const offset = rest.length - b.length
        const factor = lead < 0n ? -rest.at(-1) : rest.at(-1)
        rest.pop()
        for (let i = 0; i < rest.length; i++) {
            rest[i] *= magnitude
            if (i >= offset) rest[i] -= factor * b[i-offset]
        }
        while (rest.length && !rest.at(-1)) rest.pop()
    }
    return primitive(rest.map(c => -c))
}

function remainders(a, b) {
    const chain = [a]
    while (b.length) {
        chain.push(b)
        if (b.length === 1) break
        const next = negativeRemainder(a, b)
        a = b
        b = next
    }
    return chain
}

function commonFactor(chain) {
    const last = chain.at(-1)
    if (last.length < 2) return null
    const terms = new Map()
    for (let i = 0; i < last.length; i++) {
        if (last[i]) terms.set('x'.repeat(i), rational(last[i],last.at(-1)))
    }
    return terms
}

const onTrack = terms => [...terms.keys()].every(key => !/[^x]/.test(key))

export function cancel(a,b) {
    if (!b.size) throw new Error('Undefined denominator')
    if (!a.size) return [a,unit]
    if (b === unit || b.size === 1 && ratioEqual(b.get(''),one)) return [a,unit]
    if (!leading(b)) return [quotient(a,b),unit]
    if (!leading(a)) return [a,b]
    if (!onTrack(a) || !onTrack(b)) {
        const forward = quotient(a,b)
        if (forward) return [forward,unit]
        const reverse = quotient(b,a)
        return reverse ? [unit,reverse] : [a,b]
    }
    const parts = splitCommon(a,b)
    if (!parts) return [a,b]
    const [top,bottom] = parts
    return leading(bottom) ? [top,bottom] : [quotient(a,b),unit]
}

export function evaluate(terms, x) {
    let value = zero
    for (let key = leading(terms); ; key = key.slice(1)) {
        if (terms.has(key)) value = ratioAdd(value, terms.get(key))
        if (!key) return value
        value = ratioMul(value, x)
    }
}

function signPolynomial(coefficients) {
    const high = coefficients.at(-1) < 0n ? -1 : 1
    return x => {
        if (x === Infinity) return high
        if (x === -Infinity) return coefficients.length % 2 ? high : -high
        const { numerator, denominator } = x
        let value = coefficients.at(-1), power = denominator
        for (let i = coefficients.length - 2; i >= 0; i--) {
            value = value * numerator + coefficients[i] * power
            if (i) power *= denominator
        }
        return value < 0n ? -1 : value > 0n ? 1 : 0
    }
}

export function zerosOf(terms) {
    if (!terms.size) return { terms, count: Infinity, rank: () => null }
    if (!onTrack(terms)) throw new Error('Expected a single track parameter')
    const coefficients = integers(terms)
    const derivative = coefficients.slice(1).map((c, i) => c * BigInt(i + 1))
    const chain = remainders(coefficients, primitive(derivative))
    const common = commonFactor(chain)
    const squareFree = common ? quotient(terms,common) : terms
    const signs = chain.map(signPolynomial)
    function variations(x) {
        let previous = 0, changes = 0
        for (const read of signs) {
            const sign = read(x)
            if (!sign) {
                if (read === signs[0]) return null
                continue
            }
            if (previous && previous !== sign) changes++
            previous = sign
        }
        return changes
    }
    const baseline = variations(Infinity)
    const count = variations(-Infinity) - baseline
    function rank(x) {
        const above = variations(x)
        return above === null ? null : above - baseline
    }
    return { terms: squareFree, count, rank }
}

export function splitCommon(a,b) {
    if (!onTrack(a) || !onTrack(b)) throw new Error('Expected a single track parameter')
    const common = commonFactor(remainders(integers(a), integers(b)))
    if (!common) return null
    return [quotient(a,common), quotient(b,common), common]
}
export function rootsOf(terms) {
    if (!onTrack(terms)) throw new Error('Expected a single track parameter')
    if (leading(terms).length > 2) throw new Error('Beyond quadratic on the track')
    const a = terms.get('xx'), b = terms.get('x') ?? zero, c = terms.get('') ?? zero
    if (!a) {
        if (!b.numerator) return c.numerator ? [] : null
        return [ratioDiv(ratioNeg(c), b)]
    }
    const d = ratioSub(ratioMul(b,b), ratioMul(ratioMul(two,two), ratioMul(a,c)))
    if (d.numerator < 0n) return []
    if (!d.numerator) return [ratioDiv(ratioNeg(b), ratioMul(two,a))]
    const numerator = rationalOfValue(Math.sqrt(Number(d.numerator)))
    const denominator = rationalOfValue(Math.sqrt(Number(d.denominator)))
    const root = numerator && denominator && ratioDiv(numerator, denominator)
    if (root && ratioEqual(ratioMul(root, root), d)) {
        const scale = ratioMul(two, a)
        return [ratioDiv(ratioSub(ratioNeg(b), root), scale), ratioDiv(ratioSub(root, b), scale)]
    }
    const span = Math.sqrt(Number(d))
    const q = -(Number(b) + (b.numerator < 0n ? -span : span)) / 2
    if (!Number.isFinite(q) || !span || !Number(a)) throw new Error('Unrepresentable roots')
    return [q / Number(a), Number(c) / q]
}
