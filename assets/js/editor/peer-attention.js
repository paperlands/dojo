import { temporal } from "../utils/temporal.js"

const stillness = () =>
    typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export function chaseDirection(line, first, last) {
    if (line == null || first == null || last == null) return null;
    if (line < first) return 'above';
    if (line > last) return 'below';
    return null;
}

export function scrollBoxOf(view) {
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

export function mountChase(view, { initials = () => null, onResume } = {}) {
    let line = null;
    let dead = false;
    let host = null;
    let frame = null;
    let inset = null;

    const mark = () => (initials() || '·').trim().slice(0, 2) || '·';

    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'cm-peer-firefly';
    el.hidden = true;
    el.title = 'Follow along';

    el.addEventListener('mousedown', (e) => {
        e.stopPropagation();
    });
    el.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        onResume?.(line);
    });

    const observer = typeof IntersectionObserver === 'function'
        ? new IntersectionObserver(([entry]) => el.classList.toggle('is-still', !entry.isIntersecting))
        : null;

    const sizer = typeof ResizeObserver === 'function'
        ? new ResizeObserver(() => { inset = null; place(); })
        : null;

    const measure = () => {
        if (!host || !frame) return null;
        if (inset) return inset;
        const b = host.getBoundingClientRect();
        const f = frame.getBoundingClientRect();
        return (inset = { top: b.top - f.top, bottom: f.bottom - b.bottom });
    };

    const EDGE = 10;

    const place = () => {
        const at = measure();
        if (!at || !el.dataset.dir) return;
        const above = el.dataset.dir === 'above';
        el.style.top = above ? `${at.top + EDGE}px` : '';
        el.style.bottom = above ? '' : `${at.bottom + EDGE}px`;
    };

    const ensure = () => {
        if (host || dead || view.destroyed) return host;
        const box = scrollBoxOf(view);
        if (!box) return null;
        host = box;
        frame = anchorOf(box);
        inset = null;
        frame.appendChild(el);
        host.addEventListener('scroll', onScroll, { passive: true });
        observer?.observe(host);
        sizer?.observe(host);
        if (frame !== host) sizer?.observe(frame);
        return host;
    };

    const render = () => {
        if (dead || view.destroyed) return;
        if (!ensure()) return;
        const { first, last } = visibleLines(view);
        const dir = chaseDirection(line, first, last);
        el.hidden = dir == null;
        if (!dir) return;
        el.dataset.dir = dir;
        el.textContent = mark();
        place();
    };

    const RUSH = 26;
    let wasAt = null;
    const restFlit = temporal.quiet(() => el.classList.remove('is-flitting'), 140);

    function onScroll() {
        const now = host ? host.scrollTop : 0;
        if (wasAt != null && Math.abs(now - wasAt) > RUSH && !stillness()) {
            el.classList.add('is-flitting');
            restFlit();
        }
        wasAt = now;
        render();
    }

    const cool = temporal.quiet(() => el.classList.remove('is-awake'), 1400);

    const stir = () => {
        if (dead || stillness()) return;
        el.classList.add('is-awake');
        cool();
    };

    return {
        stir,
        update(next) {
            const moved = next !== line;
            line = next ?? null;
            render();
            if (moved) stir();
        },
        cleanup() {
            dead = true;
            cool.cancel();
            restFlit.cancel();
            observer?.disconnect();
            sizer?.disconnect();
            host?.removeEventListener('scroll', onScroll);
            el.remove();
        },
    };
}
