import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'

const port = Number(process.argv[2] ?? 8147)
const home = '/scripts/play/challenges/index.html'
const root = new URL('../../../', import.meta.url)
const allowed = /^\/(?:scripts\/play\/(?:challenges\/[\w-]+\.(?:html|css|m?js)|rungs\/[\w-]+\.plang)|test\/js\/laws\/harness\.mjs|assets\/js\/(?:[\w-]+\/)*[\w.-]+\.js)$/
const type = { html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', plang: 'text/plain' }

createServer(async (req, res) => {
    const path = req.url.split('?')[0]
    if (path === '/') return res.writeHead(302, { Location: home }).end()
    if (!allowed.test(path)) return res.writeHead(404).end()
    try {
        const bytes = await readFile(new URL(path.slice(1), root))
        res.writeHead(200, { 'Content-Type': `${type[path.split('.').at(-1)]}; charset=utf-8`, 'Cache-Control': 'no-cache' })
        res.end(bytes)
    } catch {
        res.writeHead(404).end()
    }
}).listen(port, '127.0.0.1', () => console.log(`Garden: http://127.0.0.1:${port}/`))
