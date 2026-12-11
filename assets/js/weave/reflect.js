import { diagnostics, ailmentsFor, verdict } from "./queries.js"
import { sayWound } from "./wound-view.js"

export function makeReflector({ tree, ailments, seatOf }) {

    const ask = (addr, place) =>
        diagnostics(
            tree(addr, place) ?? [],
            ailmentsFor(ailments(), seatOf(addr, place), addr),
            addr,
        )

    const of = ({ addr, place, source, attend = null }) => {
        const ast = tree(addr, place)
        const found = ast ? ask(addr, place) : []

        const { state, wound } = verdict(found, addr)
        return {
            source,
            commands: ast ?? [],
            attend,
            diagnostics: found,
            state,
            message: wound ? sayWound(wound) : null,
        }
    }

    return { ask, of }
}
