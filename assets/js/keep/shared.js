export function sharedIds(ids, heldIds) {
    return ids.filter((id) => !heldIds.has(id))
}

export async function accept(door, bytes, fact, extras = {}) {
    const { source, proof } = extras
    const id = await door.put(bytes, {
        ...(source !== undefined ? { source } : {}),
        ...(proof != null ? { proof } : {}),
    })
    if (fact != null) await door.share(id, fact)
    return id
}
