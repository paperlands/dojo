import { makeHook } from "../../kernel/hook.js";

export function makeShellHook({ boot, surfaces, firstSplash }) {
    return makeHook({
        mounted(arena) {
            this.surface = null;
            let pending = [];
            let reconnectedDuringBoot = false;
            let splashReady;
            this._reconnected = () => {
                if (!arena.alive) return;
                if (pending) {
                    reconnectedDuringBoot = true;
                    return;
                }
                this.surface?.reconnected?.();
            };
            arena.add(() => {
                pending = null;
                reconnectedDuringBoot = false;
                this.surface = null;
                this._reconnected = null;
            });

            const target = this.el.dataset.target;
            const program = Object.hasOwn(surfaces, target) ? surfaces[target] : null;
            if (!program) {
                console.error(`Shell: no surface for data-target="${target}"`);
                arena.destroy();
                return;
            }

            const fail = (error) => {
                if (!arena.alive) return;
                arena.destroy();
                console.error("Shell installation failed:", error);
            };

            const receive = (name, payload) => {
                if (!arena.alive) return;
                if (pending) {

                    pending.push([name, payload]);
                    try { program.arrive?.(name, payload, this); }
                    catch (error) { fail(error); }
                    return;
                }
                program.arrive?.(name, payload, this);
                if (arena.alive) this.surface.events[name](payload);
            };

            const activate = (booted) => {
                if (!arena.alive) return;
                if (booted == null) { arena.destroy(); return; }

                const surface = program.mount(this, booted);
                if (!arena.alive) return;
                if (surface.arena?.alive === false) { arena.destroy(); return; }
                for (const name of program.events) {
                    if (typeof surface.events?.[name] !== "function") {
                        throw new TypeError(`Shell ${target}: no handler for ${name}`);
                    }
                }
                surface.birth?.();

                for (let i = 0; arena.alive && i < pending.length; i++) {
                    const [name, payload] = pending[i];
                    surface.events[name](payload);
                }
                if (!arena.alive) return;
                pending = null;
                this.surface = surface;
                if (reconnectedDuringBoot) {
                    reconnectedDuringBoot = false;
                    surface.reconnected?.();
                }
                if (arena.alive) splashReady?.();
            };

            const install = async () => {
                try {
                    splashReady = firstSplash?.(this.el, arena);
                    program.acquire?.(this);
                    for (const name of program.events) {
                        if (!arena.alive) return;
                        this.on(name, (payload) => receive(name, payload));
                    }
                    if (arena.alive) activate(await boot(this));
                } catch (error) {
                    fail(error);
                }
            };
            void install();
        },

        reconnected() {
            this._reconnected?.();
        },
    });
}
