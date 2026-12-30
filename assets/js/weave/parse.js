import { MEADOW_MARK, CELL_MARK } from "../turtling/parse.js"

function rewritePortals(text) {
    return text.replace(
        /\[\[id:([^\]\[]+)\](\[[^\]]*\])?\]/g,
        (_, id, desc) => `[[${id}]${desc || ''}]`,
    )
}

function headlineText(line) {
    const m = line.match(/^\*+\s+(.*)$/)
    return m ? m[1].replace(/\s*\*+\s*$/, '').trim() : null
}

function foldHeadline(line) {
    if (!/^\*+\s/.test(line)) return line
    return line.replace(/\s+\*+\s*$/, '')
}

export function transpile(orgText) {
    const lines = String(orgText ?? '').split(/\r\n|\r|\n/)
    let id = null
    let title = null
    let topHeadline = null

    let mode = 'body'
    const prose = []
    const out = []

    const flushProse = () => {

        while (prose.length && prose[0] === '') prose.shift()
        while (prose.length && prose[prose.length - 1] === '') prose.pop()
        if (!prose.length) return
        out.push(MEADOW_MARK)
        for (const p of prose) out.push(p)
        out.push(MEADOW_MARK)
        prose.length = 0
    }

    for (const raw of lines) {
        const trimmed = raw.trim()

        if (mode === 'drawer') {
            if (/^:END:\s*$/i.test(trimmed)) {
                mode = 'body'
                continue
            }
            if (id == null) {
                const m = trimmed.match(/^:ID:\s*(.+)$/i)
                if (m) id = m[1].trim()
            }
            continue
        }

        if (mode === 'quote') {
            if (/^#\+END_QUOTE/i.test(trimmed)) {
                mode = 'body'
                continue
            }

            prose.push(trimmed === '' ? '|' : `| ${rewritePortals(trimmed)}`)
            continue
        }

        if (mode === 'src') {
            if (/^#\+END_SRC/i.test(trimmed)) {
                prose.push(CELL_MARK)
                mode = 'body'
                continue
            }

            prose.push(raw.replace(/\s+$/, ''))
            continue
        }

        if (/^:PROPERTIES:\s*$/i.test(trimmed)) {
            mode = 'drawer'
            continue
        }
        if (/^#\+BEGIN_QUOTE/i.test(trimmed)) {
            mode = 'quote'
            continue
        }
        if (/^#\+BEGIN_SRC\b/i.test(trimmed)) {

            prose.push(CELL_MARK)
            mode = 'src'
            continue
        }
        if (/^#\+/i.test(trimmed)) {
            const m = trimmed.match(/^#\+title:\s*(.+)$/i)
            if (m && title == null) title = m[1].trim()

            continue
        }

        if (/^#(?:\s|$)/.test(trimmed)) continue

        if (trimmed === '') {

            if (prose.length) prose.push('')
            continue
        }

        if (topHeadline == null && /^\*+\s/.test(trimmed)) {
            topHeadline = headlineText(trimmed)
        }

        const ink = /^\*+\s/.test(trimmed)
            ? foldHeadline(rewritePortals(trimmed))
            : rewritePortals(trimmed)
        prose.push(ink)
    }

    if (mode === 'src') prose.push(CELL_MARK)
    flushProse()

    return {
        id,
        title: title ?? topHeadline,
        source: out.join('\n'),
    }
}
