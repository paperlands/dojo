export const DESK_DISTANCE = 500

export function applyViewCommand(view, command) {
    const { camera, controls } = view
    switch (command) {
    case "recenter":
        camera.position.set(0, 0, DESK_DISTANCE)
        controls.target.set(0, 0, 0)

        view.level?.()
        controls.update()
        return true
    case "pan":
        camera.desire = camera.desire !== "pan" ? "pan" : "track"
        return true
    case "track":
        camera.desire = camera.desire !== "track" ? "track" : "pan"
        return true
    case "endtrack":
        camera.desire = null
        return true
    default:
        return false
    }
}
