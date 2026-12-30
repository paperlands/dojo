export function safePush(el, eventName, payload = {}, selector = null) {
    let result
    try {
        result = selector
            ? el.pushEventTo(selector, eventName, payload)
            : el.pushEvent(eventName, payload)
    } catch (err) {
        console.debug?.(`[adapter] drop ${eventName}:`, err?.message || err)
        return Promise.resolve()
    }
    if (result?.catch) {
        return result.catch((err) => {
            console.debug?.(`[adapter] drop ${eventName}:`, err?.message || err)
        }).then(() => {})
    }
    return Promise.resolve()
}
