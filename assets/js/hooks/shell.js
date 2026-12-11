import { makeShellHook } from "./shell/lifecycle.js";
import { bootShell } from "./shell/core.js";
import { outer as outershell } from "./shell/outer.js";
import { inner as coreshell } from "./shell/inner.js";
import { weave } from "./shell/weave.js";
import { river } from "./shell/river.js";
import { sessionName } from "./shell/session-name.js";
import { nerve as seatedNerve } from "./nerve.js";
import { getStage } from "../turtling/stage-cell.js";
import { mountFirstSplash } from "./shell/arrival.js";

function walkerAddress() {
    return sessionName() || "?";
}

async function bootFor(hook) {
    if (hook.el.dataset.target === "river") return {}
    if (hook.el.dataset.target === "weave") {
        return {
            get turtle() { return getStage(); },
            get nerve() { return seatedNerve(); },
            get walker() { return walkerAddress(); },
        };
    }
    return bootShell(hook);
}

const Shell = makeShellHook({
    boot: bootFor,
    surfaces: { coreshell, outershell, weave, river },
    firstSplash(el, arena) {
        if (el.dataset.target !== "coreshell") return;
        return mountFirstSplash(el.ownerDocument.getElementById("shell-first-splash"), arena);
    },
});

export default Shell;
