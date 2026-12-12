export const CAST = Object.freeze({
    sky: '-',
    sunWhite: '☼',
    sunBlack: '☀︎',
    dust: '⋆',
    markL: 'ˋ', markR: 'ˊ',
    flourishL: 'ˏ', flourishR: 'ˎ',
})

export const TRACK = 5
export const CENTER = 2

export const SKY = Object.freeze([0, 1, 2, 3, 4, 'night'])

export const SKY_DWELL_MS = 150
export const SETTLE_DWELL_MS = 60

export const LADDER = Object.freeze([
    Object.freeze({ id: 0,         glyph: '☼----',   seat: 0,      body: '☼',  sides: '—',     note: 'rises east' }),
    Object.freeze({ id: 1,         glyph: '⋆☼⋆--',   seat: 1,      body: '☼',  sides: '⋆ ⋆',   note: 'climbs · dust' }),
    Object.freeze({ id: 2,         glyph: '-ˋ☼ˊ-',   seat: 2,      body: '☼',  sides: 'ˋ ˊ',   note: 'high · calligraphic' }),
    Object.freeze({ id: 3,         glyph: '--⋆☼⋆',   seat: 3,      body: '☼',  sides: '⋆ ⋆',   note: 'falls · dust' }),
    Object.freeze({ id: 4,         glyph: '----☼',   seat: 4,      body: '☼',  sides: '—',     note: 'sets west' }),
    Object.freeze({ id: 'night',   glyph: '-----',   seat: null,   body: '',   sides: '',      note: 'under · and rises again' }),
    Object.freeze({ id: 'noon',    glyph: '-ˋ☀︎ˊ-',  seat: CENTER, body: '☀︎', sides: 'ˋ ˊ',   note: 'settled · comes to rest, ☼→☀︎' }),
    Object.freeze({ id: 'success', glyph: 'ˏˋ☀︎ˎˊ',  seat: CENTER, body: '☀︎', sides: 'ˏˋˎˊ',  note: 'holds · no outer ˗' }),
])

export function phaseOf(p = {}) {
    return p.phase === 'building' ? 'building' : 'settled'
}

export function rungIdFor(p = {}) {
    return phaseOf(p) === 'settled' ? 'success' : 0
}

export function sideAt(seat) {
    if (seat === CENTER) return 'mark'
    if (seat <= 0 || seat >= TRACK - 1) return null
    return 'dust'
}

export function pathGlyph(pos, body, side) {
    const cells = Array(TRACK).fill(CAST.sky)
    const i = Math.max(0, Math.min(TRACK - 1, pos | 0))
    if (side === 'dust') {
        if (i - 1 >= 0) cells[i - 1] = CAST.dust
        if (i + 1 < TRACK) cells[i + 1] = CAST.dust
    } else if (side === 'mark') {
        if (i - 1 >= 0) cells[i - 1] = CAST.markL
        if (i + 1 < TRACK) cells[i + 1] = CAST.markR
    }
    cells[i] = body
    return cells.join('')
}

export function nightGlyph() {
    return CAST.sky.repeat(TRACK)
}

export function successGlyph() {
    return CAST.flourishL + CAST.markL + CAST.sunBlack + CAST.flourishR + CAST.markR
}

export function glyphForRung(id) {
    for (const r of LADDER) if (r.id === id) return r.glyph
    return LADDER[0].glyph
}

export function glyphFor(progress = {}) {
    return glyphForRung(rungIdFor(progress))
}

export function heliosView(progress = {}) {
    const phase = phaseOf(progress)
    const id = rungIdFor({ phase })
    return {
        id,
        glyph: glyphForRung(id),
        lines: progress.lines ?? 0,
        commands: progress.commands ?? 0,
        ambients: progress.ambients ?? 0,
        phase,
    }
}

export function createHeliosWalk(opts = {}) {
    const read = opts.read ?? (() => ({}))
    const skyMs = opts.skyMs ?? SKY_DWELL_MS
    const settleMs = opts.settleMs ?? SETTLE_DWELL_MS
    let step = null

    let shown = null
    let lastStepAt = 0

    let mode = 'idle'
    let heldAt = null

    let lastRun = null
    let spoken = null

    function tick(now = 0) {
        const progress = read() ?? {}
        const truth = heliosView(progress)
        const run = progress.run ?? null

        if (run == null && truth.phase === 'settled') {
            reset()
            return null
        }

        if (run !== lastRun || (truth.phase === 'building' && mode === 'idle')) {
            lastRun = run
            step = null
            shown = null
            lastStepAt = 0
            heldAt = null
            mode = 'building'
        }

        if (truth.phase === 'settled' && mode === 'building') {
            mode = 'settling'
            lastStepAt = shown === null ? 0 : now
        }

        const held = progress.held === true && mode === 'building'
        if (held) heldAt ??= now
        else if (heldAt !== null) {
            if (mode === 'building') lastStepAt += now - heldAt
            heldAt = null
        }

        const view = held ? { ...(shown === null ? rise(truth, now) : viewAt(truth, shown)), held: true }
                   : mode === 'building' ? stepSky(truth, now)
                   : mode === 'settling' ? stepSettle(truth, now)
                   : hold(truth)

        const stamp = `${run}|${view.glyph}|${view.phase}|${held}`
        if (stamp === spoken) return null
        spoken = stamp
        return view
    }

    function hold(truth) {
        shown = 'success'
        return viewAt(truth, 'success')
    }

    function rise(truth, now) {
        step = 0
        shown = SKY[0]
        lastStepAt = now
        return viewAt(truth, shown)
    }

    function nextSeat() {
        step = ((step ?? 0) + 1) % SKY.length
        shown = SKY[step]
    }

    function stepSky(truth, now) {
        if (shown === null || step === null) return rise(truth, now)
        if (now - lastStepAt >= skyMs) {
            nextSeat()
            lastStepAt = now
        }
        return viewAt(truth, shown)
    }

    function stepSettle(truth, now) {
        if (shown === null || step === null) return rise(truth, now)
        if (now - lastStepAt < settleMs) return viewAt(truth, shown)
        lastStepAt = now

        if (shown === 'noon') {
            shown = 'success'
            mode = 'idle'
        } else if (shown === CENTER) {
            shown = 'noon'
        } else {
            nextSeat()
        }
        return viewAt(truth, shown)
    }

    function isAnimating() {
        if (mode === 'building') return heldAt === null
        if (mode === 'settling') return shown !== 'success'
        return false
    }

    function nextDelayMs(now = lastStepAt) {
        const dwell = mode === 'settling' ? settleMs : skyMs
        return Math.max(0, dwell - (now - lastStepAt))
    }

    function reset() {
        step = null
        shown = null
        lastStepAt = 0
        heldAt = null
        mode = 'idle'
        lastRun = null
        spoken = null
    }

    return {
        tick, reset, isAnimating, nextDelayMs,
        get mode() { return mode },
        get shown() { return shown },
    }
}

function viewAt(truth, id) {
    return {
        id,
        glyph: glyphForRung(id),
        lines: truth.lines,
        commands: truth.commands,
        ambients: truth.ambients,
        phase: truth.phase,
    }
}
