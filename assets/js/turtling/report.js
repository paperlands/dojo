export const report = ({ kind, message = null, span = null, expr = null }) =>
    ({ kind, message, span, expr })

export const notice = (fields) => ({ type: "notice", ...report(fields) })
