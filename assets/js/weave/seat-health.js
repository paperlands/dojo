import { primaryWound, announcements } from "./queries.js"
import { sayWound } from "./wound-view.js"

export function seatHealth({ wounds, subject, mute }) {
    return () => {
        if (mute?.()) return null
        const found = wounds()
        const w = primaryWound(found, subject())
        if (!w) return null
        return {
            msg: "*",
            payload: sayWound(w),
            ref: w.span?.line ? { line: w.span.line } : null,
            tally: announcements(found).length,
        }
    }
}
