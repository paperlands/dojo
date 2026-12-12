import { makeShellHook } from "./shell/lifecycle.js";
import { bootShell } from "./shell/core.js";
import { outer as outershell } from "./shell/outer.js";
import { inner as coreshell } from "./shell/inner.js";
import { weave } from "./shell/weave.js";
import { river } from "./shell/river.js";
import { mountToolbar } from "./shell/toolbar.js";
import { sessionName } from "./shell/session-name.js";
import { nerve as seatedNerve } from "./nerve.js";
import { getStage } from "../turtling/stage-cell.js";
import { mountFirstSplash } from "./shell/arrival.js";
import { mountKeepPreview } from "./shell/keep-preview.js";
import { makeLocalShell } from "./shell/local.js";

function walkerAddress() {
    return sessionName() || "?";
}

async function bootFor(hook) {
    if (hook.el.dataset.target === "weave") {
        return {
            get turtle() { return getStage(); },
            get nerve() { return seatedNerve(); },
            get walker() { return walkerAddress(); },
        };
    }
    return bootShell(hook);
}

const keeps = makeLocalShell({ boot: () => ({}), program: river });

const local = makeLocalShell({
    boot: bootShell,
    program: coreshell,
    firstSplash(el, arena) {
        const doc = el.ownerDocument;
        mountToolbar(doc.getElementById("sessionbox"), arena);
        const strip = keeps.start(doc.getElementById("keep-river"));
        arena.add(() => strip?.remove());
        const entry = doc.getElementById("shell-arrival");
        const saved = entry?.querySelector("details[open]");
        if (saved) mountKeepPreview(saved, arena.child());
        const dawn = doc.getElementById("shell-first-splash");
        return mountFirstSplash(dawn, arena);
    },
});

export const startDesk = local.start;
export const ShellRoom = local.room;
export const RiverRoom = keeps.room;
export default makeShellHook({ boot: bootFor, surfaces: { outershell, weave } });
