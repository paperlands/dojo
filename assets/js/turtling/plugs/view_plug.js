import { experience } from '../profile/world_flow.js'
import { sameViewProjection, viewPose } from '../view_snapshot.js'
import { ambientFacets } from '../ambient_facets.js'

const descriptor = {
    detail: 'effective camera',
    spawn: false,
    facets: ambientFacets.view,
    facetMeta: [{ label: 'span', detail: 'projected distance between two positions in CSS pixels' }],
}

export function createViewPlug() {
    return host => {
        const ambient = host.mountAmbient('view', descriptor)
        let prior
        const publish = view => {
            if (sameViewProjection(prior, view)) return
            const pose = viewPose(view)
            if (!pose) {
                if (prior) ambient.update(false)
                prior = null
                return
            }
            prior = view
            ambient.update({
                ...pose,
                extra: {
                    status: view.status, width: view.width, height: view.height,
                    worldToView: view.worldToView, projection: view.projection,
                },
            })
        }
        publish(host.viewSnapshot())
        const deliver = ({ view }) => {
            const input = experience(host.scheduler)
            if (input) input.feedback(view?.frame, () => publish(view))
            else publish(view)
        }
        host.arena.add(host.onViewFrame(deliver))
    }
}
