import { notice } from "./report.js"
import { isBeing } from "./frame.js"
import { projected, represented } from "./mafs/number.js"
import { isTraversal, traversalText, tupleText } from "./mafs/value.js"
export { finiteScalar, represented, compare, projected } from "./mafs/number.js"
export { tagTuple, tupleKind, tupleText, valueKey } from "./mafs/value.js"

export const NOTHING = "nothing"
export const FINITE = "finite"
const INFINITE = "infinite"
const NAN = "nan"
const NOT_NUMBER = "not-a-number"

export const conditionOf = (value) => {
    if (value === null || value === undefined) return NOTHING
    if (typeof value !== "number") return NOT_NUMBER
    if (Number.isFinite(value)) return FINITE
    return Number.isNaN(value) ? NAN : INFINITE
}

export const spellingOf = (v) => typeof v === "string" ? `'${v}'` : Array.isArray(v) ? format(v) : String(v)

const TAKE = Object.freeze({ verdict: "take" })
const TAKE_DEFAULT = Object.freeze({ verdict: "take", identity: true })
const refuse = (told, stops = false) => Object.freeze({ verdict: "refuse", told, stops })

const BASE = Object.freeze({
    what: "the value",
    nothing: TAKE_DEFAULT, finite: TAKE, infinite: refuse(true), nan: refuse(true),
    [NOT_NUMBER]: refuse(true),
})

const POLICY = Object.freeze({

    walk: BASE,

    vocabulary: Object.freeze({ ...BASE, what: "the word",
        infinite: refuse(false), nan: refuse(false), [NOT_NUMBER]: refuse(true, true) }),

    construction: Object.freeze({ ...BASE, what: "the build",
        infinite: refuse(false), nan: refuse(false), [NOT_NUMBER]: refuse(true, true) }),

    condition: Object.freeze({ ...BASE, what: "the branch", nothing: refuse(false) }),
    count: Object.freeze({ ...BASE, what: "the loop", nothing: refuse(false) }),

    display: Object.freeze({ ...BASE, what: "the numeral", nothing: TAKE, [NOT_NUMBER]: TAKE }),
})

const say = (condition, { what, expr, value }) => {
    const where = expr || "the value"
    if (condition === INFINITE) return `No measure: ${where} left the number line, so ${what} is not taken`
    if (condition === NAN) return `No measure: ${where} has no answer, so ${what} is not taken`
    if (condition === NOT_NUMBER) return `No measure: ${where} is ${spellingOf(value)}, and ${what} needs a number`
    return `No measure: ${where} is nothing`
}

export function demand(value, { as = "walk", span = null, expr = null } = {}) {

    if (as === "condition" && (typeof value === "boolean" || isBeing(value))) value = value ? 1 : 0
    const numeric = projected(value)
    const policy = POLICY[as] ?? POLICY.walk
    const condition = conditionOf(numeric)
    const answer = policy[condition] ?? TAKE
    return {
        condition,
        verdict: answer.verdict,
        value: answer.identity ? undefined : as === "display" ? value : numeric,
        stops: answer.stops === true,
        notice: answer.told === true
            ? notice({ kind: condition, message: say(condition, { what: policy.what, expr, value }), span, expr })
            : null,
    }
}

export function measure(value, options) {
    if (conditionOf(value) === FINITE) return value
    const answer = demand(value, options)
    if (answer.verdict === "take") return answer.value
    const error = new Error(answer.notice?.message ?? `No measure: ${options?.expr ?? "the value"}`)
    error.refusal = answer
    error.kind = answer.condition
    throw error
}

const BUDGET = 12

export function format(value) {
    if (isTraversal(value)) return traversalText(value, format)
    if (Array.isArray(value)) return tupleText(value, format)
    if (typeof value !== "number" || Number.isInteger(value)) return String(represented(value))
    if (!Number.isFinite(value)) return Number.isNaN(value) ? "not a number" : value < 0 ? "-infinity" : "infinity"
    const text = String(value)

    return text.length <= BUDGET ? text : String(Number(value.toPrecision(BUDGET)))
}
