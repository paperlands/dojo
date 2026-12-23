import { createCell } from "../kernel/cell.js"

const stage = createCell()

export function registerStage(turtle) {
    return stage.register(turtle)
}

export function getStage() {
    return stage.get()
}
