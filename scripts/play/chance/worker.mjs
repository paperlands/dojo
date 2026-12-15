import { field } from './field.mjs'

let look
self.onmessage = ({ data: { source, x } }) => {
    try {
        if (source !== undefined) look = field(source)
        self.postMessage({ x, marks: look(x) })
    } catch (error) {
        self.postMessage({ error: error.message })
    }
}
