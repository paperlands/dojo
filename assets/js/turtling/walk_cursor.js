import { expressionSites } from './parse.js'

const BLOCK_TYPES = new Set(['Loop', 'When', 'Define', 'Ambient'])
export const isWalkBlock = node => BLOCK_TYPES.has(node.type)
const BINDING_TYPES = new Set(['Existence', 'Declaration', 'Law'])

const lineInt = n => Number.isSafeInteger(n) && n > 0

export function indexWalkCursor(ast) {
    if (!ast?.length) return null
    const starts = new Set()
    const byLine = new Map()

    function visit(nodes) {
        for (const node of nodes) {
            const span = node?.span
            if (!span || !lineInt(span.line) || !lineInt(span.endLine) || span.endLine < span.line) return false
            if (starts.has(span.line)) return false
            starts.add(span.line)

            if (node.type === 'Error') return false
            if (node.type === 'Empty') {
                if (node.meta?.cellFence || node.meta?.meadow) return false
                continue
            }

            const entry = Object.freeze({
                line: span.line,
                endLine: span.endLine,
                binding: BINDING_TYPES.has(node.type),
                sites: node.type === 'Law' && expressionSites(ast, node),
            })
            byLine.set(span.line, entry)

            if (isWalkBlock(node)) {
                if (!visit(node.children ?? [])) return false
                if (span.endLine > span.line) {
                    if (starts.has(span.endLine)) return false
                    starts.add(span.endLine)
                    byLine.set(span.endLine, entry)
                }
            }
        }
        return true
    }

    return visit(ast) ? Object.freeze({ byLine }) : null
}

function normalizeSelectionInput(selection) {
    if (lineInt(selection)) return [{ line: selection, endLine: selection }]
    if (Array.isArray(selection)) return selection
    if (selection && lineInt(selection.line)) {
        const endLine = lineInt(selection.endLine) ? selection.endLine : selection.line
        return [{ ...selection, endLine: Math.max(selection.line, endLine) }]
    }
    return []
}

function addRange(set, from, to) {
    for (let ln = from; ln <= to; ln++) set.add(ln)
}

function selectedTerms(sites, ranges, line) {
    const selected = new Set()
    for (const range of ranges) {
        if (range === line || (range.line < line && line <= range.endLine)) return null
        if (range.line !== line) continue
        let { column, endColumn, text } = range
        if (!(column < endColumn)) return null
        while (column < endColumn && /\s/.test(text?.[column])) column++
        while (column < endColumn && /\s/.test(text?.[endColumn - 1])) endColumn--
        if (column === endColumn) return null
        const site = sites.find(({ from, to }) => from <= column && endColumn <= to)
        if (!site) return null
        selected.add(site.index)
    }
    return selected.size ? [...selected].sort((a, b) => a - b) : null
}

export function resolveSelection(index, selection) {
    if (!index?.byLine) return null
    const raw = normalizeSelectionInput(selection)
    if (!raw.length) return null

    const lines = new Set()
    for (const item of raw) {
        if (lineInt(item)) {
            lines.add(item)
            continue
        }
        if (!lineInt(item?.line)) continue
        const to = lineInt(item.endLine) && item.endLine >= item.line ? item.endLine : item.line
        addRange(lines, item.line, to)
    }
    if (!lines.size) return null

    const coveredLines = new Set()
    for (const line of lines) {
        const entry = index.byLine.get(line)
        if (!entry) continue
        addRange(coveredLines, entry.line, entry.endLine)
    }
    if (!coveredLines.size) return null

    let hasBindings = false, through = 0
    const runs = [], statements = new Set()
    for (const line of [...coveredLines].sort((a, b) => a - b)) {
        const entry = index.byLine.get(line)
        if (entry?.binding) hasBindings = true
        if (entry && line > through) {
            statements.add(line)
            through = entry.endLine
        }
        const last = runs[runs.length - 1]
        if (last && line <= last.to + 1) last.to = Math.max(last.to, line)
        else runs.push({ from: line, to: line })
    }

    const frozenRuns = Object.freeze(runs.map(({ from, to }) => Object.freeze({ from, to })))
    const terms = new Map()
    for (const line of coveredLines) {
        const sites = index.byLine.get(line)?.sites
        const selected = sites && selectedTerms(sites, raw, line)
        if (selected) terms.set(line, selected)
    }
    const signature = 'R:' + frozenRuns.map(({ from, to }) => `${from}-${to}`).join(',') +
        [...terms].map(([line, indices]) => `:${line}[${indices}]`).join('')

    return Object.freeze({
        coveredLines,
        statements,
        runs: frozenRuns,
        hasBindings,
        signature, terms,
    })
}
