import { endUnresolved, failRun, openInstant, suspend } from './coroutine.js'
import { interpretReply, isThenable, requestShell } from './motion_cert.js'
import { grantPassage, publishesTogether } from './journey.js'

const parked = { verdict: 'parked', produced: true }
const retired = { verdict: 'ended', produced: true }
const fault = error => ({ kind: 'fault', message: `motion responder failed: ${error?.message ?? error}` })

function ask(respond, attempt, refusalStroke, delayed) {
    try {
        const raw = respond(requestShell(attempt))
        if (!isThenable(raw)) return interpretReply(raw, refusalStroke)
        const promise = Promise.resolve(raw)
        if (delayed) return { promise }
        promise.catch(() => {})
        return attempt.request.command === 'hand'
            ? { kind: 'unresolved', message: 'hand admission must settle synchronously' }
            : { kind: 'fault', message: 'motion responder returned a Promise; use motionAdmissionAsync for delayed replies' }
    } catch (error) { return fault(error) }
}

function subscribe(promise, refusalStroke, receive) {
    function finish(offer) {
        const send = receive
        receive = null
        send?.(offer)
    }
    promise.then(value => {
        if (!receive) return
        let offer
        try { offer = interpretReply(value, refusalStroke) }
        catch (error) { offer = fault(error) }
        finish(offer)
    }, error => finish(fault(error)))
    return () => { receive = null }
}

function park(writer, state) {
    openInstant(writer)
    suspend(writer, 'admission', { seq: ++writer.motionSeq, verdict: null, ...state })
    return writer.suspension
}

export function createAdmission({ motionAdmission, motionAdmissionAsync }, refusalStroke, { permits, assess, apply }) {
    const respond = motionAdmissionAsync ?? motionAdmission
    const undated = new Set()

    function receive(attempt, offer, ticket, consuming = false) {
        const { writer } = attempt
        if (writer.suspension !== ticket) return retired
        if (!permits(writer)) {
            if (offer.arrival === null) undated.add(writer)
            park(writer, { reply: { verdict: offer, attempt } })
            return parked
        }
        if (offer.arrival === null) offer = { ...offer, arrival: writer._root._time.horizon }
        const candidate = assess(attempt, offer)
        if (candidate.kind === 'accept') candidate.journey = grantPassage(attempt, candidate)
        return deliver(attempt, candidate, ticket, consuming)
    }

    function deliver(attempt, candidate, ticket, consuming) {
        const { writer } = attempt
        if (writer.suspension !== ticket) return retired
        const publishes = candidate.kind === 'accept' && publishesTogether(writer, candidate)
        if (!permits(writer) || (!consuming && candidate.kind === 'accept' && !publishes)) {
            park(writer, { verdict: candidate, attempt })
            return parked
        }
        const verdict = apply(attempt, candidate)
        if (writer.suspension !== ticket) return retired
        if (verdict.kind === 'fault') return failRun(writer, { kind: 'motion', message: verdict.message })
        if (verdict.kind === 'unresolved') return endUnresolved(writer, verdict.message)
        park(writer, { verdict })
        return parked
    }

    function program(attempt) {
        const { writer, request } = attempt
        const ticket = park(writer)
        if (!respond) return receive(attempt, { kind: 'accept', pose: request.requested, component: [] }, ticket)
        if (attempt.guarded) return receive(attempt, {
            kind: 'refuse', ink: 'break', message: 'a guarded step needs the default producer',
        }, ticket)
        const offer = ask(respond, attempt, refusalStroke, motionAdmissionAsync)
        if (!offer.promise) return receive(attempt, offer, ticket)
        if (writer.suspension !== ticket) {
            offer.promise.catch(() => {})
            return retired
        }
        ticket.cancel = subscribe(offer.promise, refusalStroke, reply => {
            if (attempt.timing && reply.kind === 'accept') reply.arrival = null
            receive(attempt, reply, ticket)
        })
        return parked
    }

    function resume(writer) {
        const ticket = writer.suspension
        if (ticket.reply) {
            const { attempt, verdict } = ticket.reply
            ticket.reply = null
            receive(attempt, verdict, ticket, true)
        } else if (ticket.attempt) {
            const { attempt, verdict } = ticket
            ticket.attempt = ticket.verdict = null
            deliver(attempt, verdict, ticket, true)
        }
        if (writer.done) return retired
        if (!writer.suspension?.verdict || !permits(writer)) return { verdict: 'parked' }
        return null
    }

    function hand(attempt) {
        if (!motionAdmission) return { kind: 'unresolved' }
        return ask(motionAdmission, attempt, refusalStroke, false)
    }

    function reconsider() {
        for (const writer of undated) {
            const offer = writer.suspension?.reply?.verdict
            if (offer?.arrival === null) {
                if (!permits(writer)) continue
                offer.arrival = writer._root._time.horizon
            }
            undated.delete(writer)
        }
    }

    return { builtin: !respond, program, hand, resume, reconsider }
}
