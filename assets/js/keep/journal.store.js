import { stamp as ambientStamp } from "../utils/stamp.js"
import { name, read, unshaped } from "./entry.js"
import { genesisBytes } from "./genesis.js"
import { hashBytes } from "./hash.js"
import { signingHand, keepProof, checkKeepProof, publicCredential } from "./auth.js"

const DB_NAME = "dojo-keep"

const DEFAULT_BLOB_CAP = 32 * 1024 * 1024
function typed(code, message) {
    const error = new Error(message)
    error.code = code
    return error
}

function compatibleKey(key) {
    return key != null && key.type === "private" && key.extractable === false &&
        key.algorithm?.name === "ECDSA" && key.algorithm?.namedCurve === "P-256"
}

const supportsGenesis = (genesis) => {
    try {
        publicCredential(genesis)
        return true
    } catch {
        return false
    }
}

const usableHand = (genesis, key, crypto) =>
    crypto?.subtle != null && compatibleKey(key) && supportsGenesis(genesis)

const SELF_KEY = "genesis"
const SIGNING_KEY = "signing-key"
const PRIOR_KEY = "genesis-prior:"
const BLOB_USAGE = "blob-usage-v1"

export function createEngine(opts = {}) {
    const idb = opts.idb ?? globalThis.indexedDB
    if (!idb) throw new Error("journal: no indexedDB (and none injected)")
    const KeyRange = opts.KeyRange ?? globalThis.IDBKeyRange
    if (!KeyRange) throw new Error("journal: no IDBKeyRange (and none injected)")
    const dbName = opts.dbName ?? DB_NAME
    const crypto = opts.crypto ?? globalThis.crypto
    const random =
        opts.random ??
        (globalThis.crypto?.getRandomValues?.bind(globalThis.crypto) ?? null)
    if (!random) throw new Error("journal: no random (and none injected)")
    const stampFn = opts.stamp ?? ambientStamp
    const blobCap = opts.blobCap ?? DEFAULT_BLOB_CAP

    let dbp = null

    let db = null
    let closed = false
    function open() {
        if (closed) return Promise.reject(new Error("journal: closed"))
        if (!dbp) dbp = openAt(idb, dbName, {
            isClosed: () => closed,
            onOpen(d) {
                d.onversionchange = () => {
                    d.close()
                    if (db === d) { db = null; dbp = null }
                }
                db = d
            },
        })
        return dbp
    }

    async function withStore(storeNames, mode, fn) {
        const d = await open()
        const tx = d.transaction(storeNames, mode)

        const committed = whenCommitted(tx)
        try {
            const result = await fn(tx)
            await committed
            return result
        } catch (err) {
            try {
                tx.abort?.()
            } catch {

            }

            void committed.catch(() => {})
            throw err
        }
    }

    async function put(bytes, extras = {}) {
        if (typeof bytes !== "string") {
            throw new TypeError("journal.put: bytes must be the entry string")
        }
        const id = name(bytes)
        const value = read(bytes)

        const missing = unshaped(value)
        if (missing) {
            throw new TypeError(
                `journal.put: ${missing} will never project — refuse silent loss`,
            )
        }

        const root = value.root
        const ts = value.ts
        const { image, source } = extras
        const imageDigest = await digestOfImage(image)
        const evidence = await putProof(bytes, root, extras)

        if (extras.authored === true && evidence != null) {
            await checkKeepProof(bytes, evidence, crypto)
        }

        const stores = ["log", "blobs", "source"]
        if (extras.authored === true || image != null) stores.push("self")
        let measure = false
        await withStore(stores, "readwrite", async (tx) => {

            if (extras.authored === true) {
                const self = tx.objectStore("self")
                const birth = await idbReq(self.get(SELF_KEY))
                const key = await idbReq(self.get(SIGNING_KEY))
                if (birth == null || name(birth) !== root || key == null) {
                    throw typed("stale-hand", "keep: stale hand; no bytes were written")
                }
            }
            const log = tx.objectStore("log")
            const blobs = tx.objectStore("blobs")
            const sources = tx.objectStore("source")

            const existing = await idbReq(log.get(id))
            const row = existing ?? { id, message: bytes, root, ts, local: 1 }
            if (evidence != null && !row.proof) row.proof = evidence
            if (!existing || evidence != null) log.put(row)

            if (image != null) {
                const self = tx.objectStore("self")
                const [key, count, usage] = await Promise.all([
                    idbReq(blobs.getKey(id)), idbReq(blobs.count()), idbReq(self.get(BLOB_USAGE)),
                ])
                const bytes = count === 0 ? 0 : usage?.count === count ? usage.bytes : null
                const fresh = key === undefined
                if (fresh) {
                    blobs.put(image, id)
                    row.image_digest = imageDigest
                    log.put(row)
                }
                const total = Number.isSafeInteger(bytes) && bytes >= 0 ? bytes + (fresh ? blobSize(image) : 0) : null
                measure = total == null || total > blobCap
                if (measure) self.delete(BLOB_USAGE)
                else if (fresh) self.put({ count: count + 1, bytes: total }, BLOB_USAGE)
            }

            if (source !== undefined) {
                const sid = name(source)
                sources.put(source, sid)
            }
        })

        if (measure) await evictIfNeeded()
        return id
    }

    async function get(id) {

        return withStore(["log", "self"], "readonly", async (tx) => {
            const row = await idbReq(tx.objectStore("log").get(id))
            if (row) return row.message
            const self = tx.objectStore("self")
            const held = await idbReq(self.get(SELF_KEY))
            if (held != null && name(held) === id) return held
            const prior = await idbReq(self.get(PRIOR_KEY + id))
            return prior ?? undefined
        })
    }

    async function list(root, n = Infinity) {
        return withStore(["log"], "readonly", async (tx) => {
            const idx = tx.objectStore("log").index("by_root_ts")
            const range = KeyRange.bound(
                [root, -Infinity, -Infinity],
                [root, Infinity, Infinity],
            )
            return cursorCollect(idx.openCursor(range, "prev"), n)
        })
    }

    async function local(root, n = Infinity, { proved = false } = {}) {
        return withStore(["log"], "readonly", async (tx) => {
            const idx = tx.objectStore("log").index("by_root_local")
            const range = KeyRange.bound(
                [root, 1, -Infinity, -Infinity],
                [root, 1, Infinity, Infinity],
            )

            const keep = proved ? (row) => row.proof != null : null
            return cursorCollect(idx.openCursor(range, "prev"), n, keep)
        })
    }

    async function share(id, shared) {
        if (!shared || typeof shared.at !== "number") {
            throw new TypeError("journal.share: shared needs {at, node}")
        }
        return withStore(["log"], "readwrite", async (tx) => {
            const log = tx.objectStore("log")
            const row = await idbReq(log.get(id))
            if (!row) return false

            if (row.shared) return true
            const retained = shared.retained === false
                ? false
                : shared.retained && typeof shared.retained.image === "string"
                    ? { image: shared.retained.image }
                    : undefined
            row.shared = {
                at: shared.at,
                node: shared.node,
                ...(retained === undefined ? {} : { retained }),
            }
            row.local = 0
            log.put(row)
            return true
        })
    }

    async function image(id) {
        return withStore(["blobs"], "readonly", async (tx) => {
            return idbReq(tx.objectStore("blobs").get(id))
        })
    }

    async function source(sourceId) {
        return withStore(["source"], "readonly", async (tx) => {
            return idbReq(tx.objectStore("source").get(sourceId))
        })
    }

    async function putProof(bytes, root, { proof: candidate, authored = false }) {
        if (authored !== true && authored !== false) throw new TypeError("keep: authored must be boolean")
        if (candidate != null) {
            if (authored) throw new Error("keep: authoring and proof retention are separate intents")
            return checkKeepProof(bytes, candidate, crypto)
        }
        const held = await withStore(authored ? ["log", "self"] : ["log"], "readonly", async (tx) => {
            const row = await idbReq(tx.objectStore("log").get(name(bytes)))
            if (!authored) return { row }
            const self = tx.objectStore("self")
            const [birth, key] = await Promise.all([
                idbReq(self.get(SELF_KEY)),
                idbReq(self.get(SIGNING_KEY)),
            ])
            return { row, birth, key }
        })
        if (authored && (held.birth == null || name(held.birth) !== root)) {
            throw typed("stale-hand", "keep: cannot author another root")
        }
        if (held.row?.message === bytes && held.row.proof) return held.row.proof
        if (!authored) return null
        if (!usableHand(held.birth, held.key, crypto)) {
            throw typed("needs-hand", "keep: signing key unavailable; a keyless root needs a new signing hand")
        }
        return keepProof(bytes, held.birth, held.key, crypto)
    }

    async function proof(bytes) {
        if (typeof bytes !== "string") throw new TypeError("journal.proof: bytes must be text")
        const row = await withStore(["log"], "readonly", (tx) =>
            idbReq(tx.objectStore("log").get(name(bytes))))
        if (row?.message !== bytes || !row.proof) throw new Error("keep: no retained proof")
        return row.proof
    }

    async function hand() {
        return withStore(["self"], "readonly", async (tx) => {
            const self = tx.objectStore("self")
            const [birth, key] = await Promise.all([
                idbReq(self.get(SELF_KEY)),
                idbReq(self.get(SIGNING_KEY)),
            ])
            const root = typeof birth === "string" ? name(birth) : null
            if (crypto?.subtle == null) return { root, signing: "unavailable" }
            if (birth == null) return { root: null, signing: "none" }
            return { root, signing: usableHand(birth, key, crypto) ? "ready" : "keyless" }
        })
    }

    async function roots() {
        return withStore(["self"], "readonly", async (tx) => {
            const self = tx.objectStore("self")
            const [birth, keys] = await Promise.all([
                idbReq(self.get(SELF_KEY)),
                idbReq(self.getAllKeys()),
            ])
            let active = null
            const seen = new Set()
            if (typeof birth === "string") {
                active = name(birth)
                seen.add(active)
            }
            const priors = []
            for (let i = 0; i < keys.length; i++) {
                const key = keys[i]
                if (typeof key !== "string" || !key.startsWith(PRIOR_KEY)) continue
                const value = await idbReq(self.get(key))
                if (typeof value !== "string") continue
                const root = key.slice(PRIOR_KEY.length)
                if (!root || name(value) !== root || seen.has(root)) continue
                seen.add(root)
                priors.push(root)
            }
            priors.sort()
            return { active, prior: priors }
        })
    }

    async function newHand({ expectedRoot } = {}) {
        const read = () => withStore(["self"], "readonly", async (tx) => {
            const self = tx.objectStore("self")
            return {
                birth: await idbReq(self.get(SELF_KEY)),
                key: await idbReq(self.get(SIGNING_KEY)),
            }
        })
        const seat = async (tx, hand) => {
            const self = tx.objectStore("self")
            const birth = await idbReq(self.get(SELF_KEY))
            const key = await idbReq(self.get(SIGNING_KEY))
            const current = typeof birth === "string" ? name(birth) : null
            if (current !== (expectedRoot ?? null)) throw typed("stale-hand", "keep: stale hand")
            if (usableHand(birth, key, crypto)) return { root: current, changed: false }
            const bytes = genesisBytes(random, stampFn(), hand.auth)
            if (birth != null) self.put(birth, PRIOR_KEY + current)
            self.put(bytes, SELF_KEY)
            self.put(hand.privateKey, SIGNING_KEY)
            return { root: name(bytes), changed: true, archived: current }
        }

        const before = await read()
        const current = typeof before.birth === "string" ? name(before.birth) : null
        if (current !== (expectedRoot ?? null)) throw typed("stale-hand", "keep: stale hand")
        if (usableHand(before.birth, before.key, crypto)) return { root: current, changed: false }
        const next = await signingHand(crypto)
        return withStore(["self"], "readwrite", (tx) => seat(tx, next))
    }

    async function genesis() {
        const held = await withStore(["self"], "readonly", (tx) =>
            idbReq(tx.objectStore("self").get(SELF_KEY)))
        if (held != null) return held

        const hand = await signingHand(crypto)
        return withStore(["self"], "readwrite", async (tx) => {
            const self = tx.objectStore("self")
            const held = await idbReq(self.get(SELF_KEY))
            if (held != null) return held

            const bytes = genesisBytes(random, stampFn(), hand.auth)
            self.put(bytes, SELF_KEY)
            self.put(hand.privateKey, SIGNING_KEY)
            return bytes
        })
    }

    async function evictIfNeeded() {
        await withStore(["log", "blobs", "self"], "readwrite", async (tx) => {
            const log = tx.objectStore("log")
            const blobs = tx.objectStore("blobs")
            const keys = await idbReq(blobs.getAllKeys())

            const shared = []
            let total = 0
            for (const id of keys) {
                const blob = await idbReq(blobs.get(id))
                if (!blob) continue
                const size = blobSize(blob)
                total += size
                const row = await idbReq(log.get(id))

                if (row?.local === 0 && typeof row.image_digest === "string" &&
                    row.image_digest === row.shared?.retained?.image) {
                    const t = row.ts?.t ?? 0
                    const n = row.ts?.n ?? 0
                    shared.push({ id, size, t, n })
                }
            }
            let count = keys.length

            shared.sort((a, b) => a.t - b.t || a.n - b.n)
            for (const s of shared) {
                if (total <= blobCap) break
                blobs.delete(s.id)
                count--
                const row = await idbReq(log.get(s.id))
                delete row.image_digest
                log.put(row)
                total -= s.size
            }
            tx.objectStore("self").put({ count, bytes: total }, BLOB_USAGE)
        })
    }

    async function close() {
        closed = true
        if (db) {
            db.close()
            db = null
        }
        dbp = null
    }

    return {
        put,
        get,
        list,
        local,
        share,
        image,
        source,
        hand,
        roots,
        newHand,
        genesis,
        proof,
        close,
        get blobCap() {
            return blobCap
        },
    }
}

export async function reprojectJournal({ idb = globalThis.indexedDB, dbName = DB_NAME, version } = {}) {
    if (!Number.isSafeInteger(version) || version < 1) {
        throw new TypeError("journal.reproject: a positive physical version is required")
    }
    const onOpen = (_db, tx) => whenCommitted(tx)
    let d
    try {
        d = await openAt(idb, dbName, { version, onUpgrade: reproject, onOpen })
    } catch (error) {
        if (error?.name !== "VersionError") throw error
        d = await openAt(idb, dbName, { onOpen })
    }
    d.close()
    return d.version
}

const SCHEMA = {
    log: {
        keyPath: "id",
        indexes: {
            by_root_ts: ["root", "ts.t", "ts.n"],
            by_root_local: ["root", "local", "ts.t", "ts.n"],
        },
    },
    blobs: { keyPath: null, indexes: {} },
    source: { keyPath: null, indexes: {} },
    self: { keyPath: null, indexes: {} },
}

function createSchema(db) {
    for (const [name, { keyPath, indexes }] of Object.entries(SCHEMA)) {
        const store = db.createObjectStore(name, { keyPath })
        for (const [index, path] of Object.entries(indexes)) store.createIndex(index, path)
    }
}

function requireSchema(db, upgradeTx) {
    const refuse = (part) => {
        throw typed("schema-incompatible", `journal: unsupported schema (${part}); stored data was not changed`)
    }
    for (const name of Object.keys(SCHEMA)) {
        if (!db.objectStoreNames.contains(name)) refuse(`missing store ${name}`)
    }
    const tx = upgradeTx ?? db.transaction(Object.keys(SCHEMA), "readonly")
    for (const [name, { keyPath, indexes }] of Object.entries(SCHEMA)) {
        const store = tx.objectStore(name)
        if (store.keyPath !== keyPath) refuse(`${name}.keyPath`)
        if (store.autoIncrement) refuse(`${name}.autoIncrement`)
        for (const [index, path] of Object.entries(indexes)) {
            if (!store.indexNames.contains(index)) refuse(`missing index ${name}.${index}`)
            const held = store.index(index)
            if (JSON.stringify(held.keyPath) !== JSON.stringify(path) || held.unique || held.multiEntry) {
                refuse(`${name}.${index}`)
            }
        }
        for (const index of store.indexNames) {
            if (store.index(index).unique) refuse(`unique index ${name}.${index}`)
        }
    }
    return tx
}

function reproject(tx) {
    if (!tx.objectStoreNames.contains("log")) return
    const log = tx.objectStore("log")
    const cursor = log.openCursor()
    cursor.onsuccess = () => {
        const c = cursor.result
        if (!c) return
        const row = c.value
        try {
            const value = read(row.message)
            row.root = value.root ?? null
            row.ts = value.ts ?? null
            row.local = row.shared ? 0 : 1
        } catch {
            c.continue()
            return
        }

        c.update(row)
        c.continue()
    }
}

function whenCommitted(tx) {
    return new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve()
        tx.onerror = () => reject(tx.error)
        tx.onabort = () => reject(tx.error || new Error("journal: abort"))
    })
}

function openAt(idb, dbName, { version, onUpgrade, onOpen, isClosed = () => false } = {}) {
    return new Promise((resolve, reject) => {
        const req = version === undefined ? idb.open(dbName) : idb.open(dbName, version)
        let failure = null
        const checkLive = () => {
            if (failure) throw failure
            if (isClosed()) throw new Error("journal: closed")
        }
        req.onerror = () => reject(failure ?? req.error)
        req.onblocked = () => {
            failure = typed("schema-blocked", "journal: another tab is blocking the upgrade; close it and retry")
            reject(failure)
        }
        req.onupgradeneeded = (event) => {
            try {
                checkLive()
                if (event.oldVersion === 0) createSchema(req.result)
                else requireSchema(req.result, req.transaction)
                onUpgrade?.(req.transaction)
            } catch (error) {
                failure = error
                try { req.transaction.abort() } catch {  }
                reject(error)
            }
        }
        req.onsuccess = async () => {
            const d = req.result
            d.onversionchange = () => d.close()
            try {
                checkLive()
                const checked = requireSchema(d)
                await onOpen?.(d, checked)
                checkLive()
                resolve(d)
            } catch (error) {
                d.close()
                reject(error)
            }
        }
    })
}

function idbReq(request) {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
    })
}

function cursorCollect(cursorReq, n, keep = null) {
    const out = []
    return new Promise((resolve, reject) => {
        cursorReq.onsuccess = () => {
            const c = cursorReq.result
            if (!c || out.length >= n) return resolve(out)
            if (!keep || keep(c.value)) out.push(c.value.message)
            c.continue()
        }
        cursorReq.onerror = () => reject(cursorReq.error)
    })
}

async function digestOfImage(image) {
    if (typeof Blob === "undefined" || !(image instanceof Blob)) return null
    try {
        return hashBytes(new Uint8Array(await image.arrayBuffer()))
    } catch {
        return null
    }
}

function blobSize(blob) {
    if (blob == null) return 0
    if (typeof blob.size === "number") return blob.size
    if (typeof blob.byteLength === "number") return blob.byteLength
    if (typeof blob === "string") return blob.length
    return 0
}
