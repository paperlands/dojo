export function installAmbientDoor(evaluator, door) {
    evaluator.beginObservation = door.observe
    evaluator.endObservation = door.unobserved
    evaluator.resolveExternal = door.resolve
    evaluator.resolveSubject = door.subject
    evaluator.ownSubject = door.own
    evaluator.owns = door.owns
    evaluator.isSubject = door.isSubject
    evaluator.resolveSubjectFacet = door.facet
    return evaluator
}
