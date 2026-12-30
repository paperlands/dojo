import { visit } from "./ladder.js"
import { SELF, PEER } from "../kernel/witness.js"
import { reparseProgram, printAST, phaseCells, stripCells, cellAtLine, cellIdentities, cellKey, CELL_PROBE } from "../turtling/parse.js"

export const CORESHELL = "coreshell"
export const OUTERSHELL = "outershell"

export { SELF, PEER } from "../kernel/witness.js"

function cellEntries(addr, name, cells) {
    const ids = cellIdentities(cells)
    return cells.map(({ code, vocab, nodes, vocabNodes, open, end, path }, i) => ({
        node: cellKey(addr, ids[i].id),
        cell: ids[i].id,
        name: ids[i].name ?? (i === 0 ? name : `${name}·${i + 1}`),
        code,
        vocab,
        open, end, path,
        nodes, vocabNodes,
    }))
}

const PLACE_MARK = ":"
const asSlot = (place, node) => `${place}${PLACE_MARK}${node}`
export const nodeOf = (slot) =>
    typeof slot === "string" ? slot.slice(slot.indexOf(PLACE_MARK) + 1) : slot

export function heldAt(stage, place) {
    if (!stage?.held) return false
    const seat = stage?.holdOwner?.seat
    if (seat == null) return true
    return placeOf(seat) === place
}

export const placeOf = (slot) =>
    typeof slot === "string" && slot.includes(PLACE_MARK)
        ? slot.slice(0, slot.indexOf(PLACE_MARK))
        : null

const SHAPE = {
    plain:   Object.freeze({ seatsBuffer: true,  bound: 0 }),
    program: Object.freeze({ seatsBuffer: true,  bound: 1 }),
    page:    Object.freeze({ seatsBuffer: false, bound: 2 }),
}

const shapeFor = (cells, bare) =>
    !cells.length ? SHAPE.plain
        : bare.some((n) => n.type !== "Empty") ? SHAPE.program
        : SHAPE.page

const hasVocabulary = (shape) => shape.seatsBuffer && shape.bound > 0

const cellRun = (place, entry, choices) => ({
    slot: asSlot(place, entry.node),
    node: entry.node,
    cell: entry.cell,
    name: entry.name,
    code: entry.code,
    vocab: entry.vocab,
    nodes: entry.nodes,
    vocabNodes: entry.vocabNodes,
    choices,
})

const bufferRun = (place, addr, name, code, extra = {}) => ({
    slot: asSlot(place, addr),
    node: addr,
    name,
    code,
    nodes: extra.nodes,
    choices: extra.choices,
    vocab: undefined,
    vocabNodes: undefined,
})

const materialize = (choices, root) => {
    if (choices == null || !Array.isArray(choices.inputs)) return null
    const inputs = choices.inputs
        .filter(({ route }) => root === "document"
            ? route.root === "document"
            : route.root != null && typeof route.root === "object" && route.root.cell === root)
        .map(({ route, action }) => ({
            route: { root: "document", names: [...route.names] },
            action,
        }))
    return { v: 1, inputs }
}

const sameOrder = (a, b) => a.length === b.length && a.every((v, i) => v === b[i])

export function openWorld({ self = SELF } = {}) {
    return {
        self,
        records: new Map(),
        ladders: new Map(),
        places: [],
    }
}

const recKey = (witness, place, addr) => `${witness}|${place}|${addr}`
const ladderKey = (witness, place) => `${witness}|${place}`

const NO_LADDER = Object.freeze({ order: Object.freeze([]), pins: new Set() })
const ladderAt = (world, witness, place) =>
    world.ladders.get(ladderKey(witness, place)) ?? NO_LADDER

const withLadder = (world, witness, place, next) => {
    const ladders = new Map(world.ladders)
    ladders.set(ladderKey(witness, place), next)
    return { ...world, ladders }
}

export function recordFor(world, addr, place, witness) {
    const places = place ? [place] : [CORESHELL, OUTERSHELL]
    for (const p of places) {
        const exact = world.records.get(recKey(witness ?? world.self, p, addr))
        if (exact) return exact
    }
    if (witness != null) return null
    for (const p of places) {
        for (const page of world.records.values()) {
            if (page.place === p && page.addr === addr) return page
        }
    }
    return null
}

const paints = (world, page) =>
    page.witness === world.self ||
    !world.records.has(recKey(world.self, page.place, page.addr))

const isHeadOf = (world, page) => {
    const { order } = ladderAt(world, page.witness, page.place)
    return !order.length || order[0] === page.addr
}

function standingSlots(world, page) {
    if (!page || !paints(world, page)) return []
    const cells = page.order.map((i) => asSlot(page.place, page.entries[i].node))
    return page.shape.seatsBuffer ? [...cells, asSlot(page.place, page.addr)] : cells
}

export const attentionAt = (world) => world.places[0] ?? null

export function lightOf(world, kindledPlace) {

    let lit = null
    if (kindledPlace != null) {
        const heads = []
        for (const page of world.records.values()) {
            if (page.place !== kindledPlace) continue
            if (!standingSlots(world, page).length) continue
            if (isHeadOf(world, page)) heads.push(page)
        }
        lit = heads.find((p) => p.witness === world.self) ?? heads[0] ?? null
    }

    const warm = []
    let kindled = null
    let name = null
    for (const page of world.records.values()) {
        const slots = standingSlots(world, page)
        if (!slots.length) continue
        if (page !== lit) {
            warm.push(...slots)
            continue
        }

        kindled = slots[0]

        const i = page.order[0]
        name = (i != null ? page.entries[i]?.name : null) ?? page.name
        warm.push(...slots.slice(1))
    }
    return { kindled, warm, name }
}

export function presenceOf(world) {
    const out = []
    for (const page of world.records.values()) {
        if (page.witness === world.self) continue
        const i = page.order[0]
        const node = i != null ? page.entries[i]?.node : page.addr
        if (node == null) continue
        out.push({ slot: asSlot(page.place, node), witness: page.witness, addr: page.addr })
    }
    return out
}

export function witnessesOn(world, addr, place) {
    const out = []
    for (const page of world.records.values()) {
        if (page.addr === addr && (!place || page.place === place)) out.push(page.witness)
    }
    return out.sort((a, b) => (a === world.self ? -1 : b === world.self ? 1 : 0))
}

export function slotsOf(world, place) {
    const out = []
    for (const page of world.records.values()) {
        if (page.place !== place) continue
        out.push(...standingSlots(world, page))
    }
    return out
}

const runsFor = (page) => {
    const out = page.order.map((i) => cellRun(page.place, page.entries[i],
        materialize(page.choices, page.entries[i].cell)))
    if (page.shape.seatsBuffer) {
        out.push(bufferRun(page.place, page.addr, page.name,
                           page.bareSource ?? page.source, {
                               nodes: page.bare ?? page.tree,
                               choices: materialize(page.choices, "document"),
                           }))
    }
    return out
}

function projectAt(shape, addr, entries, order) {
    if (order.length) {
        const e = entries[order[0]]
        return e ? { node: e.node, line: e.open } : null
    }

    return shape.seatsBuffer ? { node: addr, line: null } : null
}

function asTree(world, witness, place, addr, doc) {
    if (Array.isArray(doc)) return { ast: doc, source: printAST(doc) }
    if (!CELL_PROBE.test(doc)) return { ast: null, source: doc }
    const held = world.records.get(recKey(witness, place, addr))
    try {

        return { ast: reparseProgram(doc, held?.source ?? null, held?.tree ?? null), source: doc }
    } catch {
        return { ast: null, source: doc }
    }
}

function ladder(prevOrder, entries, index, shape, attended) {
    const order = prevOrder.filter((i) => i < entries.length)
    if (index != null) return visit(order, index, { bound: shape.bound })

    if (attended && shape.seatsBuffer) return { order: [], evicted: null }

    if (!order.length && !shape.seatsBuffer) return { order: [0], evicted: null }
    return { order, evicted: null }
}

const looksAt = (world, place) =>
    ({ ...world, places: visit(world.places, place, { bound: Infinity }).order })

const looksAway = (world, place) =>
    ({ ...world, places: world.places.filter((p) => p !== place) })

function emptied(world, place) {
    for (const page of world.records.values()) if (page.place === place) return world
    return looksAway(world, place)
}

function dropAt(world, witness, place, addr) {
    const key = recKey(witness, place, addr)
    const page = world.records.get(key)
    if (!page) return { world, gone: [] }

    const was = standingSlots(world, page)

    const records = new Map(world.records)
    records.delete(key)
    let next = { ...world, records }

    const held = world.ladders.get(ladderKey(witness, place))
    if (held) {
        const pins = new Set(held.pins)
        pins.delete(addr)
        next = withLadder(next, witness, place,
                          { order: held.order.filter((a) => a !== addr), pins })
    }

    const still = new Set()
    for (const p of next.records.values()) {
        for (const sl of standingSlots(next, p)) still.add(sl)
    }
    return { world: next, gone: was.filter((sl) => !still.has(sl)) }
}

function visitAddr(world, witness, place, addr) {
    const held = ladderAt(world, witness, place)
    const { order, evicted } = visit(held.order, addr, { bound: 1, pinned: held.pins })
    return { world: withLadder(world, witness, place, { order, pins: held.pins }), evicted }
}

function pinAt(world, witness, place, addr) {
    const held = ladderAt(world, witness, place)
    const pins = new Set(held.pins)
    pins.add(addr)
    return withLadder(world, witness, place, { order: held.order, pins })
}

function finish(world, gone, runs, {
    source = null, merge = false,
    hatch = null, main = null, at = null,
    movesLight = false, place = null,
} = {}) {

    let next = world
    if (movesLight && place) next = looksAt(next, place)
    else if (!next.places.length && place && runs.length) next = looksAt(next, place)
    return {
        world: next,
        answer: {
            gone: gone.length > 1 ? [...new Set(gone)] : gone,
            runs,
            light: lightOf(next, attentionAt(next) ?? place),
            at, hatch, main, source, merge,
        },
    }
}

function seatFrom(world, addr, held, { name, ast, source, witness, place, attention, follow, choices = undefined }) {
    const own = witness === world.self

    const cells = ast ? phaseCells(ast) : []
    const entries = cellEntries(addr, name, cells)
    const bare = cells.length ? stripCells(ast) : null
    const shape = shapeFor(cells, bare)
    const index = attention?.line == null || !cells.length
        ? null
        : cellAtLine(entries, attention.line)

    const { order, evicted } = ladder(held?.order ?? [], entries, index, shape, attention != null)
    const holding = held && held.source === source && held.shape === shape && sameOrder(held.order, order)

    const offered = choices === undefined
        ? (held?.choices ?? null)
        : (choices === null && holding ? (held?.choices ?? null) : choices)

    const movesLight = follow ?? own

    if (holding) {
        const choicesChanged = JSON.stringify(held.choices ?? null) !== JSON.stringify(offered)
        let next = world
        let runs = []
        if (choicesChanged) {

            const updated = { ...held, choices: offered }
            const records = new Map(world.records)
            records.set(recKey(witness, place, addr), updated)
            next = { ...world, records }
            if (paints(next, updated)) runs = runsFor(updated)
        }
        return finish(next, [], runs, {
            source, merge: false,
            hatch: null,
            at: projectAt(shape, addr, held.entries, order),
            movesLight, place,
        })
    }

    const gone = []
    const runs = []
    let next = world

    const stepped = visitAddr(next, witness, place, addr)
    next = stepped.world
    if (stepped.evicted != null && stepped.evicted !== addr) {
        const left = dropAt(next, witness, place, stepped.evicted)
        next = left.world
        gone.push(...left.gone)
    }

    for (const i of held?.order ?? []) {
        if (i >= entries.length) {
            gone.push(asSlot(place, held.entries[i].node))
        } else if (!order.includes(i)) {
            gone.push(asSlot(place, entries[i].node))
        }
    }

    if (evicted != null && entries[evicted]) gone.push(asSlot(place, entries[evicted].node))

    const record = {
        entries, order, shape, witness, place, source, tree: ast, name, addr, choices: offered,

        bare: hasVocabulary(shape) ? bare : null,
        bareSource: hasVocabulary(shape) ? printAST(bare) : null,
    }
    const records = new Map(next.records)
    records.set(recKey(witness, place, addr), record)
    next = { ...next, records }

    const hatch = own

    if (!paints(next, record)) {
        return finish(next, [], [], {
            source, merge: true,
            hatch, main: null,
            at: projectAt(shape, addr, entries, order),
            movesLight, place,
        })
    }

    if (!shape.bound) {
        const run = bufferRun(place, addr, name, source, { nodes: ast, choices: materialize(offered, "document") })
        runs.push(run)
        return finish(next, gone, runs, {
            source, merge: true,
            hatch,
            main: own ? run.slot : null,
            at: projectAt(shape, addr, entries, order),
            movesLight, place,
        })
    }

    if (!shape.seatsBuffer && (!held || held.shape.seatsBuffer)) {
        gone.push(asSlot(place, addr))
    }

    if (hasVocabulary(shape)) {
        const vocab = printAST(bare)
        for (const e of entries) { e.vocab = vocab; e.vocabNodes = bare }
    }

    const kindled = order.length ? entries[order[0]] : null
    const at = projectAt(shape, addr, entries, order)

    const bareRan = hasVocabulary(shape) &&
        (!held || held.source !== source || held.shape !== shape)

    if (kindled) runs.push(cellRun(place, kindled, materialize(offered, kindled.cell)))
    for (const i of order.slice(1)) runs.push(cellRun(place, entries[i], materialize(offered, entries[i].cell)))
    if (bareRan) runs.push(bufferRun(place, addr, name, printAST(bare), {
        nodes: bare,
        choices: materialize(offered, "document"),
    }))

    const main = !own ? null
        : kindled ? asSlot(place, kindled.node)
        : bareRan ? asSlot(place, addr)
        : null

    return finish(next, gone, runs, {
        source, merge: true,
        hatch: runs.length ? hatch : null,
        main, at, movesLight, place,
    })
}

const witnessOf = (world, witness, own) =>
    witness ?? (own === true ? world.self : own === false ? PEER : null)

function observe(world, { addr, name, doc, witness, own, place = CORESHELL, attention = null, follow, choices = undefined }) {
    const w = witnessOf(world, witness, own)
    if (w == null) throw new TypeError("observe: name a witness (or own: true/false)")
    const held = world.records.get(recKey(w, place, addr))

    const { ast, source } = doc === undefined && held
        ? { ast: held.tree, source: held.source }
        : asTree(world, w, place, addr, doc)

    return seatFrom(world, addr, held, {
        name, ast, source, witness: w, place, attention, follow, choices,
    })
}

function attend(world, { addr, line, place, witness }) {
    const w = witness ?? world.self
    const claims = w === world.self
    const page = recordFor(world, addr, place, claims ? undefined : w)
    if (!page || !page.shape.bound) {
        return finish(world, [], [], { movesLight: claims, place: page?.place ?? place })
    }
    return observe(world, {
        addr, name: page.name, witness: page.witness, place: page.place,
        attention: { line },
        follow: claims,
    })
}

function restore(world, { addr, place = OUTERSHELL }) {
    if (!world.records.has(recKey(world.self, place, addr))) return finish(world, [], [])
    const { world: next, gone } = dropAt(world, world.self, place, addr)

    const theirs = recordFor(next, addr, place)
    return finish(emptied(next, place), gone, theirs ? runsFor(theirs) : [], { hatch: false, place })
}

function toggle(world, { addr, name, content, place = CORESHELL }) {
    const self = world.self
    if (recordFor(world, addr, place, self)?.shape.bound) {
        const { world: next, gone } = dropAt(world, self, place, addr)
        return finish(emptied(next, place), gone, [])
    }
    const probe = asTree(world, self, place, addr, content)
    let next = world
    if (!probe.ast || !phaseCells(probe.ast).length) {
        const { pins } = ladderAt(world, self, place)
        if (pins.has(addr) && world.records.has(recKey(self, place, addr))) {
            const dropped = dropAt(world, self, place, addr)
            return finish(emptied(dropped.world, place), dropped.gone, [])
        }
        next = pinAt(world, self, place, addr)
    }
    return observe(next, { addr, name, doc: content, witness: self, place, attention: null })
}

function forget(world, { addr, place, keepLook = false }) {
    const gone = []
    let next = world
    for (const p of place ? [place] : [CORESHELL, OUTERSHELL]) {
        const witnesses = witnessesOn(next, addr, p)
        for (const w of witnesses) {
            const dropped = dropAt(next, w, p, addr)
            next = dropped.world
            gone.push(...dropped.gone)
        }
        if (!keepLook && witnesses.length) next = emptied(next, p)
    }
    return finish(next, gone, [])
}

const DOORS = {
    observe, attend, restore, toggle, forget,
    look: (world, { place }) => finish(looksAt(world, place), [], []),
    leave: (world, { place }) => finish(looksAway(world, place), [], []),
}

export function step(world, event) {
    const door = DOORS[event?.kind]
    if (!door) throw new Error(`page-law: unknown event "${event?.kind}"`)
    const next = door(world, event)
    const from = attentionAt(world), to = attentionAt(next.world)
    if (from === to) return next
    return { world: next.world, answer: { ...next.answer, attendance: { from, to } } }
}

export function pageLaw({ self = SELF } = {}) {
    let world = openWorld({ self })

    const walk = (event) => {
        const done = step(world, event)
        world = done.world
        return done.answer
    }

    return {

        world: () => world,

        observe: (addr, opts = {}) => walk({ kind: "observe", addr, ...opts }),
        attend: (addr, line, place, opts = {}) =>
            walk({ kind: "attend", addr, line, place, ...opts }),
        restore: (addr, place = OUTERSHELL) => walk({ kind: "restore", addr, place }),
        toggle: (addr, name, content, place = CORESHELL) =>
            walk({ kind: "toggle", addr, name, content, place }),
        forget: (addr, place, opts = {}) => walk({ kind: "forget", addr, place, ...opts }),
        look: (place) => walk({ kind: "look", place }),
        leave: (place) => walk({ kind: "leave", place }),

        hasPage(addr, place) {
            const page = world.records.get(recKey(self, place ?? CORESHELL, addr))
                ?? world.records.get(recKey(self, OUTERSHELL, addr))
            return !!page?.shape.bound
        },

        tree: (addr, place, witness) => recordFor(world, addr, place, witness)?.tree ?? null,

        seatOf: (addr, place) =>
            asSlot(recordFor(world, addr, place)?.place ?? place ?? CORESHELL, addr),
        cueSlot(addr, place, line) {
            const page = recordFor(world, addr, place)
            const index = cellAtLine(page?.entries, line)
            return index == null ? null : asSlot(page.place, page.entries[index].node)
        },
        witnessesOn: (addr, place) => witnessesOn(world, addr, place),

        bindingsOf(addr, place = CORESHELL, witness = world.self) {
            const record = recordFor(world, addr, place, witness)
            if (!record) return []
            const at = record.place ?? place
            const out = []
            if (record.shape?.seatsBuffer) out.push({ root: "document", slot: asSlot(at, addr) })
            for (const entry of record.entries ?? []) {
                if (entry.cell != null) out.push({ root: { cell: entry.cell }, slot: asSlot(at, entry.node) })
            }
            return out
        },

        choicesOf(addr, place = CORESHELL, witness = world.self) {
            return recordFor(world, addr, place, witness)?.choices ?? null
        },

        standing(place = CORESHELL, witness = self) {
            const out = []
            for (const page of world.records.values()) {
                if (page.place === place && page.witness === witness && page.shape.bound) {
                    out.push(page.addr)
                }
            }
            return out
        },

        orderOf: (place = CORESHELL, witness = self) =>
            [...ladderAt(world, witness, place).order],
        slotsAt: (place) => slotsOf(world, place),

        attentionAt: () => attentionAt(world),
    }
}
