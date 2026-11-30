export function sessionName() {
    try {
        if (typeof localStorage === "undefined") return null
        const session = JSON.parse(localStorage.getItem("session") || "{}")
        return typeof session?.name === "string" && session.name ? session.name : null
    } catch {
        return null
    }
}
