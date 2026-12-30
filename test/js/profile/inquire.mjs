import assert from 'node:assert/strict'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'
import * as river from './river_study.mjs'
import * as bells from './bell_study.mjs'
import * as pins from './conservation/experiment.mjs'
import * as returns from './return_study.mjs'
import * as wheels from './shares_study.mjs'
import * as sun from './other_answer_study.mjs'
import * as authority from './authority_study.mjs'
import * as encounter from './encounter_study.mjs'
import * as gauge from './gauge_study.mjs'
import * as reader from './reader_study.mjs'
import * as aperture from './aperture_study.mjs'
import { discern, differentiate, runs } from './inquiry.mjs'

function decisions({ history, trials }) {
    return trials.map(t => {
        const { pins } = history.cuts[t.cut]
        const columns = key => pins.map(p => p[key])
        const fault = history.fault ? history.fault + '@' + history.after : 'clean'
        return {
            label: [history.order, fault, t.candidate, '#' + t.gate].join('/'),
            seen: { candidate: t.candidate, prior: t.prior, committed: columns('committed'),
                wanted: columns('wanted'), visible: columns('actual') },
            answers: { decision: t.accept ? 'commit' : 'obstructed' },
        }
    })
}

const studies = {
    encounter: {
        source: encounter, readings: ({ trials }) => trials, given: ['opening'], ask: 'afterM',
        title: 'Same opening point, same freedom — which encounter is it?',
        display: encounter.display,
    },
    gauge: {
        source: gauge, readings: ({ trials }) => trials, given: ['shiftT', 'shiftQ'], ask: 'qWork',
        title: 'When A and B move together without changing B*A, can the shape tell who woke?',
        display: gauge.display,
    },
    aperture: {
        source: aperture, readings: ({ trials }) => trials, given: ['east','tilt','north'], ask: 'corner',
        title: 'What can no view of the final drawing recover?',
        display: aperture.display,
    },
    reader: {
        source: reader, readings: ({ trials }) => trials, given: ['homeShift', 'tally'], ask: 'drag12',
        title: 'When three quoted drawings sit at zero, can shape or tally tell their step or work?',
        display: reader.display,
    },
    authority: {
        source: authority, readings: ({ trials }) => trials, given: ['values', 'suppliers', 'work'], ask: 'next',
        title: 'When two tens agree, which one will the gate follow?',
    },
    sun: {
        source: sun, readings: sun.readings, given: ['letters', 'poses', 'steps'], ask: 'faithful',
        title: 'Does Rose finish where following every solar step would take her?',
    },
    shares: {
        source: wheels, readings: wheels.shares, given: ['spin'], ask: 'branches',
        title: 'How many ways could the first wheel split while preserving both balances?',
        display: wheels.showShares,
    },
    memory: {
        source: wheels, readings: ({ trials }) => trials, given: ['before', 'now', 'inputs', 'work'], ask: 'otherStart',
        title: 'Would the same reading survive a different beginning?',
        display: wheels.showMemory,
    },
    splits: {
        source: wheels, readings: wheels.splits, given: ['triple', 'parts', 'balanced'], ask: 'retired',
        title: 'Can the two balances decide who survives a split?',
        display: wheels.showSplits,
    },
    origins: {
        source: returns, readings: returns.origins, given: ['requests', 'after', 'omit'], ask: 'reached',
        title: 'Which requests can a reading reach from the very same drawing?',
    },
    returns: {
        source: returns, readings: ({ trials }) => trials, given: ['requests', 'ink', 'work'], ask: 'supplier',
        title: 'Do identical marks and equal work identify the request that supplied the drawing?',
    },
    river: {
        source: river, readings: river.readings, given: ['fish', 'chord'], ask: 'first',
        title: 'Can the remembered journeys tell us who moved first?',
    },
    bells: {
        source: bells, readings: bells.readings, given: ['bell', 'heights', 'flight'], ask: 'since',
        title: 'How many landings since the preceding bell?',
    },
    pins: {
        source: pins, readings: decisions, given: ['committed', 'candidate'], ask: 'decision',
        title: 'Can committed positions predict the next decision?',
    },
}

const show = x => JSON.stringify(x)
export function report(rows, given, ask, explore = false) {
    const { observations, unavailable, pairs, conflicts, witness, additions, choices } =
        (explore ? differentiate : discern)(rows, given, ask)
    const lines = [observations + ' observations · given ' + given.join(' + ') + ' → ' + ask]
    if (unavailable.length) lines.push(unavailable.length + ' unavailable · ' + unavailable[0].label + ': ' + unavailable[0].reason)
    if (choices?.length) {
        lines.push('Next reading · pairs left · disagreements left · separated · lost to missing evidence · witness')
        for (const c of choices) {
            const example = c.witness?.map(w => w.label).join(' ≠ ') ?? (c.pairs ? 'agree in sample' : 'no pair')
            lines.push('  ' + [c.key, c.pairs, c.conflicts, c.separated, c.lost, example].join(' · '))
            for (const key of c.additions) {
                const { pairs } = discern(rows, [...c.given, key], ask)
                lines.push('    + ' + key + ' separates the rest · ' + (pairs ? pairs + ' pairs left' : 'no pair left to test'))
            }
        }
    }
    if (!pairs) return [...lines, 'No matching pair. These observations do not test the question.'].join('\n')
    if (!witness) return [...lines, pairs + ' matching pairs · no disagreement in this sample'].join('\n')
    lines.push(conflicts + (conflicts === 1 ? ' disagreement' : ' disagreements') +
        ' among ' + pairs + (pairs === 1 ? ' matching pair' : ' matching pairs'))
    for (const k of given) lines.push('  ' + k + ' = ' + show(witness[0].seen[k]))
    for (const w of witness) {
        lines.push('  ' + w.label + ' → ' + show(w.answer))
        if (w.note) lines.push('    ' + w.note)
    }
    lines.push(additions.length ? 'Each separates every disagreement here: ' + additions.join(', ')
        : 'No single additional reading separates every disagreement here.')
    return lines.join('\n')
}

async function main() {
    const flag = { type: 'boolean' }, word = { type: 'string' }
    const { values, positionals } = parseArgs({ allowPositionals: true, options: {
        ask: word, given: word, only: word, json: flag, replay: flag, list: flag, choices: flag,
    } })
    if (values.list) {
        for (const [name, study] of Object.entries(studies)) console.log(name + ' · ' + study.title)
        return
    }
    const name = positionals[0] ?? 'river'
    assert.ok(positionals.length <= 1 && Object.hasOwn(studies, name), 'choose ' + Object.keys(studies).join(', '))
    const study = studies[name]
    const ask = values.ask ?? study.ask, given = values.given?.split(',') ?? study.given
    const only = values.only?.split(',') ?? []
    assert.ok(!values.json || !(values.ask || values.given || values.only || values.choices), '--json exports whole histories; filter on replay')
    const rows = []
    let count = 0
    for await (const run of runs(study.source, values.replay && process.stdin)) {
        count++
        if (values.json) console.log(JSON.stringify(run.history))
        else for (const row of study.readings(run)) {
            if (only.every(part => row.label.split('/').includes(part))) rows.push(row)
        }
    }
    assert.ok(count, 'no histories')
    if (values.json) return
    if (name === 'origins' && rows.length <= 12) {
        for (const row of rows) console.log(row.label.padEnd(30) + (row.unavailable.reached ?? show(row.answers.reached)))
    }
    if (name === 'river') {
        const pad = (x, n) => x.padEnd(n)
        console.log(pad('order/intent/service', 23) + pad('fish', 17) + pad('meetings', 29) + 'area')
        for (const { label, seen: { fish, chord, area } } of rows) {
            const meetings = chord.map(run => run.map(xy => xy.join(',')).join(' → ')).join(' | ')
            console.log(pad(label, 23) + pad(fish.join(' '), 17) + pad(meetings, 29) + area)
        }
        console.log('→ connected · | separate strokes · clock held at 0 ms\n')
    }
    if (rows.length && study.display) console.log(study.display(rows) + '\n')
    console.log(report(rows, given, ask, values.choices))
    console.log('Evidence: ' + Object.keys(rows[0].seen).join(', ') + '\nQuestions: ' + Object.keys(rows[0].answers).join(', '))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
