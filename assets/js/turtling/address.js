const CELL = "#"
const NEST = "/"

export const cellKey = (addr, id) => `${addr}${CELL}${id}`

export const topOf = (address) => String(address ?? "").split(NEST)[0]

export const isSeatOf = (address, seat) => {
    const top = topOf(address)
    return top === seat || top.startsWith(`${seat}${CELL}`)
}

export const rebase = (address, from, to) =>
    to === from ? address : to + String(address).slice(String(from).length)
