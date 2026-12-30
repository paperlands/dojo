export function composeLayers(ctx, layers, width, height) {
    for (const layer of layers ?? []) {

        if (!(layer?.width > 0) || !(layer?.height > 0)) continue
        ctx.drawImage(layer, 0, 0, width, height)
    }
}

export function inkOf(ctx, layers, width, height, canvasInk) {
    return layers?.length ? ctx.getImageData(0, 0, width, height) : canvasInk
}

const ALPHA_MASK = (() => {
    const probe = new Uint32Array(new Uint8Array([0, 0, 0, 0xff]).buffer)
    return probe[0] === 0xff000000 ? 0xff000000 : 0xff
})()

function alphaWords(data) {
    if (data.byteOffset % 4 !== 0 || data.byteLength % 4 !== 0) return null
    return new Uint32Array(data.buffer, data.byteOffset, data.byteLength / 4)
}

export function inkBox(imageData) {
    const { width, height, data } = imageData ?? {}
    if (!(width > 0) || !(height > 0) || !data) return null
    const words = alphaWords(data)
    let xMin = width, xMax = -1, yMin = height, yMax = -1
    if (words) {
        for (let y = 0; y < height; y++) {
            const rowStart = y * width
            let first = 0
            while (first < width && (words[rowStart + first] & ALPHA_MASK) === 0) first++
            if (first === width) continue
            let last = width - 1
            while (last > first && (words[rowStart + last] & ALPHA_MASK) === 0) last--
            if (first < xMin) xMin = first
            if (last > xMax) xMax = last
            if (y < yMin) yMin = y
            yMax = y
        }
    } else {

        for (let y = 0; y < height; y++) {
            const rowStart = y * width * 4
            let first = 0
            while (first < width && data[rowStart + first * 4 + 3] === 0) first++
            if (first === width) continue
            let last = width - 1
            while (last > first && data[rowStart + last * 4 + 3] === 0) last--
            if (first < xMin) xMin = first
            if (last > xMax) xMax = last
            if (y < yMin) yMin = y
            yMax = y
        }
    }
    if (xMax < xMin || yMax < yMin) return null
    return { x: xMin, y: yMin, width: xMax - xMin + 1, height: yMax - yMin + 1 }
}

export function cropInto(ctx, source, box, { pad = 0, scale = 1 } = {}) {
    ctx.drawImage(source, box.x, box.y, box.width, box.height,
        pad * scale, pad * scale, box.width * scale, box.height * scale)
}

export function encodeURL(canvas, type, quality) {
    const mime = `image/${type}`
    const synchronous = () => canvas.toDataURL(mime, quality)
    const Reader = globalThis.FileReader
    if (typeof canvas.toBlob !== 'function' || typeof Reader !== 'function') {
        return Promise.resolve(synchronous())
    }
    return new Promise((resolve, reject) => {
        canvas.toBlob((blob) => {

            if (!blob) { resolve(synchronous()); return }
            const reader = new Reader()
            reader.onload = () => resolve(reader.result)
            reader.onerror = () => reject(reader.error ?? new Error('snapshot encode unreadable'))
            reader.readAsDataURL(blob)
        }, mime, quality)
    })
}

export function capScale(maxEdge, width, height) {
    if (!(maxEdge > 0)) return 1
    const longest = Math.max(width, height)
    return longest > maxEdge ? maxEdge / longest : 1
}
