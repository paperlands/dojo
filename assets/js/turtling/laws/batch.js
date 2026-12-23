const isDeclaration = (node) => node?.type === 'Existence' || node?.type === 'Declaration'

export function deriveBatch(body = []) {
    const declared = new Set()
    for (const node of body) {
        if (isDeclaration(node)) declared.add(node.value)
    }

    return { declared, body: [...body] }
}

export function exposed(frame) {

    if (frame?.parent?.reached) return frame.parent.reached.has(frame.name) === true
    return frame?.parent?.declared?.has(frame.name) === true
}

export function hasBody(frame) {
    return frame?.generator != null || (frame?.actorState != null && !frame.actorState.presentationOnly)
}
export function freePoint(frame) {
    return exposed(frame) && frame.isPlace === true && frame.done === true
        && !hasBody(frame)
        && frame.error == null && frame.unresolved == null
}

export function pointCandidates(frames = [], touchable = freePoint) {
    return [...frames].filter(touchable).sort((a, b) => (b.id ?? 0) - (a.id ?? 0))
}
