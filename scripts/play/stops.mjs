import { pathToFileURL } from 'node:url'
export function stops(windows) {
    if (!windows.length || windows.some(([lo, hi], i) =>
        !Number.isSafeInteger(lo) || !Number.isSafeInteger(hi) ||
        lo > hi || (i && lo <= windows[i - 1][1]))) {
        throw Error('Expected ascending, disjoint closed windows with integer endpoints')
    }
    const [left, firstEnd] = windows[0], [lastStart, right] = windows.at(-1)
    const radius = (right - left) / 2
    const rows = ['hide', `jmpto ${left} 0`, 'let A', 'let A.y = 0', 'let A.z = 0']
    const mid = left + radius
    rows.push(`jmpto ${mid} 0`)
    if (left === right || firstEnd !== left || lastStart !== right) {
        rows.push('', 'let T', `let T.x = ${mid}`, 'let T.z = 0', `let distance(A,T) = ${radius}`)
    }
    for (let i = 1; i < windows.length; i++) {
        const p = 'P' + i
        rows.push('', `let ${p}`, `let ${p}.y = 0`, `let ${p}.z = 0`,
            `let ${p}.x >= ${windows[i][0] - radius}`, `let ${p}.x <= ${windows[i - 1][1] + radius}`,
            `let distance(A,${p}) = ${radius}`)
    }
    return rows.join('\n')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    try {
        const windows = process.argv.slice(2).map(token => {
            if (!/^-?\d+(?::-?\d+)?$/.test(token)) throw Error('Use stops such as -7 -4:0 8 10:20')
            const [lo, hi = lo] = token.split(':').map(Number)
            return [lo, hi]
        })
        console.log(stops(windows))
    } catch (error) {
        console.error(error.message)
        process.exitCode = 1
    }
}
