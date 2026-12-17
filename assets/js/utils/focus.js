const TEXT_FIELDS = new Set(['INPUT', 'TEXTAREA', 'SELECT'])

export function isTextTarget(target) {
    if (!target) return false
    return TEXT_FIELDS.has(target.tagName) || target.isContentEditable === true
}
