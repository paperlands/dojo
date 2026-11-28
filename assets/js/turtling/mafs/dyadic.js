const view = new DataView(new ArrayBuffer(8))
const hidden = 1n << 52n

// A finite binary64 value in units of 2^-1074, kept factored for squaring.
export function dyadicParts(value) {
    view.setFloat64(0, value)
    const bits = view.getBigUint64(0)
    const exponent = Number((bits >> 52n) & 0x7ffn)
    const magnitude = (bits & (hidden - 1n)) | (exponent ? hidden : 0n)
    return { significand: bits >> 63n ? -magnitude : magnitude, shift: BigInt(Math.max(0, exponent - 1)) }
}
