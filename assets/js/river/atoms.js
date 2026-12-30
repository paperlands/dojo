const NS = "river"

export function seat({ water = false } = {}) {
    const el = div(`${NS}-seat` + (water ? ` ${NS}-water` : ""))
    el.appendChild(div(`${NS}-face`))
    el.appendChild(span(`${NS}-ring`))
    return el
}

export function open(which) {
    const el = div(`${NS}-seat ${NS}-${which}`)
    if (which === "draft") el.appendChild(div(`${NS}-face`))
    el.appendChild(div(`${NS}-open`))
    return el
}

export function slot() {
    return div(`${NS}-slot`)
}

export const KIND = Object.freeze({
    seat: ({ water = false } = {}) => seat({ water }),
    present: () => open("present"),
    draft: () => open("draft"),
    slot: () => slot(),
})

export function column(key) {
    const el = div(`${NS}-col`)
    el.dataset.key = key
    return el
}

export function ripple() {
    const el = span(`${NS}-ripple`)
    el.textContent = "≈≈"
    el.setAttribute("aria-hidden", "true")
    return el
}

export function wear(seatEl, { kept, face = null }) {
    const ring = seatEl.querySelector(`.${NS}-ring`)
    if (ring) {
        ring.classList.toggle(`${NS}-ring-open`, kept)
        ring.classList.toggle(`${NS}-ring-settled`, !kept)
    }
    const el = seatEl.querySelector(`.${NS}-face`)
    if (el) el.style.backgroundImage = face ? `url(${face})` : ""
    seatEl.classList.toggle("has-face", !!face)
}

function div(cls) {
    const el = document.createElement("div")
    el.className = cls
    return el
}

function span(cls) {
    const el = document.createElement("span")
    el.className = cls
    return el
}
