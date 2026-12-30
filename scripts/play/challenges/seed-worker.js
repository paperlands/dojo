import { sketch } from './seeds.mjs'

let drawing
self.onmessage = ({data}) => {
    try {
        if (data.code !== undefined) drawing = sketch(data.code)
        for (const event of data.events) drawing.move(event)
        self.postMessage(drawing.picture())
    } catch (error) {
        self.postMessage({error:error.message})
    }
}
