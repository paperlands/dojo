export const NUMBER_PATTERN = '\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?'
const NUMERIC_VALUE_RE = new RegExp(`^-?${NUMBER_PATTERN}$`)
export const isNumericLiteral = (str) => typeof str === 'string' && NUMERIC_VALUE_RE.test(str)
