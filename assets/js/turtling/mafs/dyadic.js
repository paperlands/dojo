const view = new DataView(new ArrayBuffer(8))
const hidden = 1n << 52n

// A finite binary64 value in units of 2^-1074, kept factored for squaring.
export function dyadicParts(value) {
    if (typeof value === 'bigint') return { significand: value, shift: 1074n }
    view.setFloat64(0, value)
    const bits = view.getBigUint64(0)
    const exponent = Number((bits >> 52n) & 0x7ffn)
    const magnitude = (bits & (hidden - 1n)) | (exponent ? hidden : 0n)
    return { significand: bits >> 63n ? -magnitude : magnitude, shift: BigInt(Math.max(0, exponent - 1)) }
}

export function dyadicUnits(value) {
    const { significand, shift } = dyadicParts(value)
    return significand << shift
}

export function roundedDyadicRatio(numerator, denominator, exponent = 0) {
    if (numerator === 0n) return 0
    const negative = (numerator < 0n) !== (denominator < 0n)
    let n = numerator < 0n ? -numerator : numerator
    let d = denominator < 0n ? -denominator : denominator
    const bits = n.toString(2).length - d.toString(2).length
    const lower = bits >= 0 ? n < (d << BigInt(bits)) : (n << BigInt(-bits)) < d
    const ulp = Math.max(-1074, exponent + bits - Number(lower) - 52)
    if (ulp > 971) return negative ? -Infinity : Infinity
    const shift = exponent - ulp
    if (shift >= 0) n <<= BigInt(shift)
    else d <<= BigInt(-shift)
    const quotient = n / d, remainder = 2n * (n % d)
    const rounded = remainder > d || (remainder === d && quotient % 2n === 1n) ? quotient + 1n : quotient
    if (rounded === 0n) return 0
    return (negative ? -1 : 1) * Number(rounded) * 2 ** ulp
}

export const dyadicValue = (units, divisor = 1n) => roundedDyadicRatio(units, divisor, -1074)
