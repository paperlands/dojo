import { createCell } from "../../kernel/cell.js"

const cells = { coreshell: createCell(), outershell: createCell() }

function cellFor(role) {
    const cell = cells[role]
    if (!cell) throw new Error(`term-cell: no role "${role}" — expected coreshell or outershell`)
    return cell
}

export function register(role, term, adopt) {
    return cellFor(role).register(term, adopt)
}

export function get(role) {
    return cellFor(role).get()
}

export function seatOf(role) {
    const cell = cellFor(role)
    return { get: () => cell.get(), watch: (fn) => cell.watch(fn) }
}

export function outerDrafting() {
    return !!get("outershell")?.drafting?.()
}

const sourceCell = createCell()
export function putSource(claim) { return sourceCell.register(claim) }
export function getSource() { return sourceCell.get() }
