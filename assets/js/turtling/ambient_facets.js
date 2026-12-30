import { toSpace } from './space.js'
import { projectedSpan } from './view_snapshot.js'

export const ambientFacets = Object.freeze({
    pointer: Object.freeze({
        engaged: ({ delegate, mayAddress }) => delegate && mayAddress(delegate) ? delegate : false,
    }),
    view: Object.freeze({
        span: ({ extra, args }) => args?.length === 2
            ? projectedSpan(extra, toSpace(args[0]), toSpace(args[1])) : null,
    }),
})
