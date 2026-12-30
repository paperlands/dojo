import { SELF } from "../../kernel/witness.js"
import { sameIncarnation, seatOf } from "../../turtling/playback.js"
import { captureChoices, copyChoices } from "../../turtling/laws/hand_choices.js"
import { hash } from "../../keep/hash.js"

const DEGREE = { kindled: 1.0, warm: 0.4 }

export function admitChoices(raw) {
    if (raw == null) return { ok: true, choices: raw }
    const choices = copyChoices(raw)
    return choices ? { ok: true, choices } : { ok: false }
}

export function createScenePlayback(turtle, { law, grantOf }) {
    const admissions = new Map()
    const cueSources = new Map()
    const slotOf = (place, addr) => addr == null ? null : law.seatOf(addr, place)

    function perform(answer, { addr, witness, holdAt = null }) {
        const grant = grantOf()
        const place = witness === SELF && grant?.addr === addr ? grant.place : null
        const root = place == null || answer.runs.length === 0 ? null : law.bindingsOf(addr, place, SELF)
            .find(binding => binding.root === "document")?.slot

        for (const slot of answer.gone) {
            admissions.delete(slot)
            cueSources.delete(slot)
            turtle.removeAmbient(slot)
        }
        let source
        for (const { slot, name, code, vocab, nodes, vocabNodes, choices } of answer.runs) {
            const offered = admitChoices(choices)

            if (!offered.ok || offered.choices?.inputs.some(({ route }) => route.root !== "document")) continue
            const options = { hatch: false, vocab: vocab ?? null, nodes: nodes ?? null, vocabNodes: vocabNodes ?? null }
            if (addr != null && typeof answer.source === 'string' && (nodes || code === answer.source)) {
                options.source = source ??= { docId: addr, sourceRev: hash(answer.source) }
            }
            if (offered.choices !== undefined) options.choices = offered.choices
            const local = slot === root && grant === grantOf()
            const seated = local && holdAt != null ? { ...options, holdAt } : options
            const before = seatOf(turtle, slot)
            const result = turtle.upsertAmbient(slot, name, code, seated)
            const play = seatOf(turtle, slot)
            const fresh = play != null && !sameIncarnation(play, before)
            if (fresh || result?.success === true) {
                if (options.source && play) cueSources.set(slot, { addr, code: answer.source, nodes, source: options.source })
                else cueSources.delete(slot)
            }
            const prior = admissions.get(slot)
            if (!local) {
                if (!play || fresh || result?.success === true) admissions.delete(slot)
                continue
            }
            if (!fresh && !(result?.success === true && sameIncarnation(prior?.play, play))) continue

            const recipe = !fresh && choices === undefined && Object.hasOwn(prior.options, "choices")
                ? { ...options, choices: prior.options.choices } : options
            admissions.set(slot, { addr, place, slot, play, name, code, options: recipe })
        }
        turtle.light(answer.light, DEGREE)
        if (answer.hatch != null) turtle.reflectGate(answer.hatch, { witness })
    }

    function controls(place, selectedAddr, { passiveCues = false } = {}) {
        const admission = (play) => {
            const addr = selectedAddr()
            const slot = slotOf(place, addr)
            const grant = grantOf()
            const record = admissions.get(slot)
            return addr != null && grant?.place === place && grant.addr === addr &&
                record?.addr === addr && record.place === place && play?.seat === slot &&
                sameIncarnation(record.play, play) ? record : null
        }
        return {
            slot: (addr) => addr == null ? null : slotOf(place, addr),
            seat() {
                const slot = slotOf(place, selectedAddr())
                return slot == null ? null : { slot }
            },
            authority: (play) => admission(play) != null,
            source: (play) => admission(play)?.code,
            sourceBasis: (play) => admission(play)?.options.source ?? null,
            choices(play = null) {
                const addr = selectedAddr()
                const slot = slotOf(place, addr)
                if (slot == null) return null
                const frame = turtle?.scheduler?.root?.children?.get(slot) ?? null
                if (!frame) return null
                const record = play ? admission(play) : admissions.get(slot)
                if (play && !record) return null
                const held = record?.addr === addr && record.place === place ? record.options.choices : null
                const local = turtle.handLocalChoices?.(slot)
                if (!held?.inputs?.length && !local?.length) return null
                const captured = captureChoices(held, [{ root: "document", slot }], () => local)
                return captured?.inputs?.length ? captured : null
            },
            admitted(live) {
                const addr = selectedAddr()
                const line = live?.line ?? live?.selections?.[0]?.line
                const slot = (addr != null && passiveCues && Number.isInteger(line) && law.cueSlot?.(addr, place, line))
                    || slotOf(place, addr)
                const frame = slot == null ? null : turtle?.scheduler?.root?.children?.get(slot) ?? null
                if (!frame) return null
                const record = admission({ seat: slot, id: frame.id, run: frame.run })
                if (!record) {
                    const peer = passiveCues ? cueSources.get(slot) : null
                    return peer?.addr === addr ? { ...peer, place, slot } : null
                }
                return {
                    addr: record.addr,
                    place: record.place,
                    slot: record.slot,
                    code: record.code,
                    source: record.options.source ?? null,
                    frameId: frame.id,
                    runIncarnation: frame.runIncarnation ?? null,
                }
            },
            prepareReplay(play) {
                const record = admission(play)
                if (!record) return null
                const { slot, name, code, options } = record
                const choices = captureChoices(options.choices, [{ root: "document", slot }],
                    key => turtle.handLocalChoices(key))
                if (choices == null) return null
                return (prepare, opts) => {
                    if (admission(play) !== record || !sameIncarnation(seatOf(turtle, slot), play)) return false
                    if (opts?.keepMoon === true) turtle.freezeMoonlight?.()
                    turtle.upsertAmbient(slot, name, code, {
                        ...options, choices, fresh: true,
                        preparePlay() {
                            const now = seatOf(turtle, slot)
                            if (now && admissions.get(slot) === record) {
                                admissions.set(slot, { ...record, play: now })
                            }
                            prepare?.()
                        },
                    })
                    const now = seatOf(turtle, slot)
                    return now != null && !sameIncarnation(now, play)
                }
            },
        }
    }

    return { perform, controls }
}
