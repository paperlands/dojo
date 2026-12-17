import { Matrix4, Quaternion } from '../../utils/three-entry.js'
import { Versor } from '../mafs/versors.js'
import { recenterPose } from '../view.js'
import { sameViewProjection } from '../view_snapshot.js'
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
            if (view?.status !== 'ready') {
                if (prior) ambient.update(false)
                prior = null
                return
            }
            if (sameViewProjection(prior, view)) return
            prior = view
            const pose = new Matrix4().fromArray(view.worldToView).invert()
            const q = new Quaternion().setFromRotationMatrix(pose)
            ambient.update({
                position: pose.elements.slice(12, 15),
                rotation: Versor.raw(q.w, q.x, q.y, q.z).multiply(recenterPose().rotation),
                extra: {
                    status: view.status, width: view.width, height: view.height,
                    worldToView: view.worldToView, projection: view.projection,
                },
            })
        }
        publish(host.viewSnapshot())
        host.arena.add(host.onViewFrame(({ view }) => publish(view)))
    }
}
