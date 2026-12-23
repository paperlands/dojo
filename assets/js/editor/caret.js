import { classifyLine } from '../turtling/parse.js'
import { scopeBefore } from '../turtling/scope.js'
import { lineSpan } from '../turtling/line_span.js'
import { blockOpenAt, branchSlotOnLine, formOf, headerJumpOnLine, openSlotOnLine } from '../turtling/forms.js'
import { classifyLineCursor, propertyChoices } from '../turtling/vocabulary.js'

function prefixAt(doc, line, outside) {
    const { next, depth, rhythm } = lineSpan(doc, 1, line)
    return Object.freeze({
        line, place: next, depth, rhythm,
        get scope() {
            const { self, enclosingParams } = scopeBefore(doc, line, outside)
            return Object.freeze({ being: self, params: enclosingParams })
        },
    })
}

function surroundings(previous, changes, doc, row) {
    if (previous?.context.line === row.number) {
        if (previous.doc === doc) return previous.surroundings
        if (changes && doc.lines === previous.doc.lines) {
            const end = previous.line.lineStart + previous.line.lineText.length
            let local = true
            changes.iterChangedRanges((from, to, newFrom, newTo) => {
                if (from < previous.line.lineStart || to > end || newFrom < row.from || newTo > row.to) local = false
            })
            if (local && previous.line.role === classifyLine(previous.prefix.place, row.text).role) return previous.surroundings
        }
    }
    return Object.freeze({})
}

export function sameSite(site, state) {
    const main = state.selection.main
    return site?.doc === state.doc && site.anchor === main.anchor && site.head === main.head &&
        site.multiple === (state.selection.ranges?.length > 1) && site.readOnly === !!state.readOnly
}

export function caretAt(state, previous = null, changes = null) {
    if (sameSite(previous, state)) return previous
    const { doc, selection } = state
    const { anchor, head } = selection.main
    const row = doc.lineAt(head)
    const outside = surroundings(previous, changes, doc, row)
    const prefix = outside === previous?.surroundings ? previous.prefix : prefixAt(doc, row.number, outside)
    const info = {
        line: row.number, lineStart: row.from, lineEnd: row.to, lineText: row.text, col: head - row.from, at: head,
        get nextLine() { return row.number < doc.lines ? doc.line(row.number + 1).text : undefined },
    }
    const { role } = classifyLine(prefix.place, row.text)
    const context = classifyLineCursor(row.text, info, role, prefix.depth)
    const multiple = selection.ranges?.length > 1
    const line = Object.freeze({ role, lineText: row.text, lineStart: row.from, col: info.col })
    const base = { doc, anchor, head, multiple, readOnly: !!state.readOnly, prefix, context, line, surroundings: outside }
    if (state.readOnly || multiple || context.kind === 'inert') return Object.freeze({ ...base, phase: 'inert' })
    const jump = headerJumpOnLine(info)
    if (anchor !== head) return Object.freeze({ ...base, phase: 'selection', jump })
    if (context.kind === 'block-open') {
        return Object.freeze({ ...base, phase: 'structure', block: blockOpenAt(doc, head) })
    }
    const open = openSlotOnLine(info, true)
    const branch = open?.optional && !open.inBlockHeader ? null : branchSlotOnLine(info)
    const bare = !!open?.needsLeadingSpace && !open.optional && context.kind === 'statement'
    let slot = branch?.slot ?? open?.slot ?? branch?.form.slots[0] ?? null
    if (!slot && context.kind === 'expression' && context.prefix) {
        const col = context.from - row.from
        const lineText = row.text.slice(0, col) + row.text.slice(info.col)
        slot = openSlotOnLine({ ...info, lineText, col, at: context.from })?.slot ?? null
    }
    const invite = branch?.needsLeadingSpace || (branch?.prefix && slot?.variadic && !propertyChoices(branch).length)
    const phase = invite ? 'invite' : branch?.optional ? 'optional'
        : branch ? 'branch' : open ? (open.optional ? 'optional' : 'required') : jump ? 'header' : 'word'
    return Object.freeze({
        ...base, phase, open, branch, bare, jump, slot,
        inline: branch || (open?.inBlockHeader && open.optional) ? null : open,
        form: open?.form ?? branch?.form ?? formOf(context.command),
        decimal: /\d\.$/.test(row.text.slice(0, context.from - row.from)),
    })
}

export function wantsWords(site, explicit) {
    const { context, phase } = site
    if (['inert', 'structure', 'selection', 'invite'].includes(phase) || site.bare || site.branch?.optional) return false
    if (context.kind === 'statement' && /\s/.test(context.prefix)) return false
    return explicit || context.kind === 'facet' || (/^[A-Za-z_]/.test(context.prefix) && !site.decimal)
}

const rank = { Move: 0, Turn: 1, Control: 2, Style: 3, Defined: 4, Math: 5, 'Here now': 0, Branch: 0, Facet: 0 }
export const sectionRank = name => rank[name] ?? 9

function fuzzy(label, query) {
    let pos = 0
    for (const letter of query) {
        const at = label.indexOf(letter, pos)
        if (at < 0) return false
        pos = at + 1
    }
    return true
}

const changesValue = (item, prefix) => item.opensSlot || item.applySpec?.snippet ||
    (item.applySpec?.text ?? item.label) !== prefix

export function menuOffer(site, items, kind = 'words') {
    const context = kind === 'branch' ? Object.freeze({ ...site.context, ...site.branch }) : site.context
    const { from, to, prefix } = context
    const query = prefix.toLowerCase()
    const matches = [], others = []
    for (const item of items) {
        if (kind === 'branch') matches.push(item)
        else {
            const label = item.label.toLowerCase()
            if (label.startsWith(query)) matches.push(item)
            else if (fuzzy(label, query)) others.push(item)
        }
    }
    if (matches.length === 1 && !changesValue(matches[0], prefix)) return null
    if (kind === 'words') {
        const order = (a, b) => sectionRank(a.section) - sectionRank(b.section) || b.boost - a.boost
        matches.sort(order).push(...others.sort(order))
    }
    if (!matches.length) return null
    return Object.freeze({ site, kind, context, from, to, items: Object.freeze(matches) })
}

export function caretCommand(key, site, { offer, item, navigated, seed, nested } = {}) {
    if (site.readOnly || site.multiple) return 'pass'
    if (seed) return site.jump && !seed.wrapped ? 'cross' : 'land'
    if (site.bare && !nested) return 'fill'
    if (site.branch?.needsLeadingSpace && !site.dismissed && !nested && key === 'tab') return 'open-gap'
    if (item) {
        if (offer.kind !== 'words' || navigated) return 'accept'
        const { prefix } = offer.context
        const matches = prefix && item.label.toLowerCase().startsWith(prefix.toLowerCase())
        if (key === 'tab' || (matches && changesValue(item, prefix))) return 'accept'
        if (!site.jump || nested) return 'decline'
    }
    if (site.jump && !nested) return 'cross'
    return 'continue'
}
