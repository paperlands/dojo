import { isTextTarget } from '../utils/focus.js'

// `.cm-editor` is CodeMirror 6's root marker; nothing else tags the surface.
export function isEditingTarget(target) {
    return isTextTarget(target) || target?.closest?.('.cm-editor') != null
}
