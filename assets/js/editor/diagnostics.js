import { describe, sourceOf } from "../weave/wound-view.js"
import { severityOf, everyWound } from "../weave/queries.js"
import { temporal } from "../utils/temporal.js"

export function visibleDiagnostics(found, draftLine, recorded, current) {
    const changed = recorded && current && recorded !== current
    if (!draftLine && !changed) return found
    return found.filter(({ span, kind }) => {
        const line = span?.line
        if (!line) return true
        if (changed && (line > current.lines || line > recorded.lines ||
            recorded.line(line).text !== current.line(line).text)) return false
        return line !== draftLine || (span.endLine ?? line) !== line || (kind !== "parse" && kind !== "walk")
    })
}
export function toDiagnostics(doc, errors) {
    const out = []

    for (const e of everyWound(errors)) {
        const line = e?.span?.line ?? null
        if (line == null || line < 1 || line > doc.lines) continue
        const docLine = doc.line(line)
        out.push({
            from: docLine.from,
            to: docLine.to,

            severity: severityOf(e),

            source: sourceOf(e) ?? "the stage",

            message: describe(e),
        })
    }
    return out
}

const digestOf = (ds) =>
    ds.map((d) => `${d.from}:${d.to}:${d.severity}:${d.source}:${d.message}`).join("\n")

function publishDiagnostics(cm6, view, ds) {
    if (!view?.state) return
    view.dispatch(cm6.setDiagnostics(view.state, ds))
}

export function createDiagnosticsExtension(cm6) {
    return [
        cm6.lintGutter(),
        cm6.EditorView.theme({

            ".cm-gutter.cm-gutter-lint": {
                width: "0",
                minWidth: "0",
                overflow: "visible",
                pointerEvents: "none",
            },

            ".cm-gutter-lint .cm-gutterElement": {
                padding: "0.2em",
                width: "0.85em",
                boxSizing: "border-box",
                transform: "translateX(-100%)",
                pointerEvents: "auto",
            },
        }),
    ]
}

export function mountDiagnosticsInk(cm6, { view, wounds }) {

    const draw = temporal.gate((_key, ds) => publishDiagnostics(cm6, view(), ds))
    const paint = () => {
        const v = view()
        if (!v?.state) return
        const next = toDiagnostics(v.state.doc, wounds.read())
        draw(digestOf(next), next)
    }
    const unwatch = wounds.watch(paint)
    paint()
    return () => unwatch()
}
