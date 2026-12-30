import test from 'node:test'
import assert from 'node:assert/strict'
import { createArena } from '../../../assets/js/kernel/arena.js'
import { bindName } from '../../../assets/js/hooks/box.js'
import { sessionName } from '../../../assets/js/hooks/shell/session-name.js'

function open(t, stored, value = '') {
    const prior = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
    const storage = { getItem: () => stored, setItem: (_, next) => { stored = next } }
    Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true })
    t.after(() => prior ? Object.defineProperty(globalThis, 'localStorage', prior) : delete globalThis.localStorage)
    const arena = createArena()
    t.after(() => arena.destroy())
    const input = Object.assign(new EventTarget(), { id: 'change-name', value, defaultValue: value })
    input.querySelector = selector => selector === '#change-name' ? input : null
    bindName(input, arena)
    return input
}

test('a parked desk restores the actual name input, including Escape’s reset value', t => {
    const input = open(t, '{"name":"liu bai"}')
    assert.equal(input.value, 'liu bai')
    assert.equal(input.defaultValue, input.value)
    input.value = 'Ada'
    input.dispatchEvent(new Event('blur'))
    assert.equal(sessionName(), 'Ada')
    assert.equal(input.defaultValue, 'Ada')
})

test('storage never overwrites a name already on screen', t => {
    assert.equal(open(t, '{"name":"old"}', 'current').value, 'current')
})

test('an unknown name leaves the field empty', t => {
    assert.equal(open(t, '{"settings":{"locale":"es"}}').value, '')
})

test('unreadable storage is not a broken desk', t => {
    assert.equal(open(t, 'not json').value, '')
})
