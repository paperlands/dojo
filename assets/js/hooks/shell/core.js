import { Terminal } from "../../terminal.js"
import { outerDrafting } from "./term-cell.js"
import { toBlob } from "../../keep/kinds/snap.js"

let cm6 = null;

export async function bootShell(hook) {
    const arena = hook.arena;

    if (!cm6) {
        const url = hook.el.ownerDocument.querySelector('meta[name="dojo-editor"]').content;
        cm6 = await import(location.origin + url);
    }
    if (!arena.alive) return null;
    const term = new Terminal(hook.el, cm6);
    const release = () => term.destroy();
    if (!arena.alive) { release(); return null; }
    arena.add(release);
    return { term, cm6 };
}

export const commands = {

    execute: (term) => ({ command, control, args = [] }) => {
        try {
            const cmd = command || control;
            const resolvedArgs = args.map(arg => {
                if (typeof arg === 'number') return arg;
                const el = document.getElementById(`cmdparam-${cmd}-${arg}`);
                return el?.value || el?.defaulted || arg || "";
            }).filter(v => v !== '?');

            if (command === "undo") {
                term.run({ command: "undo" });
            } else if (command) {
                term.run({ command, args: resolvedArgs, batch: false });
            } else if (control) {
                term.run({ control, args: resolvedArgs });
            }
        } catch (error) {
            console.error("Shell execution failed:", error);
        }
    },

    camera: (bridge) => (command, payload = {}) => bridge.pub([command, payload]),

    saveImage: () => async (url, title) => {
        if (!url) { console.warn('No image available to save'); return; }

        const fallback = (typeof title === 'string' && title.trim()) ? title.trim() : 'creation';
        const filename = prompt('Enter filename:', fallback) || fallback;
        const finalName = filename.endsWith('.png') ? filename : `${filename}.png`;
        try {

            let href = url;
            let revoke = null;
            const blob = toBlob(url);
            if (blob) {
                href = URL.createObjectURL(blob);
                revoke = href;
            }
            const link = Object.assign(document.createElement('a'), { href, download: finalName });
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            if (revoke) setTimeout(() => URL.revokeObjectURL(revoke), 1000);
        } catch (error) {
            console.error('Canvas save failed:', error);
        }
    },

    saveRecording: () => async (blob, _ext, title) => {
        if (!blob) { console.warn('No recording available to save'); return; }
        const fallback = (typeof title === 'string' && title.trim()) ? title.trim() : 'myPaperLand Movie';
        const filename = prompt('Enter filename:', fallback) || fallback;
        try {
            const url = URL.createObjectURL(blob);
            const link = Object.assign(document.createElement('a'), { href: url, download: filename });
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch (error) {
            console.error('Recording save failed:', error);
        }
    }
};

export const listeners = {

    keyboard: (shell, cm6) => {
        const { EditorView } = cm6;

        const shouldCapture = (e) =>
            !e.ctrlKey && !e.metaKey &&
            (e.key.length === 1 || ['Enter', 'Backspace', 'Delete'].includes(e.key)) &&
            !['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(document.activeElement?.tagName) &&

            !document.activeElement?.closest?.('.cm-editor') &&

            !outerDrafting() &&
            !shell.hasFocus &&
            !shell.state.readOnly;

        return {
            mount: () => {
                const handler = (e) => {
                    if (shouldCapture(e)) {
                        shell.focus();

                        const head = shell.state.selection.main.head;
                        shell.dispatch({ effects: EditorView.scrollIntoView(head, { y: 'nearest' }) });
                    }
                };
                document.addEventListener('keydown', handler);
                return () => document.removeEventListener('keydown', handler);
            }
        };
    },

    selection: (selectionBridge) => ({
        mount: () => {
            const setMode = (hasSelection) => {
                const deck = document.getElementById('commanddeck');
                if (deck) deck.dataset.deckMode = hasSelection ? 'control' : 'command';
            };

            const handler = ({ selection }) => {
                if (!selection || selection.ranges.length !== 1) return setMode(false);
                const range = selection.ranges[0];
                setMode(range.from !== range.to);
            };

            setMode(false);
            return selectionBridge.sub(handler);
        }
    }),

    theme: (callback) => ({
        mount: () => {
            const handler = () => {
                const theme = document.documentElement.getAttribute('data-theme');
                callback(theme === 'dark' ? 'abbott' : 'everforest');
            };
            const observer = new MutationObserver(handler);
            observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
            handler();
            return () => observer.disconnect();
        }
    }),

    resizer: (callback) => ({
        mount: (canvas) => {
            const observer = new ResizeObserver(callback);
            observer.observe(canvas);
            return () => observer.disconnect();
        }
    }),
};
