function lineNumberAt(text, offset) {
    let line = 1
    const end = Math.max(0, Math.min(text.length, offset))
    for (let i = 0; i < end; i++) {
        if (text.charCodeAt(i) === 10) line += 1
    }
    return line
}

function clampAnchor(docLength, anchor) {
    if (!anchor || typeof anchor !== "object") return { from: docLength, to: docLength }
    const rawFrom = Number.isInteger(anchor.from) ? anchor.from : docLength
    const rawTo = Number.isInteger(anchor.to) ? anchor.to : rawFrom
    const from = Math.max(0, Math.min(docLength, rawFrom))
    const to = Math.max(from, Math.min(docLength, rawTo))
    return { from, to }
}

export function extractPeerSnippet(peerDoc, selection = null) {
    if (typeof peerDoc !== "string" || peerDoc.trim().length === 0) return null
    const { from, to } = clampAnchor(peerDoc.length, selection ?? { from: 0, to: 0 })
    if (to > from) {
        const chosen = peerDoc.slice(from, to)
        return chosen.trim().length > 0 ? chosen : null
    }
    let lineStart = from
    while (lineStart > 0 && peerDoc.charCodeAt(lineStart - 1) !== 10) lineStart -= 1
    let lineEnd = from
    while (lineEnd < peerDoc.length && peerDoc.charCodeAt(lineEnd) !== 10) lineEnd += 1
    const line = peerDoc.slice(lineStart, lineEnd)
    return line.trim().length > 0 ? line : null
}

export function buildPeerProposal({
    coreDoc,
    anchor = null,
    snippet,
    peerAddr = null,
    drafting = false,
    docRevision = 0,
    selectionSignature = null,
    id = null,
} = {}) {
    if (typeof coreDoc !== "string" || typeof snippet !== "string") return null
    if (snippet.trim().length === 0) return null

    const { from, to } = clampAnchor(coreDoc.length, anchor)
    const replacing = to > from
    const prefix = coreDoc.slice(0, from)
    const suffix = coreDoc.slice(to)

    let insertText = snippet
    if (!replacing && from > 0 && prefix.charCodeAt(prefix.length - 1) !== 10 && !insertText.startsWith("\n")) {
        const lineStart = prefix.lastIndexOf("\n") + 1
        if (prefix.slice(lineStart).trim().length > 0) insertText = `\n${insertText}`
    }
    const needsTrailingNewline = suffix.length > 0 &&
        !insertText.endsWith("\n") &&
        suffix.charCodeAt(0) !== 10 &&
        suffix.slice(0, suffix.indexOf("\n") === -1 ? suffix.length : suffix.indexOf("\n")).trim().length > 0
    const splicedInsert = needsTrailingNewline ? `${insertText}\n` : insertText

    const candidateDoc = `${prefix}${splicedInsert}${suffix}`
    const snippetStart = from + (insertText.startsWith("\n") && !snippet.startsWith("\n") ? 1 : 0)
    const trimmedLen = snippet.replace(/\n+$/, "").length
    const snippetEnd = Math.max(snippetStart, snippetStart + Math.max(0, trimmedLen - 1))

    const line = lineNumberAt(candidateDoc, snippetStart)
    const endLine = lineNumberAt(candidateDoc, snippetEnd)
    const proposalId = id ?? `peer:${peerAddr ?? "local"}:${docRevision}:${from}-${to}`

    return Object.freeze({
        id: proposalId,
        candidateDoc,
        focus: Object.freeze({ line, endLine }),
        proposalMeta: Object.freeze({
            id: proposalId,
            kind: peerAddr != null ? "peer-fork" : "tail",
            ghostText: splicedInsert,
            replacement: splicedInsert,
            anchor: Object.freeze({ from, to }),
            context: Object.freeze({
                docRevision,
                selectionSignature: selectionSignature ?? `${from}-${to}`,
                peerAddr,
                drafting: Boolean(drafting),
            }),
        }),
    })
}
