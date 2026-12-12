export function statusText(signal) {
    return signal.payload != null
        ? `${signal.msg} ${signal.payload}`
        : (signal.msg ?? '')
}

export function buildSlot(signal, ch, { showSource, fade, onSourceClick }) {
    const el = document.createElement('div')
    el.className = `${showSource ? 'nerve-hud-msg' : 'nerve-hud-status-line'} pointer-events-auto ${ch.css}`
    if (fade) el.style.setProperty('--hud-fade', `${ch.fadeMs}ms`)
    else      el.classList.add('nerve-no-fade')

    if (showSource) {
        const src = document.createElement('span')
        src.className = 'nerve-source'
        src.textContent = signal.source
        if (onSourceClick) src.addEventListener('click', (e) => {
            e.stopPropagation()
            onSourceClick(signal)
        })
        el.appendChild(src)
    }

    const msg = document.createElement('span')
    msg.className = 'nerve-msg'
    el.appendChild(msg)

    const count = signal.kind === 'helios' ? document.createElement('span') : null
    if (count) {
        count.className = 'nerve-helios-count'
        el.appendChild(count)
    }
    paintMessage(msg, count, signal)

    if (signal.tally > 1) {
        const tally = document.createElement('span')
        tally.className = 'nerve-tally'
        tally.textContent = `○ ${signal.tally}`
        el.appendChild(tally)
    }

    if (signal.ref) el.style.cursor = 'pointer'

    return el
}

function paintMessage(msg, count, signal) {
    if (msg) {
        const text = count ? String(signal.msg ?? '') : statusText(signal)
        if (msg.textContent !== text) msg.textContent = text
    }
    if (count) {
        const text = String(signal.payload ?? '')
        if (count.textContent !== text) count.textContent = text
    }
}

export function makeSlot(signal, ch, opts) {
    const el = buildSlot(signal, ch, opts)
    const slot = {
        signal,
        ch,
        el,
        update(next) {
            slot.signal = next
            paintMessage(el.querySelector('.nerve-msg'), el.querySelector('.nerve-helios-count'), next)
            let tally = el.querySelector('.nerve-tally')
            if (next.tally > 1) {
                if (!tally) {
                    tally = document.createElement('span')
                    tally.className = 'nerve-tally'
                    el.appendChild(tally)
                }
                const text = `○ ${next.tally}`
                if (tally.textContent !== text) tally.textContent = text
            } else if (tally) {
                tally.remove()
            }
        },
    }
    return slot
}
