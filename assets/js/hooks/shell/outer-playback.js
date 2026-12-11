import { createDial } from "./dial.js"
import { createPlayCues, liveEditorSelection } from "./core-play-cues.js"
import { createPeerCues } from "./peer-cues.js"

export function createOuterPlayback(turtle, { terminals, controls, acted, treeOf, now }) {
    let open = true
    let current = null

    function drop() {
        const prior = current
        if (!prior) return false
        current = null
        prior.dial.close()
        prior.stopSelection?.()
        prior.peerCues?.dispose()
        prior.cues?.dispose()
        return true
    }

    const off = terminals.watch(() => {
        if (current && terminals.get() !== current.mount) drop()
    })

    const port = {

        bind({ addr, mount, selected = () => true, readPeerAttend = null, onInspectPeer = null }) {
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
                acted,
            })
            if (treeOf) {
                binding.cues = createPlayCues({
                    turtle, controls: seat, treeOf, key: "outer",
                    ...(now ? { now } : {}),
                    readLiveDoc: liveEditorSelection(() => mount.shell, selectedAddr),
                    voiceOf: () => {
                        const peer = readPeerAttend?.()
                        return peer && !peer.drafting && Number.isFinite(peer.line) && peer.attention === "peer" ? "peer" : "hearth"
                    },
                })
                if (readPeerAttend) {
                    binding.peerCues = createPeerCues({
                        turtle, controls: seat, treeOf, addr, readPeerAttend,
                        onInspect: meta => { if (standing()) onInspectPeer?.(meta) },
                    })
                }
                binding.stopSelection = mount.selectionBridge?.sub(() => binding.cues.onCursorChange())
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
                    binding.peerCues?.onPeerAttend()
                    binding.cues?.onCursorChange()
                },
                release: () => current === binding && drop(),
            }
            current = binding
            binding.cues?.onAdmitted()
            binding.peerCues?.onAdmitted()
            return binding.handle
        },
    }

    return {
        port,
        onAdmitted: () => { current?.cues?.onAdmitted(); current?.peerCues?.onAdmitted() },
        holdAcross: (run) => current ? current.handle.holdAcross(run) : run(null),
        ended() { current?.dial.ended(); current?.cues?.onLost(); current?.peerCues?.onLost() },
        close() { open = false; off(); drop() },
    }
}
