import { Terminal } from "../../terminal.js"
import { computePosition, offset } from "../../../vendor/floating-ui.dom.umd.min";
import { temporal } from "../../utils/temporal.js"
import { outerDrafting } from "./term-cell.js"
import { toBlob } from "../../keep/kinds/snap.js"

let cm6 = null;

export async function bootShell(hook) {
    const arena = hook.arena;

    if (!cm6) cm6 = await import(location.origin + "/vendor/cm6.js?v=6.43.7-030a3151");
    if (!arena.alive) return null;
    const term = new Terminal(hook.el, cm6);
    const release = () => term.destroy();
    if (!arena.alive) { release(); return null; }
    arena.add(release);
    return { term, cm6 };
}

const findNumericTokenAt = (line, ch) => {
    const numRegex = /[+-]?\d*\.\d+|[+-]?\d+/g;
    let match;
    while ((match = numRegex.exec(line)) !== null) {
        if (match.index <= ch && ch <= match.index + match[0].length) {
            return { text: match[0], index: match.index };
        }
    }
    return null;
};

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
            let hadSelection = false;

            const handler = (selection) => {
                if (!selection || selection.ranges.length !== 1) return;

                const range = selection.ranges[0];
                const hasSelection = range.from !== range.to;

                if (hadSelection && !hasSelection) {
                    document.querySelector('.command-keyselector')?.click();
                } else if (!hadSelection && hasSelection) {
                    document.querySelector('.control-keyselector')?.click();
                }

                hadSelection = hasSelection;
            };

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

    slider: (shell, slider, cm6) => {
        return {
            mount: () => {
                const handler = (event) => {
                    const selection = window.getSelection();
                    if (!selection || selection.rangeCount <= 0) return slider.hide();

                    const offset = shell.posAtCoords({ x: event.clientX, y: event.clientY });
                    if (offset === null) return slider.hide();

                    const lineInfo = shell.state.doc.lineAt(offset);
                    const line     = lineInfo.text;
                    const ch       = offset - lineInfo.from;

                    const result = findNumericTokenAt(line, ch) || findNumericTokenAt(line, ch + 1);

                    if (result) {
                        slider.show(shell, { lineOffset: lineInfo.from, tokenStart: result.index }, result.text, event);
                    } else {
                        slider.hide();
                    }
                };

                shell.dom.addEventListener('dblclick', handler);
                return () => shell.dom.removeEventListener('dblclick', handler);
            }
        };
    },
};

export const mutators = {

    slider: (sliderId) => {
        const element = document.getElementById(sliderId);
        let observer;

        const hide = () => {
            if (!element) return;
            element.classList.add('hidden');
            if (observer) { observer.disconnect(); observer = null; }
        };

        const hideQuiet = temporal.quiet(hide, 2000);
        const onOver = () => hideQuiet.cancel();
        const onLeave = () => hideQuiet();

        return {
            mount: () => {
                if (!element) return () => {};
                element.addEventListener('mouseover', onOver);
                element.addEventListener('mouseleave', onLeave);
                return () => {
                    element.removeEventListener('mouseover', onOver);
                    element.removeEventListener('mouseleave', onLeave);
                    hideQuiet.cancel();
                    hide();
                };
            },

            show: (view, pos, token, event) => {
                if (!element) return;
                element.classList.remove('hidden');

                const selection = window.getSelection();
                const rect = selection.getRangeAt(0).getBoundingClientRect();

                computePosition(event.target, element, {
                    placement: 'top-end',
                    middleware: [offset(5)]
                }).then(({ x, y }) => {
                    Object.assign(element.style, { left: `${rect.x}px`, top: `${y}px` });
                });

                let tokenFrom = pos.lineOffset + pos.tokenStart;
                let tokenTo = tokenFrom + token.length;

                if (observer) observer.disconnect();
                observer = new MutationObserver((mutations) => {
                    const sliderValue = Math.round(7.2 * (mutations[0].target.getAttribute('slideval') - 50));
                    const newText = sliderValue.toString();

                    view.dispatch({
                        changes: { from: tokenFrom, to: tokenTo, insert: newText }
                    });

                    tokenTo = tokenFrom + newText.length;
                });

                observer.observe(element, {
                    subtree: true, childList: true, attributeFilter: ['slideval']
                });

                hideQuiet();
            },

            hide,
        };
    }
};
