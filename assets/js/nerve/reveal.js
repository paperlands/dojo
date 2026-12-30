import { getStage } from '../turtling/stage-cell.js'
import { resolveAddress } from '../turtling/focus.js'
import { createCell } from '../kernel/cell.js'
import { get } from '../hooks/shell/term-cell.js'

const navigator = createCell()

export function registerNavigator(fn) {
    return navigator.register(fn)
}

export function revealAmbient(name) {
    const turtle = getStage()
    if (!turtle) return

    if (resolveAddress(turtle.scheduler, name) == null) {

        navigator.get()?.(name)
        return
    }
    const term = get("coreshell")
    const tabKey = turtle.tabKeyForAmbient?.(name)
    if (tabKey != null && term?.getBufferInfo?.(tabKey)) {
        term.opBufferHandler({ op: 'select', target: tabKey })
    }

    turtle.light({ kindled: turtle.addressOf(name), warm: turtle.focus.warm })
}
