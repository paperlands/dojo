export const LAB_STABILITY = "experimental"

export const LAB_INPUTS = [
    'motionAdmission', 'motionAdmissionAsync', 'motionValidate', 'refusalStroke', 'observePureGoto',
]

export function labInputs(law) {
    if (law == null) return {}
    const inputs = {}
    for (const key of Object.keys(law)) {
        if (!LAB_INPUTS.includes(key)) throw new Error(`unknown laboratory input: ${key}`)
        inputs[key] = law[key]
    }
    return inputs
}
