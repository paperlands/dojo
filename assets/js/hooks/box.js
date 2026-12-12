import { makeHook } from "../kernel/hook.js"
import { readSession, sessionName } from "./shell/session-name.js"

function save(session) {
    localStorage.setItem("session", JSON.stringify(session))
}

function mutateSession(patch) {
    const session = readSession()
    for (const [key, value] of Object.entries(patch)) {
        session[key] = value && typeof value === "object" && !Array.isArray(value) &&
            session[key] && typeof session[key] === "object" ? { ...session[key], ...value } : value
    }
    save(session)
}

export function bindName(box, arena) {
    const input = box.querySelector("#change-name")
    const name = sessionName()
    if (input && !input.value && name) input.defaultValue = input.value = name
    arena.on(box, "blur", ({ target }) => {
        if (target.id !== "change-name") return
        const name = target.value.trim()
        if (name) {
            target.defaultValue = name
            mutateSession({ name })
        } else target.value = target.defaultValue
    }, true)
}

export default makeHook({
    mounted() {
        this.on("initSession", save)
        this.on("mutateSession", mutateSession)
    },
    mutateSession,
})
