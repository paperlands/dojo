import { createArena } from "../kernel/arena.js"
import { temporal } from "../utils/temporal.js"

const LONG_PRESS_MS = 500

export class Tabber {
    constructor(containerId = 'tabs', scaffoldId = 'tab-scaffold-root') {
        this.container = document.getElementById(containerId);
        this.scaffold = document.getElementById(scaffoldId);
        this.template = this.scaffold.cloneNode(true);

        this._arenas = new Map();
    }

    addTab(id, name) {
        const clone = this.template.cloneNode(true);
        const tab = this.configureTab(clone, id, name);
        this.insertTab(tab);
        this.activateTab(tab);
        return tab;
    }

    configureTab(element, id, name) {
        const arena = createArena();
        this._arenas.set(id, arena);

        Object.assign(element, {
            id: `tab-scaffold-${id}`,
            style: { visibility: 'visible' }
        });

        element.classList.add('tab-instance');
        element.dataset.tabId = id;
        element.style.display = "flex"

        const input = element.querySelector('input');
        if (input) {
            input.id = `tab-input-name-${id}`;
            input.value = name;

            arena.on(input, 'blur', () => {
                    this.dispatch('phx:opBuffer', { op: 'rename', target: id });
            });

            arena.on(input, 'keydown', e => {
                if (e.key === 'Enter') {
                    input.blur();
                }
            });

        }

        const close = element.querySelector('.close');
        if (close) {
            arena.on(close, 'click', (e) => {
                e.stopPropagation()
                this.dispatch('phx:opBuffer', { op: 'close', target: id })
            });
        }

        let longPressed = false;

        const longPress = temporal.quiet(() => {
            longPressed = true;
            this.dispatch('phx:opBuffer', { op: 'activate', target: id });
        }, LONG_PRESS_MS);
        arena.add(longPress.cancel);

        arena.on(element, 'click', (e) => {
            if (longPressed) { longPressed = false; return; }
            if (e.shiftKey) {
                this.dispatch('phx:opBuffer', { op: 'activate', target: id })
            } else {
                this.dispatch('phx:opBuffer', { op: 'select', target: id })
            }
        });

        arena.on(element, 'touchstart', () => {
            longPressed = false;
            longPress();
        }, { passive: true });
        arena.on(element, 'touchend', longPress.cancel);
        arena.on(element, 'touchmove', longPress.cancel);

        return element;
    }

    insertTab(tab) {

        this.container.appendChild(tab);
    }

    activateTab(tab) {

        this.container.querySelectorAll('.tab-instance')
            .forEach(t => {t.removeAttribute('data-alive')
                           t.querySelector('.close').removeAttribute('data-alive', '')}
                    );

        tab.setAttribute('data-alive', '');
        this.scrolltoTab(tab)
        tab.querySelector('.close').setAttribute('data-alive', '')
    }

    scrolltoTab(tab) {

        const tabLeft = tab.offsetLeft;
        const tabWidth = tab.offsetWidth;
        const containerWidth = this.container.clientWidth;
        const currentScroll = this.container.scrollLeft;

        const targetScroll = tabLeft - (containerWidth / 2) + (tabWidth / 2);

        const maxScroll = this.container.scrollWidth - containerWidth;
        const boundedScroll = Math.max(0, Math.min(targetScroll, maxScroll));

        this.container.scrollTo({
            left: boundedScroll,
            behavior: 'smooth'
        });

    }

    focusTab(tab){
        const input = tab.querySelector('input');
        if (input) {
            input.disabled = false;
            input.focus();
            input.select();
        }

    }

    selectTab(targetId) {
        const target = this.container.querySelector(`[data-tab-id="${targetId}"]`);
        if (target) this.activateTab(target);
    }

    readTabName(targetId) {
        const tab = this.container.querySelector(`[data-tab-id="${targetId}"]`);
        if (!tab) return;
        const input = tab.querySelector('input');
        if (input) {
            return input.value
        }
    }

    setActive(targetId) {
        const tab = this.container.querySelector(`[data-tab-id="${targetId}"]`);
        tab?.setAttribute('data-active', '');
    }

    clearActive(targetId) {
        const tab = this.container.querySelector(`[data-tab-id="${targetId}"]`);
        tab?.removeAttribute('data-active');
    }

    clearAllActive() {
        this.container.querySelectorAll('.tab-instance[data-active]')
            .forEach(t => t.removeAttribute('data-active'));
    }

    closeTab(targetId) {
        const tab = this.container.querySelector(`[data-tab-id="${targetId}"]`);
        if (!tab) return;
        this._arenas.get(targetId)?.destroy();
        this._arenas.delete(targetId);
        tab.remove();
    }

    dispatch(eventName, detail) {
        window.dispatchEvent(new CustomEvent(eventName, { detail }));
    }
}
