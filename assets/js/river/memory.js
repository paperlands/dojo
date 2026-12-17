import { createStorage } from "../terminal/storage.js"

function perWork(namespace, canon) {
    const store = createStorage(namespace)
    const bag = () => {
        const raw = store.load()
        return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}
    }

    return {

        read: (workId) => (workId ? canon(bag()[workId]) : null),

        write: (workId, value) => {
            if (!workId) return
            const next = value == null ? null : canon(value)
            if (next == null && value != null) return
            const b = bag()
            if (next != null) b[workId] = next
            else if (workId in b) delete b[workId]
            else return
            store.save(b)
        },
    }
}

const asText = (raw) => (typeof raw === "string" ? raw : null)

const asDraft = (raw) =>
    typeof raw?.from === "string" && raw.from && typeof raw.text === "string"
        ? {
            from: raw.from,
            text: raw.text,
            title: typeof raw.title === "string" ? raw.title : "",
            face: null,
        }
        : null

export const { read: readHead, write: writeHead } =
    perWork("@paperlands.river.heads", asText)

export const { read: readDraft, write: writeDraft } =
    perWork("@paperlands.river.drafts", asDraft)
