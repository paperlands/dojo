export const DEFAULT_STYLE = Object.freeze({
    down: true, color: 'silver', thickness: 2,
    speed: Infinity, turnSpeed: Infinity,
    showTurtle: 10, label: 5,
})

function setting(style, key, fallbackColor) {
    if (key === 'color') return style?.color || fallbackColor || DEFAULT_STYLE.color
    return style?.[key] ?? DEFAULT_STYLE[key]
}

export function instruments({ style, color, fallbackColor, lens }) {
    const read = key => setting(style, key, fallbackColor)
    return {
        pen: { down: !lens && read('down'), color: color || read('color'), thickness: read('thickness') },
        pace: { speed: read('speed'), turnSpeed: read('turnSpeed') },
        headSize: read('showTurtle'),
        labelSize: read('label'),
    }
}

export function inheritedStyle({ pen, pace, headSize, labelSize }) {
    return { ...pen, ...pace, showTurtle: headSize, label: labelSize }
}

const fields = Object.keys(DEFAULT_STYLE)

export function sameStartingStyle(a, b, fallbackColor) {
    return fields.every(key => setting(a, key, fallbackColor) === setting(b, key, fallbackColor))
}

export const instant = pace => pace.speed === Infinity && pace.turnSpeed === Infinity
