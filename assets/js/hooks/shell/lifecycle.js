import { makeHook } from "../../kernel/hook.js";

export function mountShell(hook, { boot, program, firstSplash }) {
    const arena = hook.arena;
    hook.surface = null;
    let pending = [];
    let pendingReconnect = null;
    let splashReady;
    hook._reconnected = (isCurrent = () => true) => {
        if (!arena.alive) return;
        if (pending) {
            pendingReconnect = isCurrent;
            return;
        }
        if (isCurrent() === true) hook.surface?.reconnected?.();
    };
    arena.add(() => {
        pending = null;
        pendingReconnect = null;
        hook.surface = null;
        hook._reconnected = null;
    });

    const fail = (error) => {
        if (!arena.alive) return;
        arena.destroy();
        console.error("Shell installation failed:", error);
    };

    const receive = (name, payload) => {
        if (!arena.alive) return;
        if (pending) {

            pending.push([name, payload]);
            try { program.arrive?.(name, payload, hook); }
            catch (error) { fail(error); }
            return;
        }
        program.arrive?.(name, payload, hook);
        if (arena.alive) hook.surface.events[name](payload);
    };

    // Queued callbacks must meet a dead arena even if installation throws synchronously.
    const activate = async (booted) => {
        try {
            if (!arena.alive) return;
            if (booted == null) { arena.destroy(); return; }

            const surface = program.mount(hook, booted);
            if (!arena.alive) return;
            if (surface.arena?.alive === false) { arena.destroy(); return; }
            for (const name of program.events) {
                if (typeof surface.events?.[name] !== "function") {
                    throw new TypeError(`Shell ${hook.el.dataset.target}: no handler for ${name}`);
                }
            }
            surface.birth?.();

            // Commit dusk to the compositor before a long first draw can block the main thread.
            const committed = arena.alive ? splashReady?.() : null;
            if (committed) await committed;
            if (!arena.alive) return;

            for (let i = 0; i < pending.length; i++) {
                const [name, payload] = pending[i];
                if (!arena.alive) return;
                surface.events[name](payload);
            }
            if (!arena.alive) return;
            pending = null;
            hook.surface = surface;
            const isCurrent = pendingReconnect;
            pendingReconnect = null;
            if (isCurrent?.() === true) surface.reconnected?.();
        } catch (error) {
            fail(error);
        }
    };

    const install = async () => {
        try {
            splashReady = firstSplash?.(hook.el, arena);
            program.acquire?.(hook);
            for (const name of program.events) {
                if (!arena.alive) return;
                hook.on(name, (payload) => receive(name, payload));
            }
            if (arena.alive) await activate(await boot(hook));
        } catch (error) {
            fail(error);
        }
    };
    void install();
}

export function makeShellHook({ boot, surfaces, firstSplash }) {
    return makeHook({
        mounted(arena) {
            const target = this.el.dataset.target;
            const program = Object.hasOwn(surfaces, target) ? surfaces[target] : null;
            if (!program) {
                console.error(`Shell: no surface for data-target="${target}"`);
                arena.destroy();
                return;
            }
            mountShell(this, { boot, program, firstSplash });
        },

        reconnected() {
            this._reconnected?.();
        },
    });
}
