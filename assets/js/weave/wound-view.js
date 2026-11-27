export const placeOf = (w) => [
    [...(w.phase ?? []), w.cellName].filter(Boolean).join(" › ") || null,
    w.span?.line ? `line ${w.span.line}` : null,
].filter(Boolean).join(" · ")

export const sourceOf = (w) =>
    w?.source ?? w?.cellName ?? w?.phase?.[w.phase.length - 1] ?? null

const SAYS = {
    name: (w) => w.why === "place"
        ? `"${w.word}" is a place, not a name — this cell answers to ${w.answersTo}`
        : `two cells are named "${w.word}" — this one answers to ${w.answersTo}`,
    dependent: (w) => `depends on ${w.standsOn}, which did not run`,
}

export const describe = (w) => {
    if (w?.message != null) return w.message
    const say = SAYS[w?.kind]
    return say ? say(w) : `something went wrong here (${w?.kind ?? "?"})`
}

export const sayWound = (w) => {
    const place = placeOf(w)
    const said = describe(w)
    return place ? `${place} — ${said}` : said
}
