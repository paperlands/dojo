import test from 'node:test'
import assert from 'node:assert/strict'
import { Recorder } from '../../../assets/js/turtling/export/recorder.js'

function fixture() {
    const gate = Promise.withResolvers()
    let cancelled = 0
    const recorder = Object.assign(Object.create(Recorder.prototype), {
        _canvas: { width: 100, height: 100 },
        _config: { autoNegotiate: false, codec: 'vp9', frameRate: 30 },
        _state: 'idle',
        _initializeOutput() {
            this._output = { cancel: async () => { cancelled++ } }
            return gate.promise
        },
    })
    return { recorder, gate, cancels: () => cancelled }
}

test('no capture is offered while loading or starting the video encoder', async () => {
    const { recorder, gate } = fixture()
    const starting = recorder.startRecording()
    assert.equal(recorder.isRecording, false)
    assert.equal(recorder.captureFrame(), false)
    gate.resolve()
    await starting
    assert.equal(recorder.isRecording, true)
})

test('destroying the recorder while the encoder starts cancels rather than arming a closed stage', async () => {
    const { recorder, gate, cancels } = fixture()
    const starting = recorder.startRecording()
    recorder.destroy()
    gate.reject(new Error('encoder cancelled'))
    await starting
    assert.equal(cancels(), 1)
    assert.equal(recorder.isRecording, false)
    assert.equal(recorder.isDestroyed, true)
})
