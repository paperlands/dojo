import assert from 'node:assert/strict'
import test from 'node:test'
import { createArena } from '../../../assets/js/kernel/arena.js'
import { connectDesk } from '../../../assets/js/desk-connection.js'

function setup(t) {
    const life = createArena()
    const win = new EventTarget()
    const root = { id: 'phx-existing', isConnected: true, contains: () => true, dataset: {} }
    const dot = Object.assign(new EventTarget(), { dataset: {}, setAttribute() {} })
    const doc = {
        documentElement: { dataset: {} },
        querySelector: selector => selector === '[data-phx-main]' ? root : { content: 'build' },
        getElementById: () => dot,
    }
    const calls = []
    const live = {
        main: { href: '/shell' }, hasPendingLink: () => false,
        connect() { calls.push('connect') }, disconnect() { calls.push('disconnect') },
        redirect(to) { calls.push(to) }, reloadWithJitter() { calls.push('reload') },
    }
    const request = Promise.withResolvers()
    const reply = Promise.withResolvers()
    const globals = { window: win, document: doc, fetch: (_, options) => {
        request.resolve(options)
        return reply.promise
    } }
    for (const [key, value] of Object.entries(globals)) {
        const prior = Object.getOwnPropertyDescriptor(globalThis, key)
        Object.defineProperty(globalThis, key, { configurable: true, value })
        t.after(() => prior ? Object.defineProperty(globalThis, key, prior) : delete globalThis[key])
    }
    t.after(() => life.destroy())
    return { life, live, calls, request, reply, dot }
}

test('an expired local boot waits for the network; teardown disarms the listener', t => {
    const { live, life, calls, dot } = setup(t)
    const prior = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: false } })
    t.after(() => prior ? Object.defineProperty(globalThis, 'navigator', prior) : delete globalThis.navigator)
    connectDesk(live, { content: '' }, life)
    assert.equal(dot.dataset.conn, 'offline')
    life.destroy()
    window.dispatchEvent(new Event('online'))
    assert.deepEqual(calls, ['disconnect'])
})

test('an incompatible room retires a renewal, not the desk; only a click reloads', async t => {
    const { live, life, calls, request, reply, dot } = setup(t)
    window.location = { reload: () => calls.push('reload') }
    connectDesk(live, { content: 'stale' }, life)
    live.reloadWithJitter()
    const { signal } = await request.promise
    live.redirect('/shell/update')
    assert.equal(signal.aborted, true)
    assert.equal(life.alive, true)
    assert.equal(dot.dataset.update, 'required')
    assert.equal(dot.dataset.conn, 'offline')
    reply.resolve(new Response('retired', { status: 503 }))
    await new Promise(setImmediate)
    live.redirect('/shell/update')
    live.reloadWithJitter()
    assert.deepEqual(calls, ['connect', 'disconnect', 'disconnect'])
    dot.dispatchEvent(new Event('click'))
    assert.equal(calls.at(-1), 'reload')
    life.destroy()
    dot.dispatchEvent(new Event('click'))
    assert.equal(calls.length, 4)
})

test('one renewal owns concurrent failures, never ordinary navigation or a retired desk', async t => {
    const { live, life, calls, request, reply } = setup(t)
    const { redirect, reloadWithJitter } = live
    connectDesk(live, { content: 'stale' }, life)
    live.redirect('/welcome')
    live.redirect('/shell')
    live.reloadWithJitter()
    const { signal, headers } = await request.promise
    assert.equal(headers['x-dojo-lv-id'], 'phx-existing')
    assert.deepEqual(calls, ['connect', '/welcome', 'disconnect'])
    life.destroy()
    assert.equal(signal.aborted, true)
    assert.equal(live.redirect, redirect)
    assert.equal(live.reloadWithJitter, reloadWithJitter)
    reply.resolve(new Response('late', { status: 503 }))
    await new Promise(setImmediate)
    assert.deepEqual(calls, ['connect', '/welcome', 'disconnect'])
})
