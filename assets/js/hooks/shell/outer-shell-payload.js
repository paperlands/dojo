import WIRE from "../../../../priv/shell/wire.json" with { type: "json" }

export const OUTER_SHELL_KEYS = Object.freeze([...WIRE.events.seeOuterShell.keys])

export const isKeepAddress = (addr) => typeof addr === 'string' && /^\/keeps\/[0-9a-f]{64}$/.test(addr)

export function outerShellPayload(partial = {}) {
    return {
        state: partial.state ?? null,
        path: partial.path ?? null,
        commands: partial.commands ?? [],
        attend: partial.attend ?? null,
        diagnostics: partial.diagnostics ?? [],
        source: partial.source ?? null,
        time: partial.time ?? null,
        buffer_id: partial.buffer_id ?? null,
        work_id: partial.work_id ?? null,
        base_id: partial.base_id ?? null,
        choices: partial.choices ?? null,
        addr: partial.addr ?? null,
        origin_name: partial.origin_name ?? null,
        root: partial.root ?? null,
        view: partial.view ?? "watch",
        draft_live: partial.draft_live ?? true,
    }
}

export function dispatchPhx(name, detail = {}) {
    window.dispatchEvent(new CustomEvent(`phx:${name}`, { detail }))
}
