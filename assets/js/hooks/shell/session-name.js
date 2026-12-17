export function readSession() {
    try {
        const session = JSON.parse(localStorage.getItem("session"))
        return session && typeof session === "object" && !Array.isArray(session) ? session : {}
    } catch {
        return {}
    }
}

export function sessionName() {
    const { name } = readSession()
    return typeof name === "string" ? name.trim() || null : null
}
