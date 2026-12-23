import { createDial } from "./dial.js"
import { createPlayCues, createReaderSelection } from "./core-play-cues.js"

export function createOuterPlayback(turtle, { terminals, controls, acted, treeOf, attended, now }) {
    let open = true
    let current = null

    function drop() {
        const prior = current
        if (!prior) return false
        current = null
        prior.dial.close()
        prior.stopSelection?.()
        prior.cues?.dispose()
        return true
    }

    const off = terminals.watch(() => {
        if (current && terminals.get() !== current.mount) drop()
    })

    const port = {

        bind({ addr, mount, selected = () => true, readPeerAttend = null }) {
            const available = () => open && addr != null && mount != null && terminals.get() === mount && selected()
            if (!available()) return null
            if (current?.mount === mount && current.addr === addr) return current.handle
            drop()
            if (!available() || current) return null

            const binding = { mount, addr }
            const standing = () => current === binding && available()
            const selectedAddr = () => standing() ? addr : null
            const seat = controls(selectedAddr)
            binding.dial = createDial(turtle, {
                ...seat,
                docOf: () => standing() && mount.drafting?.() ? mount.shell?.state?.doc ?? null : null,
                restoreSource(source) {
                    if (standing() && mount.drafting?.()) mount.setValue?.(source.toString())
                },
                acted,
            })
            if (treeOf) {
                binding.reader = createReaderSelection(() => mount.shell, selectedAddr)
                binding.cues = createPlayCues({
                    turtle, controls: seat, treeOf, key: "outer",
                    ...(now ? { now } : {}),
                    isLampSuppressed: () => !attended(),
                    readLiveDoc: () => {
                        const live = binding.reader.read()
                        if (!live) return null
                        const peer = readPeerAttend?.()
                        return peer?.following && !peer.drafting
                            ? { ...live, selections: [], line: peer.line, voice: "peer" }
                            : live
                    },
                })
                binding.stopSelection = mount.selectionBridge?.sub(sample => {
                    if (!standing()) return
                    if (sample.reader && attended()) binding.reader.select(sample)
                    binding.cues.onCursorChange()
                })
            }
            binding.handle = {
                read: () => binding.dial.read({ passiveWhenUnauthorized: true }),
                onDocChange(local) {
                    if (!standing()) return
                    binding.cues?.onDocChange({ id: addr, local })
                    if (!local) binding.cues?.onAdmitted()
                },
                holdAcross(run) {
                    if (!standing()) return run(null)
                    return binding.dial.holdAcross(seat.slot(addr), run)
                },
                onPeerAttend() {
                    if (!standing()) return
                    if (readPeerAttend?.()?.following) binding.reader?.clear()
                    binding.cues?.onCursorChange()
                },
                release: () => current === binding && drop(),
            }
            current = binding
            binding.cues?.onAdmitted()
            return binding.handle
        },
    }

    return {
        port,
        onAdmitted: () => current?.cues?.onAdmitted(),
        retireReader() { current?.reader?.clear(); current?.cues?.onLost() },
        holdAcross: (run) => current ? current.handle.holdAcross(run) : run(null),
        ended() { current?.dial.ended(); current?.cues?.onLost() },
        close() { open = false; off(); drop() },
    }
}
