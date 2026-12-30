import { safePush } from "./adapter.js"

class BridgedEventTarget extends EventTarget {}

export const bridged = (eventName) => {
    const customEventTarget = new BridgedEventTarget();

    const sub = (callback) => {
        const EventHandler = (event) => {
            const data = event.detail ;

            callback(data);
        };

        customEventTarget.addEventListener(eventName, EventHandler);

        return () => {
            customEventTarget.removeEventListener(eventName, EventHandler);
        };
    };

    const pub = (payload)  => {
        const event = new CustomEvent(eventName, { detail: payload })
        customEventTarget.dispatchEvent(event);
    };

    const dispatch = (el, payload, selector=null) => {
        pub(payload)
        safePush(el, eventName, payload, selector || null)
    }

    return { sub, pub, dispatch };
};

export const cameraBridge = bridged("cam");
const sceneBridge = bridged("scene");

export const scene = {

    remove:      (ambientId, place) => sceneBridge.pub(['remove',
        place === undefined ? { ambientId } : { ambientId, place }]),
    fork:        (payload)          => sceneBridge.pub(['fork', payload]),

    claim:       (payload)          => sceneBridge.pub(['claim', payload]),
    observe: (addr, name, code, claim = null) => {
        const payload = { addr, name, code }
        if (claim) payload.claim = claim
        sceneBridge.pub(['observe', payload])
    },

    restore:     (addr, opts = {})  => sceneBridge.pub(['restore', { addr, ...opts }]),

    attend: (addr, line, opts = {}) => {
        const payload = { addr, line, witness: opts.witness ?? 'self' }
        if (opts.place != null) payload.place = opts.place
        if (opts.claim) payload.claim = opts.claim
        sceneBridge.pub(['attend', payload])
    },

    landed:      (addr, line)       => sceneBridge.pub(['landed', { addr, line }]),

    sub: (handlers) => sceneBridge.sub(([type, payload]) => handlers[type]?.(payload)),
};
