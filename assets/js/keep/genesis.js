import { write } from "./entry.js"

export function nonce(random) {
    const buf = new Uint8Array(32)
    const bytes = random(buf) ?? buf
    let hex = ""
    for (let i = 0; i < 32; i++) hex += bytes[i].toString(16).padStart(2, "0")
    return hex
}

export function genesisBytes(random, ts, auth = null) {
    return write("genesis", { nonce: nonce(random), ...(auth ? { auth } : {}) }, { ts })
}
