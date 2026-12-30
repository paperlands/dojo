export const style = `
:host {
    all: initial; position: fixed; z-index: 2147483646; inset: 12px 12px auto auto;
    color-scheme: dark; color: #e7eef1; font: 13px/1.45 system-ui, sans-serif;
    --dim: #a0b0bd; --edge: #2b3a49; --mint: #7ae2c1; --sky: #9dc9ff; --warn: #ffc580;
}
:host([left]) { inset: 12px auto auto 12px }
* { box-sizing: border-box }
[hidden] { display: none !important }
aside {
    display: flex; flex-direction: column; width: min(626px, 100vw - 24px); height: min(840px, 100dvh - 24px);
    background: #111b25; border: 1px solid #415260; border-radius: 12px;
    box-shadow: 0 16px 58px #0006; overflow: hidden; font-variant-numeric: tabular-nums;
}
button, input { color: inherit; font: inherit; background: none; border: 0; border-radius: 5px; padding: 5px 8px; min-width: 0 }
button { cursor: pointer }
button:hover, button[aria-pressed=true] { background: #283a4a; color: white }
button:disabled { opacity: .4; cursor: default }
button:focus-visible, input:focus-visible { outline: 2px solid var(--sky); outline-offset: -2px }
header, nav, .tools, .pages, .tags, footer, .tabs { display: flex; align-items: center; gap: 5px }
header { padding: 10px 12px }
strong { font-size: 14px; font-weight: 600; letter-spacing: .03em }
code, pre, time, .mono, dl, #command input { font-family: "Adwaita Mono", "DejaVu Sans Mono", monospace }
.report { width: max-content; min-width: 100%; margin: 0; padding: 10px 18px; font-size: 13px; line-height: 1.65; color: #c8dce9 }
.report button { padding: 0; font: inherit; vertical-align: baseline; border-radius: 2px; color: var(--mint) }
.report button:is(:hover,[aria-pressed=true]) { color: #06171a; background: var(--mint) }
.report .minus { color: #ffbd98; background: #40292980 }
.report .plus { color: #a1e8cc; background: #163e3680 }
.report :is(.minus,.plus) button:not(:hover,[aria-pressed=true]) { color: inherit; text-decoration: underline dotted }
#command { border-top: 1px solid var(--edge); margin: 0 }
#inputs { flex-wrap: wrap; border-bottom: 1px solid var(--edge); padding: 3px 12px 8px }
#inputs button { text-transform: capitalize; font-size: 12px; flex: 1 }
#command [data-action=journey] { color: var(--mint) }
#command input { font-size: 12px; line-height: 1.55 }
.live { color: var(--mint) }
.warn { color: var(--warn) !important }
.right { margin-left: auto }
nav { padding: 0 12px 9px; color: var(--dim) }
nav button { flex: 1 0 auto; font-weight: 550; font-size: 12px; padding-inline: 5px }
@media (max-width: 630px) {
    nav { flex-wrap: wrap }
    nav button { flex-basis: 22% }
    .report { font-size: 11px }
}
header button:first-of-type, #compact { border: 1px solid #456256; color: var(--mint) }
#compact { padding: 8px 14px; background: #111b25; box-shadow: 0 4px 15px #0003 }
.stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; padding: 9px 14px; background: #182532; border-block: 1px solid var(--edge) }
.stats b { display: block; font-size: 18px; font-weight: 500; color: white }
small, .muted, footer, .stats, .pages { font-size: 11px; color: var(--dim) }
.tools { padding: 9px 12px 5px }
input { background: #0c141d; flex: 1; border: 1px solid var(--edge); padding: 6px 9px }
input::placeholder { color: #8fa4b5 }
.pages { padding: 1px 12px 5px }
#body, #detail { overflow: auto; overscroll-behavior: contain; scrollbar-color: #43566a transparent; scrollbar-width: thin }
#body { flex: 1; min-height: 70px }
#detail { max-height: 39%; padding: 11px 14px; background: #152330; border-top: 1px solid #43566a }
.row { border-radius: 0; border-top: 1px solid #22303e; width: 100%; text-align: left; display: grid; align-items: center; gap: 8px; padding: 7px 13px }
.row[aria-pressed=true] { box-shadow: inset 3px 0 var(--mint) }
.row > * { overflow: hidden; white-space: nowrap; text-overflow: ellipsis }
.event { grid-template-columns: 44px 9px minmax(0,1fr) auto 57px }
.entity { grid-template-columns: 45px minmax(0,1fr) auto }
code, pre, time, .mono { font-size: 12px; line-height: 1.5; color: var(--dim) }
time { text-align: right }
.dot { display: inline-block; width: 7px; height: 7px; border-radius: 2px; background: currentColor }
.hand { color: var(--mint) }
.world { color: var(--sky) }
.tags { flex-wrap: wrap; margin-top: 6px }
.tags button, .tag { background: #243949; color: var(--sky); font-size: 12px; padding: 3px 7px }
.tags button:hover { background: #375165 }
dl { display: grid; grid-template-columns: auto 1fr; margin: 8px 14px; gap: 3px 12px; font-size: 12px }
#detail dl { margin-inline: 0 }
dt { color: var(--dim) }
dd { margin: 0; overflow-wrap: anywhere }
h3 { font-size: 11px; text-transform: uppercase; letter-spacing: .08em; color: var(--dim); margin: 12px 14px 6px }
p { color: var(--dim); margin: 10px 14px; line-height: 1.6 }
#detail p { margin: 5px 0 }
footer { padding: 7px 12px; border-top: 1px solid var(--edge); flex-wrap: wrap }
footer button { padding: 4px 6px }
#scope { display: flex; gap: 2px; border-radius: 6px; background: #0c141d; padding: 2px }
#scope [aria-pressed=true] { color: var(--mint) }
#gap { padding: 5px 12px; font-size: 11px; max-height: 54px; overflow: auto }
.bar { height: 4px; border-radius: 2px; background: #253644; margin: 5px 0 0 }
.fill { height: 100%; background: currentColor }
.metric { grid-template-columns: minmax(0,1fr) 46px 50px }
.timing { grid-template-columns: minmax(0,1fr) repeat(3, 65px) }
.timing time { color: #c2d3e2 }
#chart { display: flex; gap: 2px; align-items: end; height: 38px; padding: 3px 14px 0 }
#chart span { flex: 1; min-height: 1px; background: var(--edge) }
#chart i { display: block }
.edge { display: grid; align-items: center; grid-template-columns: minmax(0,1fr) 20px minmax(0,1.65fr) 20px minmax(0,1fr); padding: 6px 12px; border-top: 1px solid #21303c }
.edge button { background: #1b2a36; overflow-wrap: anywhere; padding: 4px; font-size: 12px; width: 100% }
.edge button:hover, .edge button[aria-pressed=true] { background: #344a5a }
.edge small { display: block }
.edge .ref { color: #cedcec; border: 1px solid #334956; background: transparent; margin-block: 1px }
.edge .ref:hover { background: #24394a }
.arrow { text-align: center; color: #7f95a8 }
.flow-note { margin: 6px 14px; font-size: 11px }
.exit { color: var(--warn) }
@media (max-height: 540px) {
    .stats, #chart { display: none }
    header { padding-block: 5px }
    #detail { max-height: 30% }
}
@media (max-width: 440px) {
    header, footer { flex-wrap: wrap; gap: 2px }
    header button { padding-inline: 5px }
    .event { grid-template-columns: 39px 7px minmax(0,1fr) 50px }
    .event small { display: none }
    .timing { grid-template-columns: minmax(0,1fr) repeat(3, 50px) }
}
`
