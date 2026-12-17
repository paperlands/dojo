import { temporal } from "../utils/temporal.js"

const stillness = () =>
    typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export function chaseDirection(line, first, last) {
    if (line == null || first == null || last == null) return null;
    if (line < first) return 'above';
    if (line > last) return 'below';
    return null;
}

function scrollBoxOf(view) {
    return view?.scrollDOM ?? null;
}

export function visibleLines(view) {
    const box = scrollBoxOf(view);
    if (!view || view.destroyed || !box) return { first: null, last: null };
    const { doc } = view.state;
    const at = (h) => {
        try { return doc.lineAt(view.lineBlockAtHeight(h).from).number; }
        catch { return null; }
    };
    const top = box.scrollTop;
    return { first: at(top), last: at(top + box.clientHeight - 1) };
}

export function follow(view, line, opts) {
    if (!view || view.destroyed || line == null) return false;
    const { doc } = view.state;
    if (line < 1 || line > doc.lines) return false;
    view.dispatch({ selection: { anchor: doc.line(line).from } });
    followTo(view, line, opts);
    return true;
}

const glides = new WeakMap();

const easeOut = (p) => 1 - Math.pow(1 - p, 3);

function glide(box, target, quiet) {
    haltGlide(box);
    const from = box.scrollTop;
    const distance = target - from;
    const ms = stillness() ? 0 : Math.min(560, 170 + Math.abs(distance) * 0.22);
    if (!ms) { box.scrollTop = target; quiet?.(0); return; }

    quiet?.(ms + 120);
    const t0 = performance.now();
    const step = (now) => {
        const p = Math.min(1, (now - t0) / ms);
        box.scrollTop = from + distance * easeOut(p);
        if (p < 1) { glides.set(box, requestAnimationFrame(step)); return; }
        glides.delete(box);
        quiet?.(0);
    };
    glides.set(box, requestAnimationFrame(step));
}

function haltGlide(box) {
    const raf = box && glides.get(box);
    if (raf != null) { cancelAnimationFrame(raf); glides.delete(box); }
}

export function haltFollow(view) {
    haltGlide(scrollBoxOf(view));
}

export function followTo(view, line, { quiet } = {}) {
    if (!view || view.destroyed || line == null) return;
    const { doc } = view.state;
    if (line < 1 || line > doc.lines) return;

    const box = scrollBoxOf(view);
    if (!box) return;

    let block;
    try { block = view.lineBlockAt(doc.line(line).from); } catch { return; }
    if (!block) return;

    const target = Math.max(0, Math.min(
        block.top - (box.clientHeight - block.height) / 2,
        Math.max(0, box.scrollHeight - box.clientHeight),
    ));

    if (Math.abs(target - box.scrollTop) < 2) return;

    glide(box, target, quiet);
}

export function anchorOf(box) {
    for (let el = box?.parentElement; el instanceof HTMLElement; el = el.parentElement) {
        const cs = getComputedStyle(el);
        if (cs.position !== 'static' && !/auto|scroll|overlay/.test(cs.overflowY)) return el;
    }
    return box ?? null;
}

export function mountChase(view, { initials = () => null, onToggle } = {}) {
    let line = null;
    let foreground = false;
    let dead = false;
    let host = null;
    let frame = null;
    let name = null;
    let pressed = false;
    let lastDoc = null;

    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'cm-peer-firefly';
    el.hidden = true;
    el.addEventListener('click', (e) => {
        e.stopPropagation();
        if (el.hidden) return;
        onToggle?.();
        if (e.detail > 0 && pressed && !view.destroyed) view.focus();
    });

    const sizer = typeof ResizeObserver === 'function' ? new ResizeObserver(render) : null;
    const measure = {
        key: el,
        read() {
            if (dead || view.destroyed || line == null || !host?.clientHeight) return null;
            const { first, last } = visibleLines(view);
            if (first == null || last == null || line > view.state.doc.lines) return null;
            const dir = chaseDirection(line, first, last);
            const b = host.getBoundingClientRect();
            const f = frame.getBoundingClientRect();
            if (dir) return { dir, top: b.top - f.top, bottom: f.bottom - b.bottom };

            const pos = view.state.doc.line(line).from;
            const block = view.lineBlockAt(pos);
            const center = view.coordsAtPos(pos);
            const y = center ? (center.top + center.bottom) / 2
                : view.documentTop + block.top + block.height / 2;
            const r = el.offsetHeight / 2 || 12;
            return { top: Math.max(b.top + r, Math.min(b.bottom - r, y)) - f.top };
        },
        write(at) {
            if (dead) return;
            el.hidden = at == null;
            if (!at) return;
            if (at.dir) el.dataset.dir = at.dir;
            else delete el.dataset.dir;
            el.style.top = at.dir === 'below' ? '' : `${at.top + (at.dir ? 10 : 0)}px`;
            el.style.bottom = at.dir === 'below' ? `${at.bottom + 10}px` : '';
        },
    };

    function render() {
        if (dead || view.destroyed) return;
        if (line == null) {
            el.hidden = true;
            return;
        }
        if (!host) {
            host = scrollBoxOf(view);
            if (!host) return;
            frame = anchorOf(host);
            frame.appendChild(el);
            host.addEventListener('scroll', render, { passive: true });
            sizer?.observe(host);
        }
        view.requestMeasure(measure);
    }

    const cool = temporal.quiet(() => el.classList.remove('is-awake'), 1400);

    const stir = () => {
        if (dead || pressed || !foreground || stillness()) return;
        el.classList.add('is-awake');
        cool();
    };

    return {
        stir,
        update(next, { following = false, attended = false } = {}) {
            const doc = view.state.doc;
            const peer = initials()?.trim() || '';
            next ??= null;
            if (lastDoc === doc && line === next && foreground === attended && name === peer && pressed === following) return;
            lastDoc = doc;
            line = next;
            foreground = attended;
            if (!attended || following || line == null) el.classList.remove('is-awake');
            if (name !== peer || pressed !== following) {
                name = peer;
                pressed = following;
                const label = peer ? `Follow ${peer}` : 'Follow peer';
                el.textContent = following ? label : peer.slice(0, 2) || '·';
                el.setAttribute('aria-label', label);
                el.setAttribute('aria-pressed', String(following));
                el.title = following ? 'Stop following' : label;
            }
            render();
        },
        cleanup() {
            dead = true;
            cool.cancel();
            sizer?.disconnect();
            host?.removeEventListener('scroll', render);
            el.remove();
        },
    };
}
