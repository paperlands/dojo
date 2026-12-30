import { createCell } from "../kernel/cell.js"

const cell = createCell()

export function registerWorld(faces, adopt) {
    return cell.register(faces, adopt)
}

export function world() {
    return cell.get()
}

export function watchWorld(fn) {
    return cell.watch(fn)
}

export function worldChanged() {
    cell.changed()
}
