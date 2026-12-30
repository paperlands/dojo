import FORMS_DATA from "../../../priv/lang/forms.json" with { type: "json" }
import { blockDelta, classify, isBalancedBlockRange, ROLE, splitLines, statementHeads } from "./parse.js"
import { blockAround } from "./line_span.js"
import { CANONICAL_ALIAS } from "./command_words.js"

export { canonicalCommandName } from "./command_words.js"

const freezeSlot = (slot) => Object.freeze({
    ...slot,
    ...(Array.isArray(slot.variadic) ? { variadic: Object.freeze([...slot.variadic]) } : {}),
})
const freezeForm = (form) => Object.freeze({
    ...form,
    slots: Object.freeze((form.slots ?? []).map(freezeSlot)),
    wrap: form.wrap ? Object.freeze({ ...form.wrap }) : null,
})

export const LAW_ATTRS = Object.freeze([...FORMS_DATA.law_attrs])
export const FORM_LIST = Object.freeze(FORMS_DATA.forms.map(freezeForm))
export const FORM_BY_ID = Object.freeze(
    Object.assign(Object.create(null), Object.fromEntries(FORM_LIST.map((form) => [form.id, form])))
)
export const FORMS = Object.freeze({
    version: FORMS_DATA.version,
    law_attrs: LAW_ATTRS,
    forms: FORM_LIST,
})


const LOWER_TO_FORM = new Map()
for (const form of FORM_LIST) {
    LOWER_TO_FORM.set(form.id.toLowerCase(), form)
}
for (const [alias, target] of Object.entries(CANONICAL_ALIAS)) {
    const form = FORM_BY_ID[target]
    if (form) LOWER_TO_FORM.set(alias.toLowerCase(), form)
}

export const POINT_COMMANDS = Object.freeze(new Set(["goto", "jmpto", "faceto"]))


export function formOf(id) {
    if (typeof id !== "string" || !id) return null
    return (Object.hasOwn(FORM_BY_ID, id) ? FORM_BY_ID[id] : null) ?? LOWER_TO_FORM.get(id.toLowerCase()) ?? null
}

const SLOT_LABELS = Object.freeze({ length: "distance", angle: "angle °", time: "seconds", times: "repeats", "→": "x", "↑": "y" })

const ARGUMENT_NAMES = new Map(FORM_LIST.map(form => {
    const slots = form.statement || form.shape === "law" ? [] : requiredSlotsOf(form)
    return [form, Object.freeze(slots.map(({ name }) => SLOT_LABELS[name] ?? name))]
}))

export function argumentNames(form) {
    return ARGUMENT_NAMES.get(form) ?? []
}

export function slotCaption(open, fillsAll) {
    if (!open || open.optional) return null
    if (open.form?.shape === "law") return open.slot?.name
    const names = argumentNames(open.form)
    if (fillsAll && !open.argIndex && POINT_COMMANDS.has(open.command)) return "position"
    return fillsAll ? names.slice(open.argIndex).join(" · ") : names[open.argIndex]
}

export function requiredSlotsOf(form) {
    if (!form) return []
    return form.slots.filter((slot) => !slot.optional)
}

const escapeSnippet = (value) => String(value).replace(/[\\$}]/g, "\\$&")

const slotValuesOf = (form, values) => {
    const required = requiredSlotsOf(form)
    const map = new Map()
    form.slots.forEach((slot) => {
        if (!slot.name) return
        const at = required.indexOf(slot)
        map.set(slot.name, (at >= 0 && Array.isArray(values) ? values[at] : undefined) ?? slot.seed)
    })
    return map
}

const fillPrelude = (template, values) =>
    String(template ?? "").replace(/\{([A-Za-z_][\w-]*)\}/g, (_, name) => String(values.get(name) ?? ""))

const fillPreludeSnippet = (template, values, next = 1) => {
    let out = ""
    let pos = 0
    const re = /\{([A-Za-z_][\w-]*)\}/g
    let match
    while ((match = re.exec(template)) !== null) {
        out += template.slice(pos, match.index) + `\${${next++}:${escapeSnippet(String(values.get(match[1]) ?? ""))}}`
        pos = match.index + match[0].length
    }
    return { text: out + template.slice(pos), next }
}

export function preludeBindingNames(form, values = null) {
    const resolved = typeof form === "string" ? formOf(form) : form
    if (!resolved?.prelude) return []
    const map = slotValuesOf(resolved, Array.isArray(values) ? values : null)
    const names = []
    const re = /\blet\s+\{([A-Za-z_][\w-]*)\}/g
    let match
    while ((match = re.exec(String(resolved.prelude))) !== null) {
        const value = map.get(match[1])
        if (typeof value === "string" && /^[A-Za-z_][\w-]*$/.test(value)) names.push(value)
    }
    return names
}

export function previewTextOf(form, values = null, { prelude = true } = {}) {
    const resolved = typeof form === "string" ? formOf(form) : form
    if (!resolved) return ""
    let head
    if (resolved.statement) {
        head = fillPrelude(resolved.statement, slotValuesOf(resolved, Array.isArray(values) ? values : null))
    } else {
        const rawValues = Array.isArray(values)
            ? values
            : requiredSlotsOf(resolved).map((slot) => slot.seed)
        const args = rawValues
            .filter((v) => v !== undefined && v !== null && v !== "" && v !== "?")
            .map((v) => String(v))
        head = args.length > 0 ? `${resolved.id} ${args.join(" ")}` : resolved.id
    }
    const body = resolved.wrap
        ? `${head} ${resolved.wrap.open}\n  \n${resolved.wrap.close}`
        : head
    if (resolved.prelude && prelude) {
        const preludeText = fillPrelude(resolved.prelude, slotValuesOf(resolved, Array.isArray(values) ? values : null))
        return `${preludeText}\n${body}`
    }
    return body
}

const requiredSeedsOf = (form) => requiredSlotsOf(form)
    .map((slot) => slot.seed)
    .filter((v) => v !== undefined && v !== null && v !== "" && v !== "?")
    .map((v) => String(v))

export function insertionOf(form, indent = 0, options = null) {
    const resolved = typeof form === "string" ? formOf(form) : form
    if (!resolved) return Object.freeze({ text: "", cursorOffset: 0, opensSlot: false, snippet: null })
    const values = Array.isArray(options) ? options : options?.values ?? null
    const includePrelude = options?.prelude !== false
    const pad = " ".repeat(Math.max(0, indent))
    if (resolved.branching === true && !Array.isArray(values)) {
        if (resolved.wrap) {
            const text = `${resolved.id}  ${resolved.wrap.open}\n${pad}  \n${pad}${resolved.wrap.close}`
            return Object.freeze({
                text,
                cursorOffset: resolved.id.length + 1,
                opensSlot: true,
                snippet: null,
            })
        }
        return Object.freeze({
            text: `${resolved.id} `,
            cursorOffset: resolved.id.length + 1,
            opensSlot: true,
            snippet: null,
        })
    }
    const seeds = Array.isArray(values)
        ? requiredSlotsOf(resolved)
            .map((slot, i) => values[i] ?? slot.seed)
            .filter((v) => v !== undefined && v !== null && v !== "" && v !== "?")
            .map((v) => String(v))
        : requiredSeedsOf(resolved)
    if (resolved.statement) {
        const map = slotValuesOf(resolved, Array.isArray(values) ? values : null)
        let text = ""
        let snippet = ""
        let next = 1
        if (resolved.prelude && includePrelude) {
            const filled = fillPreludeSnippet(resolved.prelude, map, next)
            text += `${fillPrelude(resolved.prelude, map)}\n${pad}`
            snippet += `${filled.text}\n${pad}`
            next = filled.next
        }
        const statement = fillPreludeSnippet(resolved.statement, map, next)
        text += fillPrelude(resolved.statement, map)
        snippet += `${statement.text}\${}`
        return Object.freeze({
            text,
            cursorOffset: text.length,
            opensSlot: false,
            snippet,
        })
    }
    if (resolved.prelude && includePrelude) {
        const map = slotValuesOf(resolved, Array.isArray(values) ? values : null)
        const preludeText = fillPrelude(resolved.prelude, map)
        const filled = fillPreludeSnippet(resolved.prelude, map, 1)
        const argText = seeds.length > 0 ? ` ${seeds.join(" ")}` : ""
        const text = `${preludeText}\n${pad}${resolved.id}${argText}`
        let next = filled.next
        const argSnippet = seeds.map((seed) => `\${${next++}:${escapeSnippet(seed)}}`).join(" ")
        const snippet = `${filled.text}\n${pad}${resolved.id}${argSnippet ? ` ${argSnippet}` : ""}\${}`
        return Object.freeze({
            text,
            cursorOffset: text.length,
            opensSlot: false,
            snippet,
        })
    }
    if (resolved.wrap) {
        const argText = seeds.length > 0 ? ` ${seeds.join(" ")}` : ""
        const text = `${resolved.id}${argText} ${resolved.wrap.open}\n${pad}  \n${pad}${resolved.wrap.close}`
        const argSnippet = seeds.length > 0
            ? ` ${seeds.map((s, i) => `\${${i + 1}:${escapeSnippet(s)}}`).join(" ")}`
            : ""
        const snippet = `${resolved.id}${argSnippet} ${resolved.wrap.open}\n  \n${resolved.wrap.close}`
        return Object.freeze({
            text,
            cursorOffset: resolved.id.length + argText.length + 1 + resolved.wrap.open.length + 1 + pad.length + 2,
            opensSlot: false,
            snippet,
        })
    }
    if (seeds.length > 0) {
        const text = `${resolved.id} ${seeds.join(" ")}`
        const snippet = `${resolved.id} ${seeds.map((s, i) => `\${${i + 1}:${escapeSnippet(s)}}`).join(" ")}\${}`
        return Object.freeze({
            text,
            cursorOffset: text.length,
            opensSlot: false,
            snippet,
        })
    }
    if (resolved.slots.length > 0) {
        return Object.freeze({
            text: `${resolved.id} `,
            cursorOffset: resolved.id.length + 1,
            opensSlot: true,
            snippet: null,
        })
    }
    return Object.freeze({
        text: resolved.id,
        cursorOffset: resolved.id.length,
        opensSlot: false,
        snippet: null,
    })
}

const lineInfoAt = (docText, offset) => {
    const text = String(docText ?? "")
    const at = Number.isFinite(offset) ? Math.max(0, Math.min(text.length, Math.trunc(offset))) : 0
    const lines = splitLines(text)
    let pos = 0
    for (let i = 0; i < lines.length; i++) {
        const lineText = lines[i]
        const end = pos + lineText.length
        if (at <= end || i === lines.length - 1) {
            return { lines, lineIndex: i, line: i + 1, lineStart: pos, lineEnd: end, lineText, col: at - pos, at }
        }
        pos = end + (text[end] === "\r" && text[end + 1] === "\n" ? 2 : 1)
    }
    return { lines: [""], lineIndex: 0, line: 1, lineStart: 0, lineEnd: 0, lineText: "", col: 0, at: 0 }
}

const indentLen = (text) => {
    const m = /^[ \t]*/.exec(text)
    return m ? m[0].length : 0
}

const tokenizeArgs = (segment) => {
    const tokens = []
    let i = 0
    const len = segment.length
    while (i < len) {
        while (i < len && (segment[i] === " " || segment[i] === "\t")) i++
        if (i >= len) break
        if (segment[i] === "#") return null
        const start = i
        const ch = segment[i]
        if (ch === "'" || ch === '"' || ch === "`") {
            const quote = ch
            i++
            let escaped = false
            let closed = false
            while (i < len) {
                const c = segment[i]
                i++
                if (escaped) {
                    escaped = false
                    continue
                }
                if (c === "\\") {
                    escaped = true
                    continue
                }
                if (c === quote) {
                    closed = true
                    break
                }
            }
            if (!closed) return null
            tokens.push(segment.slice(start, i))
            continue
        }
        let depth = 0
        while (i < len) {
            const c = segment[i]
            if (c === "[" || c === "(") depth++
            else if ((c === "]" || c === ")") && depth > 0) depth--
            else if (depth === 0 && (c === " " || c === "\t" || c === "#")) break
            i++
        }
        if (depth !== 0) return null
        tokens.push(segment.slice(start, i))
    }
    return tokens
}

const isPointToken = (token) =>
    typeof token === "string" && (token.startsWith("[") || /\.position$/i.test(token))

const extractStatementPrefix = (before, allowBareCommand = false) => {
    const doInline = /^(.*\bdo[ \t]+)([A-Za-z_][\w-]*)([ \t]+.*)$/.exec(before)
    if (doInline) {
        return { cmd: doInline[2], argSlice: doInline[3], inline: true }
    }
    const lineHead = /^([ \t]*)([A-Za-z_][\w-]*)([ \t]+.*)$/.exec(before)
    if (lineHead) {
        return { cmd: lineHead[2], argSlice: lineHead[3], inline: false }
    }
    if (!allowBareCommand) return null
    const bare = /^(\s*|.*\bdo[ \t]+)([A-Za-z_][\w-]*)$/.exec(before)
    return bare ? { cmd: bare[2], argSlice: "", inline: bare[1].trim() !== "" } : null
}

const QUOTED_TOKEN = /^(['"`]).*\1$/
const IDENT_TOKEN = /^[A-Za-z_][\w-]*$/

export function branchSlotAt(docText, offset) {
    return branchSlotOnLine(lineInfoAt(docText, offset))
}

export function branchSlotOnLine(info) {
    const before = info.lineText.slice(0, info.col)
    const after = info.lineText.slice(info.col)
    const parsed = extractStatementPrefix(before)
    if (!parsed) return null
    const form = formOf(parsed.cmd)
    if (form?.wrap && !parsed.inline && /^[ \t]+do\b/.test(after)) {
        const tokens = tokenizeArgs(parsed.argSlice)
        if (tokens) {
            const required = requiredSlotsOf(form)
            const optionalSlots = form.slots.filter((slot) => slot.optional === true)
            const extra = tokens.length - required.length
            const trailingSpace = /[ \t]$/.test(before)
            const variadicTail = optionalSlots.length > 0 && Array.isArray(optionalSlots[optionalSlots.length - 1].variadic)
            let slot = null
            if (extra === 0) slot = optionalSlots[0] ?? null
            else if (extra > 0 && variadicTail) slot = optionalSlots[optionalSlots.length - 1]
            else if (extra > 0 && !trailingSpace) slot = optionalSlots[extra - 1] ?? null
            if (slot?.whenEvent === true && !(tokens.length >= 1 && QUOTED_TOKEN.test(tokens[0]))) slot = null
            if (slot?.invite) {
                const last = tokens[tokens.length - 1] ?? ''
                const partial = extra > 0 && !trailingSpace && IDENT_TOKEN.test(last) ? last : ''
                const from = partial ? info.at - partial.length : info.at
                return Object.freeze({
                    form,
                    command: form.id,
                    argIndex: tokens.length,
                    filled: Object.freeze(tokens),
                    slot,
                    isLastSlot: !Array.isArray(slot.variadic),
                    inBlockHeader: true,
                    inline: false,
                    indent: indentLen(info.lineText),
                    line: info.line,
                    from,
                    to: info.at,
                    optional: true,
                    needsLeadingSpace: !partial && extra === 0 && !trailingSpace,
                    isBranching: form.branching === true,
                    prefix: partial,
                })
            }
        }
    }
    if (!form || form.branching !== true) return null

    const hasDoTail = Boolean(form.wrap && /^[ \t]*do(?:[ \t]*(?:#.*)?)?$/.test(after))
    const emptyAfter = /^[ \t]*(?:#.*)?$/.test(after)
    if (form.wrap ? !hasDoTail : !emptyAfter) return null

    if (/^[ \t]+$/.test(parsed.argSlice)) {
        return Object.freeze({
            form,
            command: form.id,
            prefix: "",
            from: info.at,
            to: info.at,
            inBlockHeader: hasDoTail,
            inline: parsed.inline,
            indent: indentLen(info.lineText),
            line: info.line,
        })
    }

    const partial = /^[ \t]+([A-Za-z0-9_.-]+)$/.exec(parsed.argSlice)
    if (!partial) return null
    const prefix = partial[1]
    return Object.freeze({
        form,
        command: form.id,
        prefix,
        from: info.at - prefix.length,
        to: info.at,
        inBlockHeader: hasDoTail,
        inline: parsed.inline,
        indent: indentLen(info.lineText),
        line: info.line,
    })
}

export function openSlotAt(docText, offset, { allowBareCommand = false } = {}) {
    return openSlotOnLine(lineInfoAt(docText, offset), allowBareCommand)
}

export function openSlotOnLine(info, allowBareCommand = false) {
    const before = info.lineText.slice(0, info.col)
    const after = info.lineText.slice(info.col)
    const parsed = extractStatementPrefix(before, allowBareCommand && (!after || /^[ \t]+#/.test(after)))
    if (!parsed) return null
    const form = formOf(parsed.cmd)
    if (!form) return null
    const bareCommand = parsed.argSlice === ""
    if (bareCommand && (form.branching || form.wrap)) return null

    const trailingSpace = /[ \t]$/.test(before)
    const hasDoTail = Boolean(form.wrap && /^[ \t]*do(?:[ \t]*(?:#.*)?)?$/.test(after))
    const emptyAfter = /^[ \t]*(?:#.*)?$/.test(after)
    if (form.wrap ? !hasDoTail : !emptyAfter) return null

    const filled = tokenizeArgs(parsed.argSlice)
    if (filled === null) return null

    if (form.shape === "law") {
        if (!emptyAfter) return null
        if (filled.length === 0) {
            if (!trailingSpace) return null
            return Object.freeze({
                form,
                command: form.id,
                argIndex: 0,
                filled: Object.freeze([]),
                slot: form.slots[0] ?? null,
                isLastSlot: false,
                inBlockHeader: false,
                inline: parsed.inline,
                indent: indentLen(info.lineText),
                line: info.line,
                from: info.at,
                to: info.at,
                optional: false,
                needsLeadingSpace: false,
                isBranching: form.branching === true,
            })
        }
        const binding = /^[ \t]+[A-Za-z_][\w-]*[ \t]*=[ \t]*$/.test(parsed.argSlice)
        if (binding || (filled.length === 1 && IDENT_TOKEN.test(filled[0]))) {
            if (!binding && trailingSpace && /^[A-Z]/.test(filled[0])) return null
            return Object.freeze({
                form,
                command: form.id,
                argIndex: 1,
                filled: Object.freeze(filled),
                slot: binding ? Object.freeze({ name: "value", kind: "scalar", seed: form.slots.at(-1).seed }) : form.slots[1],
                isLastSlot: true,
                inBlockHeader: false,
                inline: parsed.inline,
                indent: indentLen(info.lineText),
                line: info.line,
                from: info.at,
                to: info.at,
                optional: !binding,
                needsLeadingSpace: !trailingSpace,
                isBranching: false,
            })
        }
        return null
    }

    const required = requiredSlotsOf(form)
    if (required.length === 0) return null

    if (POINT_COMMANDS.has(form.id) && filled.length === 1 && isPointToken(filled[0])) {
        return null
    }

    const argIndex = filled.length
    if (argIndex < required.length) {
        if (!trailingSpace && !bareCommand) return null
        const slot = required[argIndex]
        const isLastSlot = argIndex === required.length - 1
        return Object.freeze({
            form,
            command: form.id,
            argIndex,
            filled: Object.freeze(filled),
            slot,
            isLastSlot,
            inBlockHeader: hasDoTail,
            inline: parsed.inline,
            indent: indentLen(info.lineText),
            line: info.line,
            from: info.at,
            to: info.at,
            optional: false,
            needsLeadingSpace: bareCommand,
            isBranching: form.branching === true && argIndex === 0,
        })
    }

    const optionalSlots = form.slots.filter((slot) => slot.optional === true)
    if (optionalSlots.length === 0) return null
    if (form.wrap && !hasDoTail) return null

    const optIndex = argIndex - required.length
    const lastOpt = optionalSlots[optionalSlots.length - 1]
    const slot = optIndex < optionalSlots.length
        ? optionalSlots[optIndex]
        : (Array.isArray(lastOpt?.variadic) ? lastOpt : null)
    if (!slot) return null
    if (slot.whenEvent === true && !(filled.length === 1 && QUOTED_TOKEN.test(filled[0]))) {
        return null
    }

    return Object.freeze({
        form,
        command: form.id,
        argIndex,
        filled: Object.freeze(filled),
        slot,
        isLastSlot: !Array.isArray(slot.variadic),
        inBlockHeader: hasDoTail,
        inline: parsed.inline,
        indent: indentLen(info.lineText),
        line: info.line,
        from: info.at,
        to: info.at,
        optional: true,
        needsLeadingSpace: !trailingSpace,
        isBranching: false,
    })
}

export function bareCommandSlotAt(docText, offset) {
    const open = openSlotAt(docText, offset, { allowBareCommand: true })
    return open?.needsLeadingSpace && !open.optional ? open : null
}

const bodyJumpBelow = (docText, info, baseIndent, trim) => {
    const excess = trim ? trim.to - trim.from : 0
    const bodyIndent = baseIndent + 2
    const openBody = () => Object.freeze({
        kind: "insert-body",
        at: info.lineEnd,
        insert: `\n${" ".repeat(bodyIndent)}`,
        targetOffset: info.lineEnd - excess + 1 + bodyIndent,
        indent: bodyIndent,
        bodyEmpty: true,
        trim,
    })
    const nextLine = info.lines ? info.lines[info.lineIndex + 1] : info.nextLine
    if (nextLine === undefined) return openBody()
    const nextLineStart = info.lineEnd + (
        docText[info.lineEnd] === "\r" && docText[info.lineEnd + 1] === "\n" ? 2 : 1
    )
    if (/^[ \t]*end\b/.test(nextLine)) {
        return openBody()
    }
    if (nextLine.trim() === "") {
        if (nextLine.length < bodyIndent) {
            const pad = " ".repeat(bodyIndent - nextLine.length)
            return Object.freeze({
                kind: "pad-body",
                at: nextLineStart + nextLine.length,
                insert: pad,
                targetOffset: nextLineStart - excess + bodyIndent,
                indent: bodyIndent,
                bodyEmpty: true,
                trim,
            })
        }
        return Object.freeze({
            kind: "jump",
            targetOffset: nextLineStart - excess + nextLine.length,
            indent: nextLine.length,
            bodyEmpty: true,
            trim,
        })
    }
    return openBody()
}

export function blockHeaderJumpAt(docText, offset) {
    return headerJumpOnLine(lineInfoAt(docText, offset), docText)
}

export function headerJumpOnLine(info, docText = "") {
    const before = info.lineText.slice(0, info.col)
    const after = info.lineText.slice(info.col)
    if (!/^[ \t]*do[ \t]*(?:#.*)?$/.test(after)) return null
    const head = /^([ \t]*)([A-Za-z_][\w-]*)([ \t]+.+)$/.exec(before)
    if (!head) return null
    const form = formOf(head[2])
    if (!form || !form.wrap) return null
    if (!head[3].trim()) return null

    const afterHasSpace = /^[ \t]/.test(after)
    if (!afterHasSpace && !/[ \t]$/.test(before)) return null
    const repeated = afterHasSpace && /\S[ \t]+do$/.test(head[3])
    const gap = (repeated ? /[ \t]+do$/ : /[ \t]+$/).exec(before)?.[0].length ?? 0
    const excess = afterHasSpace ? gap : Math.max(0, gap - 1)
    const trim = excess > 0 ? Object.freeze({ from: info.at - excess, to: info.at }) : null

    return bodyJumpBelow(docText, info, head[1].length, trim)
}

function blockLine(source, offset) {
    if (typeof source?.lineAt === "function") {
        const row = source.lineAt(offset)
        return {
            doc: source, line: row.number, lineStart: row.from, lineEnd: row.to,
            lineText: row.text, col: offset - row.from, at: offset,
            get nextLine() { return row.number < source.lines ? source.line(row.number + 1).text : undefined },
        }
    }
    const info = lineInfoAt(source, offset)
    const doc = { lines: info.lines.length, line: n => ({ text: info.lines[n - 1] }) }
    return { ...info, doc }
}

export function blockOpenAt(docText, offset) {
    return blockOpening(blockLine(docText, offset), docText)
}

function blockOpening(info, text) {
    const before = info.lineText.slice(0, info.col)
    const after = info.lineText.slice(info.col)
    if (!/^[ \t]*(?:#.*)?$/.test(after)) return null
    const head = /^([ \t]*)([A-Za-z_][\w-]*)[ \t]+.*\S.*[ \t]do$/.exec(before)
    if (!head) return null
    const form = formOf(head[2])
    if (!form || !form.wrap) return null
    if (blockDelta(info.lineText) <= 0) return null

    const room = blockAround(info.doc, info.line, info.lineText)
    if (!room) return null
    const baseIndent = head[1].length
    if (!room.enoughEnds || indentLen(info.doc.line(room.closer).text) < baseIndent) {
        const bodyIndent = baseIndent + 2
        const insert = `\n${" ".repeat(bodyIndent)}\n${" ".repeat(baseIndent)}end`
        return Object.freeze({
            kind: "pair-end",
            command: form.id,
            line: info.line,
            indent: baseIndent,
            bodyIndent,
            at: info.lineEnd,
            insert,
            cursorOffset: info.lineEnd + 1 + bodyIndent,
            ghostText: " … end",
            bodyEmpty: true,
        })
    }

    return bodyJumpBelow(text, info, baseIndent, null)
}

export function finishBlockHeader(doc, info) {
    const before = info.lineText.slice(0, info.col)
    const match = /^\s*([\w-]+)\s+.*\S\s+d$/.exec(before)
    if (!match || !formOf(match[1])?.wrap || /\bdo\s/.test(before)) return null
    const after = /^(?:[ \t]+do|o)?([ \t]*(?:#.*)?)$/.exec(info.lineText.slice(info.col))
    if (!after || /[=+*/^%<>&|~,(-]\s+d$/.test(before)) return null
    const header = before + "o"
    if (!statementHeads(header, new Set()).heads.length) return null
    const lineText = header + after[1]
    const lineEnd = info.lineStart + lineText.length
    const block = blockOpening({ ...info, doc, lineText, lineEnd, col: header.length }, doc)
    if (!block) return null
    const from = info.at - 1
    const pad = block.kind === "pad-body" ? "\n" + info.nextLine : ""
    const text = "do" + after[1] + pad + (block.insert ?? "")
    return Object.freeze({
        from, to: info.lineEnd + pad.length,
        tail: info.lineEnd - after[1].length,
        text, cursorOffset: (block.cursorOffset ?? block.targetOffset) - from,
    })
}
export function blockScaffoldAt(docText, offset) {
    const info = blockLine(docText, offset)
    if (info.at !== info.lineEnd) return null
    const head = /^[ \t]*([A-Za-z_][\w-]*)(.*)$/.exec(info.lineText)
    const form = head && formOf(head[1])
    if (!form?.wrap || (!form.branching && form.slots[0]?.kind !== "name")) return null
    const args = tokenizeArgs(head[2])
    if (!args || args.includes(form.wrap.open)) return null
    if (!form.branching && args.some(arg => !IDENT_TOKEN.test(arg))) return null

    const gap = /[ \t]$/.test(info.lineText) ? "" : " "
    const anchor = offset + gap.length
    const slot = form.slots[0]
    const seed = args.length || form.branching ? "" : String(slot.seed)
    const suffix = `${gap}${seed} ${form.wrap.open}`
    const probe = args.length ? suffix : `${gap}${slot.seed} ${form.wrap.open}`
    const lineText = info.lineText + probe
    const lineEnd = offset + probe.length
    const open = blockOpening({ ...info, lineText, lineEnd, at: lineEnd, col: lineText.length }, docText)
    if (!open || (args.length && !openSlotOnLine({ ...info, lineText, at: anchor, col: anchor - info.lineStart })?.optional)) return null
    return {
        changes: { from: offset, insert: suffix + (open.kind === "pair-end" ? open.insert : "") },
        selection: { anchor, head: anchor + seed.length },
    }
}

const structuralIndentAt = (lines, lineIndex) => {
    let depth = 0
    for (let i = 0; i <= lineIndex && i < lines.length; i++) {
        depth += blockDelta(lines[i])
    }
    return Math.max(0, depth) * 2
}

const lineStartsOf = (text, lines) => {
    const starts = []
    let pos = 0
    for (let i = 0; i < lines.length; i++) {
        starts.push(pos)
        pos += lines[i].length
        pos += text[pos] === "\r" && text[pos + 1] === "\n" ? 2 : 1
    }
    return starts
}

const onlyIndentBefore = ({ lineText, col }) => !lineText.slice(0, col).trim()

function checkedWrapTarget(lines, start, end) {
    const fromLine = start.lineIndex
    const toLine = end.lineIndex > fromLine && onlyIndentBefore(end) ? end.lineIndex - 1 : end.lineIndex
    const rows = classify(lines, toLine + 1)
    for (let line = fromLine; line <= toLine; line++) {
        if (rows[line]?.role !== ROLE.code) return null
    }
    if (!isBalancedBlockRange(lines, fromLine, toLine)) return null
    return Object.freeze({ from: start.at, to: end.at, fromLine, toLine })
}

export function controlWrapTarget(docText, from, to) {
    if (typeof docText !== "string" || !Number.isFinite(from) || !Number.isFinite(to)) return null
    const start = lineInfoAt(docText, from)
    const end = lineInfoAt(docText, Math.max(from, to))
    if (!docText.slice(start.at, end.at).trim()) return null
    if (!onlyIndentBefore(start)) return null
    if (!onlyIndentBefore(end) && !/^[ \t]*(?:#.*)?$/.test(end.lineText.slice(end.col))) return null
    return checkedWrapTarget(start.lines, start, end)
}

export function applyControlWrap(docText, selection, formOrId, values = []) {
    const text = String(docText ?? "")
    const form = typeof formOrId === "string" ? formOf(formOrId) : formOrId
    if (!form) return null
    const open = form.wrap?.open ?? "do"
    const close = form.wrap?.close ?? "end"
    const lines = splitLines(text)
    const starts = lineStartsOf(text, lines)

    const selFrom = Math.max(0, Math.min(text.length, selection?.from ?? 0))
    const selTo = Math.max(selFrom, Math.min(text.length, selection?.to ?? selFrom))
    const selectedText = text.slice(selFrom, selTo)
    const hasSelection = selectedText.trim().length > 0

    const fromInfo = lineInfoAt(text, selFrom)
    const toInfo = lineInfoAt(text, selTo)

    const cleanedValues = (Array.isArray(values) ? values : [])
        .filter((v) => v !== undefined && v !== null && v !== "" && v !== "?")
        .map((v) => String(v))
    const argList = cleanedValues.length > 0
        ? cleanedValues
        : requiredSlotsOf(form).map((slot) => String(slot.seed))
    const argText = argList.length > 0 ? ` ${argList.join(" ")}` : ""

    if (hasSelection) {
        const target = checkedWrapTarget(lines, fromInfo, toInfo)
        if (!target) return null
        const { fromLine, toLine } = target

        const bodyLines = lines.slice(fromLine, toLine + 1)
        const from = starts[fromLine]
        const to = starts[toLine] + lines[toLine].length
        let baseIndent = Infinity
        const indentedBody = bodyLines.map(line => {
            if (!line.trim()) return line
            baseIndent = Math.min(baseIndent, indentLen(line))
            return `  ${line}`
        })
        const pad = " ".repeat(Number.isFinite(baseIndent) ? baseIndent : structuralIndentAt(lines, fromLine))
        const head = `${pad}${form.id}${argText} ${open}`
        const structure = [head, ...indentedBody, `${pad}${close}`]
        if (form.wrap?.callTail && argList.length > 0) {
            structure.push(`${pad}${argList.join(" ")}`)
        }
        const insert = structure.join("\n")
        const lastBodyOffset = head.length + 1 + indentedBody.join("\n").length
        return Object.freeze({
            from,
            to,
            insert,
            cursorOffset: from + lastBodyOffset,
            hasBody: true,
            flashFromLine: fromLine,
            flashToLine: fromLine + structure.length - 1,
        })
    }

    const baseIndent = structuralIndentAt(lines, fromInfo.lineIndex)
    const pad = " ".repeat(baseIndent)
    const head = `${pad}${form.id}${argText} ${open}`
    const emptyBody = `${pad}  `
    const structure = [head, emptyBody, `${pad}${close}`]
    if (form.wrap?.callTail && argList.length > 0) {
        structure.push(`${pad}${argList.join(" ")}`)
    }
    const blank = selFrom === selTo && !fromInfo.lineText.trim()
    const from = blank ? fromInfo.lineStart : selFrom === selTo ? fromInfo.lineEnd : selFrom
    const lead = blank ? "" : "\n"
    const insert = lead + structure.join("\n")
    const flashFromLine = fromInfo.lineIndex + lead.length
    return Object.freeze({
        from,
        to: selFrom === selTo ? fromInfo.lineEnd : selTo,
        insert,
        cursorOffset: from + lead.length + head.length + 1 + emptyBody.length,
        hasBody: false,
        flashFromLine,
        flashToLine: flashFromLine + structure.length - 1,
    })
}

export const SCRUB_BY_KIND = Object.freeze({
    duration: Object.freeze({ step: 0.1, decimals: 1, min: 0, max: null, halfSpan: 2 }),
    speed: Object.freeze({ step: 10, decimals: 0, min: 0, max: null, halfSpan: 100 }),
    size: Object.freeze({ step: 0.5, decimals: 1, min: 0.5, max: 50, halfSpan: 10 }),
    count: Object.freeze({ step: 1, decimals: 0, min: 1, max: null, halfSpan: 12 }),
    angle: Object.freeze({ step: 1, decimals: 0, min: null, max: null, halfSpan: 90 }),
    length: Object.freeze({ step: 1, decimals: 0, min: null, max: null, halfSpan: 100 }),
})

export function scrubSpecForCommand(name) {
    const form = formOf(name)
    if (!form || form.shape === "law") return null
    const firstSlot = form.slots[0]
    if (!firstSlot) return null
    return SCRUB_BY_KIND[firstSlot.kind] ?? null
}

const PARAM_AFFINITY = Object.freeze({
    length: /^(size|len|length|step|dist|distance|side|width|height|radius|r|d|l|s)$/i,
    angle: /^(angle|ang|deg|degrees|turn|rot|a|theta)$/i,
    count: /^(n|count|times|steps|sides|reps|k|i|m)$/i,
    size: /^(size|scale|bold|weight|width|s)$/i,
    duration: /^(time|t|wait|sec|dt|delay)$/i,
    speed: /^(speed|rate|v|vel)$/i,
    color: /^(color|colour|col|ink|hue|c)$/i,
    text: /^(text|msg|message|label|name|str)$/i,
})

export function pickMatchingParam(kind, params) {
    if (!Array.isArray(params) || params.length === 0) return null
    const pattern = PARAM_AFFINITY[kind]
    if (!pattern) return null
    for (const name of params) {
        if (typeof name === "string" && pattern.test(name)) return name
    }
    return null
}
