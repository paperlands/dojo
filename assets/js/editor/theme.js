const PROSE_FONT = 'ui-serif, Georgia, "Iowan Old Style", "Palatino Linotype", serif';
const CODE_FONT  = '"FiraCode", ui-monospace, monospace';

const BASE_FONT_SIZE   = '16px';
const BASE_LINE_HEIGHT = '1.6';

const H1 = '1.58em', H2 = '1.32em', H3 = '1.1em';

const PHOSPHOR  = 'rgb(240 168 61)';
const ERROR_RED = 'oklch(0.63 0.21 25)';
const GOLD      = 'rgb(241 219 164)';
const DIM       = 'rgb(93 83 102)';

const cursorStyles = (backgroundColor, color) => ({
    '.cm-content': { lineHeight: BASE_LINE_HEIGHT, caretColor: backgroundColor },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: backgroundColor },
    '.cm-content ::selection': { backgroundColor, color, textShadow: 'none' },
    '.cm-block-end': {
        position: 'absolute',
        pointerEvents: 'none',
        width: '1ch',
        height: '1.1em',
        marginTop: '0.25em',
    },
    '&.cm-focused .cm-line:has(.cm-block-caret)': { caretColor: 'transparent' },
    '&.cm-focused:not([data-number-scrubbing]) .cm-block-caret': {
        '--caret-ink': backgroundColor,
        backgroundColor,
        color,
        textShadow: 'none',
        boxShadow: `0 0 0.45em color-mix(in srgb, ${backgroundColor} 36%, transparent)`,
    },
    '&.cm-focused:not([data-number-scrubbing]) .cm-block-caret *': { color: 'inherit', textShadow: 'none' },
    '&.cm-focused:not([data-number-scrubbing]) .cm-block-end:has(+ .cm-proposal-ghost)': {
        backgroundColor: 'transparent',
        boxShadow: `inset 0 0 0 1px ${backgroundColor}`,
    },
});

const completionStyles = ({ shadow, facetColor, boldKeywords }) => ({
    '.cm-tooltip.cm-tooltip-autocomplete, .cm-tooltip.cm-slot-hint': {
        backgroundColor: 'color-mix(in oklch, var(--color-base-100) 94%, transparent)',
        backdropFilter: 'blur(8px)',
        border: '1px solid color-mix(in oklch, var(--color-accent) 72%, transparent)',
        borderRadius: '7px',
        boxShadow: shadow,
        padding: '4px 0',
        fontFamily: CODE_FONT,
        fontSize: '13px',
    },
    '.cm-tooltip-autocomplete > ul': {
        maxHeight: '18em',
        margin: '0',
        padding: '0',
    },
    '.cm-tooltip.cm-tooltip-autocomplete:has(completion-section) > ul': {
        maxHeight: 'min(22em, 45vh)',
    },
    '.cm-tooltip-autocomplete > ul > li': {
        padding: '3px 12px 3px 10px',
        lineHeight: '1.45',
        color: 'var(--color-secondary-content)',
        borderLeft: '2px solid transparent',
        transition: 'background-color 120ms ease, border-color 120ms ease',
    },
    '.cm-tooltip-autocomplete > ul > li[aria-selected]': {
        backgroundColor: 'color-mix(in oklch, var(--color-accent) 32%, transparent)',
        borderLeftColor: 'var(--color-primary)',
    },
    '.cm-tooltip-autocomplete > ul > li.cm-dojo-kind-keyword[aria-selected], .cm-tooltip-autocomplete > ul > li.cm-dojo-role-control[aria-selected]': {
        backgroundColor: 'color-mix(in oklch, var(--color-lint-commands) 14%, transparent)',
        borderLeftColor: 'var(--color-lint-commands)',
    },
    '.cm-tooltip-autocomplete > ul > li.cm-dojo-kind-def[aria-selected], .cm-tooltip-autocomplete > ul > li.cm-dojo-kind-fn[aria-selected]': {
        backgroundColor: 'color-mix(in oklch, var(--color-lint-function-names) 14%, transparent)',
        borderLeftColor: 'var(--color-lint-function-names)',
    },
    '.cm-tooltip-autocomplete completion-section': {
        padding: '7px 12px 2px',
        color: 'color-mix(in oklch, var(--color-secondary-content) 55%, transparent)',
        fontSize: '9px',
        letterSpacing: '0.16em',
        textTransform: 'uppercase',
    },
    '.cm-completionLabel': {
        fontFamily: CODE_FONT,
    },
    '.cm-completionDetail': {
        color: 'color-mix(in oklch, var(--color-secondary-content) 64%, transparent)',
        fontStyle: 'italic',
        fontSize: '0.85em',
        marginLeft: '0.6em',
    },
    '.cm-dojo-icon': {
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: '16px',
        height: '16px',
        marginRight: '7px',
        verticalAlign: '-3px',
        color: 'var(--color-primary)',
        flexShrink: '0',
    },
    '.cm-dojo-icon-svg': {
        width: '15px',
        height: '15px',
        fill: 'currentColor',
    },
    '.cm-dojo-swatch': {
        display: 'inline-block',
        width: '10px',
        height: '10px',
        borderRadius: '9999px',
        marginRight: '8px',
        verticalAlign: '-1px',
        border: '1px solid color-mix(in oklch, var(--color-base-content) 30%, transparent)',
        flexShrink: '0',
    },
    '.cm-dojo-swatch[data-metal]': {
        backgroundImage: 'linear-gradient(145deg, rgb(255 255 255 / .55) 0%, transparent 42%, rgb(0 0 0 / .35) 100%)',
    },
    '.cm-dojo-kind-verb .cm-completionLabel': {
        color: 'var(--color-lint-commands)',
        fontWeight: boldKeywords,
    },
    '.cm-dojo-kind-verb .cm-dojo-icon': {
        color: 'var(--color-primary)',
    },
    '.cm-dojo-kind-keyword .cm-completionLabel, .cm-dojo-role-control .cm-completionLabel': {
        color: 'var(--color-lint-commands)',
        fontWeight: boldKeywords,
    },
    '.cm-dojo-kind-keyword .cm-dojo-icon, .cm-dojo-role-control .cm-dojo-icon': {
        color: 'var(--color-primary)',
    },
    '.cm-dojo-kind-def .cm-completionLabel, .cm-dojo-kind-fn .cm-completionLabel': {
        color: 'var(--color-lint-function-names)',
    },
    '.cm-dojo-kind-def .cm-dojo-icon, .cm-dojo-kind-fn .cm-dojo-icon': {
        color: 'var(--color-lint-function-names)',
    },
    '.cm-dojo-kind-local .cm-completionLabel': {
        color: 'var(--color-lint-function-variables)',
    },
    '.cm-dojo-kind-facet .cm-completionLabel': {
        color: facetColor,
    },
    '.cm-dojo-kind-function .cm-completionLabel, .cm-dojo-kind-constant .cm-completionLabel': {
        color: 'var(--color-lint-operators)',
    },
    '.cm-dojo-kind-color .cm-completionLabel': {
        color: 'var(--color-lint-input-string)',
    },
    '.cm-tooltip.cm-slot-hint': {
        display: 'flex',
        alignItems: 'center',
        flexWrap: 'wrap',
        padding: '2px',
        gap: '2px',
        maxWidth: 'calc(100vw - 16px)',
        fontSize: '12px',
        color: 'var(--color-secondary-content)',
        userSelect: 'none',
    },
    '.cm-slot-hint button': {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '6px',
        background: 'transparent',
        color: 'inherit',
        border: 'none',
        borderRadius: '5px',
        minHeight: '28px',
        padding: '3px 7px',
        font: 'inherit',
        cursor: 'pointer',
        touchAction: 'manipulation',
    },
    '.cm-slot-hint button:first-child::before': {
        content: '"+"',
        fontWeight: 'bold',
        fontSize: '1.25em',
        lineHeight: '1',
        color: 'var(--color-accent-content)',
    },
    '.cm-slot-hint button + button': {
        color: 'color-mix(in oklch, var(--color-secondary-content) 75%, transparent)',
    },
    '.cm-slot-hint kbd': {
        minWidth: '1.4em',
        padding: '1px 4px',
        borderRadius: '4px',
        font: 'inherit',
        lineHeight: '1.35',
        fontSize: '0.87em',
        color: 'color-mix(in oklch, var(--color-secondary-content) 78%, transparent)',
        boxShadow: 'inset 0 0 0 1px color-mix(in oklch, currentColor 28%, transparent)',
    },
    '.cm-slot-hint button:hover, .cm-slot-hint button:focus-visible, .cm-tooltip-autocomplete.cm-completion-branch > ul > li:hover': {
        backgroundColor: 'color-mix(in oklch, var(--color-accent) 25%, transparent)',
        color: 'var(--color-secondary-content)',
    },
    '.cm-slot-hint button:active': {
        backgroundColor: 'color-mix(in oklch, var(--color-accent) 50%, transparent)',
    },
    '.cm-tooltip.cm-tooltip-autocomplete.cm-completion-branch': {
        padding: '4px 5px',
    },
    '.cm-tooltip-autocomplete.cm-completion-branch > ul': {
        display: 'flex',
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: '4px',
        maxWidth: 'min(420px, calc(100vw - 28px))',
        maxHeight: 'min(18em, 45vh)',
    },
    '.cm-dojo-param': {
        marginLeft: '0.6em',
        fontFamily: CODE_FONT,
    },
    '.cm-dojo-param, .cm-completion-branch .cm-dojo-kind-local .cm-completionLabel': {
        color: 'color-mix(in oklch, var(--color-lint-function-variables) 65%, var(--color-secondary-content))',
    },
    '.cm-tooltip-autocomplete.cm-completion-branch > ul > li': {
        display: 'inline-flex',
        flexDirection: 'row',
        alignItems: 'center',
        gap: '4px',
        padding: '3px 9px',
        minHeight: '28px',
        cursor: 'pointer',
        borderRadius: '5px',
        borderLeft: 'none',
        fontSize: '12px',
        lineHeight: '1.3',
        backgroundColor: 'color-mix(in oklch, var(--color-base-content) 6%, transparent)',
        boxShadow: 'inset 0 0 0 1px color-mix(in oklch, var(--color-accent) 42%, transparent)',
    },
    '.cm-tooltip-autocomplete.cm-completion-branch > ul > li[aria-selected]': {
        paddingLeft: '9px',
        borderLeft: 'none',
        backgroundColor: 'color-mix(in oklch, var(--color-accent) 34%, transparent)',
        boxShadow: 'inset 0 0 0 1px color-mix(in oklch, var(--color-primary) 78%, transparent)',
    },
    '.cm-tooltip-autocomplete.cm-completion-branch > ul > li.cm-dojo-kind-keyword[aria-selected], .cm-tooltip-autocomplete.cm-completion-branch > ul > li.cm-dojo-role-control[aria-selected]': {
        backgroundColor: 'color-mix(in oklch, var(--color-lint-commands) 16%, transparent)',
        boxShadow: 'inset 0 0 0 1px color-mix(in oklch, var(--color-lint-commands) 75%, transparent)',
    },
    '.cm-tooltip-autocomplete.cm-completion-branch .cm-dojo-swatch': {
        marginRight: '4px',
    },
    '@media (pointer: coarse)': {
        '.cm-slot-hint kbd': { display: 'none' },
    },
    '@media (any-pointer: coarse)': {
        '.cm-tooltip-autocomplete > ul > li': { display: 'flex', alignItems: 'center' },
        '.cm-slot-hint button, .cm-tooltip-autocomplete > ul > li, .cm-tooltip-autocomplete.cm-completion-branch > ul > li': {
            boxSizing: 'border-box', minHeight: '44px', minWidth: '44px',
        },
    },
    '.cm-tooltip-autocomplete.cm-completion-branch .cm-completionDetail': {
        marginLeft: '0.25em',
        fontSize: '0.78em',
        opacity: '0.72',
    },
    '.cm-wrap-edge': {
        whiteSpace: 'pre',
        paddingLeft: '6px',
        color: 'color-mix(in oklch, var(--color-lint-commands) 72%, var(--color-secondary-content))',
        opacity: '0.88',
        fontStyle: 'italic',
        pointerEvents: 'none',
    },
    '.cm-wrap-edge[data-caption]::after': {
        content: 'attr(data-caption)',
        fontStyle: 'normal',
        marginLeft: '1em',
        fontSize: '0.75em',
        color: 'color-mix(in oklch, var(--helios-moon) 72%, transparent)',
    },
    '.cm-line.cm-wrap-body': {
        paddingLeft: 'calc(6px + 2ch)',
        boxShadow: 'inset 2px 0 color-mix(in oklch, var(--color-lint-commands) 50%, transparent)',
    },
    '.cm-completion-wrap .cm-completionDetail': { display: 'none' },
    '.cm-tooltip-autocomplete.cm-completion-wrap > ul': { gap: '3px' },
    '.cm-tooltip-autocomplete.cm-completion-wrap > ul > li': { paddingInline: '7px' },
    '.cm-line:has(> .cm-argument-note)': { position: 'relative', overflow: 'clip' },
    '.cm-line:has(> .cm-argument-note) .cm-proposal-ghost:not(.cm-proposal-ghost-armed)': {
        opacity: '0.8',
    },
    '.cm-argument-note': {
        position: 'absolute',
        marginLeft: '1em',
        color: 'color-mix(in oklch, var(--helios-moon) 63%, transparent)',
        fontFamily: CODE_FONT,
        fontSize: '0.75em',
        fontStyle: 'normal',
        letterSpacing: '0.02em',
        lineHeight: '2.15',
        pointerEvents: 'none',
        userSelect: 'none',
    },
    '.cm-argument-note > span': {
        display: '-webkit-box',
        WebkitBoxOrient: 'vertical',
        WebkitLineClamp: '1',
        overflowWrap: 'anywhere',
        whiteSpace: 'normal',
        maxHeight: '2.15em',
        overflow: 'hidden',
    },
    '.cm-proposal-ghost': {
        color: 'var(--well-ink)',
        opacity: '0.78',
        borderBottom: '1px dotted var(--well-rule)',
        paddingBottom: '1px',
    },
    '.cm-proposal-ghost-armed': {
        color: 'var(--well-ink-awake)',
        opacity: '0.92',
        borderBottom: '1px solid var(--color-accent-content)',
    },
    '.cm-proposal-ghost-armed::after': {
        content: '" ⌖"',
        fontStyle: 'normal',
        color: 'var(--color-accent-content)',
        opacity: '0.72',
    },
    '.cm-proposal-ghost-optional': {
        opacity: '0.5',
        borderBottomStyle: 'dashed',
        fontStyle: 'italic',
    },
    '.cm-proposal-ghost-optional::after': {
        content: '" ⇥"',
        fontStyle: 'normal',
        fontSize: '0.82em',
        opacity: '0.74',
        color: 'var(--color-accent-content)',
    },
    '.cm-proposal-ghost-stale': {
        color: 'var(--well-ink)',
        opacity: '0.32',
        borderBottom: 'none',
        fontStyle: 'italic',
    },
    '.cm-proposal-replace': {
        backgroundColor: 'color-mix(in oklch, var(--color-primary) 12%, transparent)',
        borderBottom: '1px dashed color-mix(in oklch, var(--color-primary) 50%, transparent)',
    },
    '.cm-snippetField': {
        backgroundColor: 'color-mix(in oklch, var(--color-primary) 16%, transparent)',
        borderRadius: '2px',
        boxShadow: 'inset 0 -1px 0 color-mix(in oklch, var(--color-primary) 45%, transparent)',
    },
    '&[data-number-scrubbing] .cm-content': { caretColor: 'transparent' },
    '&[data-number-scrubbing] .cm-matchingBracket': { backgroundColor: 'transparent', outline: 'none' },
    '&[data-number-scrubbing] .cm-activeLine, &[data-number-scrubbing] .cm-activeLineGutter': {
        backgroundColor: 'transparent',
    },
    '.cm-number-scrub-hover': {
        cursor: 'ew-resize',
        textDecoration: 'underline dotted color-mix(in oklch, var(--helios-sun, var(--color-primary)) 72%, transparent)',
        textUnderlineOffset: '2px',
        borderRadius: '2px',
    },
    '.cm-number-scrub-link': {
        backgroundColor: 'color-mix(in oklch, var(--helios-sun, var(--color-primary)) 16%, transparent)',
        boxShadow: 'inset 0 -1px 0 color-mix(in oklch, var(--helios-sun, var(--color-primary)) 62%, transparent)',
        borderRadius: '2px',
    },
    '.cm-number-scrubbing': {
        cursor: 'ew-resize',
        backgroundColor: 'color-mix(in oklch, var(--color-primary) 22%, transparent)',
        boxShadow: 'inset 0 -1.5px 0 color-mix(in oklch, var(--color-primary) 78%, transparent)',
        borderRadius: '2px',
    },
    '.cm-number-scrub-ghost': {
        display: 'inline',
        padding: '0 1px',
        fontVariantNumeric: 'tabular-nums',
    },
    '.cm-number-scrub-readout': {
        display: 'inline-block',
        marginLeft: '3px',
        padding: '0 4px',
        fontSize: '0.88em',
        fontVariantNumeric: 'tabular-nums',
        borderRadius: '3px',
        color: 'var(--color-primary)',
        backgroundColor: 'color-mix(in oklch, var(--color-primary) 16%, transparent)',
        boxShadow: 'inset 0 0 0 1px color-mix(in oklch, var(--color-primary) 34%, transparent)',
        pointerEvents: 'none',
        userSelect: 'none',
    },
    '.cm-number-scrub-readout.cm-number-scrub-magnet': {
        color: 'var(--helios-sun, var(--color-primary))',
        backgroundColor: 'color-mix(in oklch, var(--helios-sun, var(--color-primary)) 24%, transparent)',
        boxShadow: 'inset 0 0 0 1px color-mix(in oklch, var(--helios-sun, var(--color-primary)) 72%, transparent)',
    },
    '.cm-number-scrubbing.cm-number-scrub-magnet': {
        backgroundColor: 'color-mix(in oklch, var(--helios-sun, var(--color-primary)) 30%, transparent)',
        boxShadow: 'inset 0 0 0 1px color-mix(in oklch, var(--helios-sun, var(--color-primary)) 82%, transparent)',
    },
});

const abbottDark = ({ EditorView, HighlightStyle, syntaxHighlighting, tags }) => [
    EditorView.theme({
        '&': {
            backgroundColor: 'rgba(35, 28, 20, .1)',
            color:           'oklch(0.76 0.10 145)',
            fontFamily:      '"FiraCode", ui-monospace,  monospace',
            fontSize:        BASE_FONT_SIZE,
        },

        '.cm-indent-guide': {
            backgroundImage: 'linear-gradient(to right, rgba(251,179,47,0.42) 1px, transparent 1px)',
        },
        '.cm-gutters': {
            backgroundColor: 'rgba(35, 28, 20, .1)',
            border:          'none',
        },
        '.cm-lineNumbers .cm-gutterElement': { color: '#FF9933' },

        ...cursorStyles(PHOSPHOR, 'rgb(22 15 27)'),
        '.cm-activeLine':      { backgroundColor: 'rgba(60, 48, 34, 0.3)' },
        '.cm-activeLineGutter':{ backgroundColor: '#3c3022' },
        '.cm-widgetBuffer': { color: '#fbb32f' },

        '.cm-foldGutter .cm-gutterElement span': {
            cursor:     'pointer',
            fontSize:   '16px',
            color:      '#FF9933',
            marginLeft: '-1px',
            lineHeight: '1.4',
            display:    'block',
        },

        '.cm-foldPlaceholder': {
            fontSize:      '0',
            background:    'transparent',
            border:        'none',
            padding:       '0 2px',
            cursor:        'pointer',
            verticalAlign: 'middle',
        },
        '.cm-foldPlaceholder::after': {
            content:    '"❦"',
            fontSize:   '12px',
            lineHeight: '0.3',
            color:      '#fbb32f',
            cursor:     'pointer',
        },

        '&.cm-focused:not([data-number-scrubbing]) .cm-matchingBracket': {
            backgroundColor: 'oklch(0.188 0.0813 315.13 / 0.8)',
            color: 'oklch(0.992 0.015 100)',
            fontWeight:  'bold',
        },
        '.cm-matchingBracket': {
            outline: '1px solid oklch(0.992 0.015 100 / 0.22)',
        },
        '&.cm-focused .cm-nonmatchingBracket': {
            background: '#f80450',
            color:      '#231c14',
        },
        '.cm-nonmatchingBracket': {
            background: '#f80450',
            color:      '#231c14',
        },
        '&:not([data-number-scrubbing]) .cm-matched-block .cm-indent-guide': {
            backgroundImage: 'linear-gradient(to right, oklch(0.992 0.015 100 / 0.6) 1px, transparent 1px)',
        },

        '.cm-cell-inactive': { opacity: '0.38' },
        '.cm-cell-kindled':  { backgroundColor: 'rgba(160, 234, 0, 0.05)' },

        '.cm-peer-line': {
            backgroundColor: 'color-mix(in oklab, var(--peer-ink) 16%, transparent)',
            boxShadow: 'inset -1px 0 0 color-mix(in oklab, var(--peer-ink) 50%, transparent)',
        },
        '.cm-peer-cell': {
            boxShadow: 'inset -2px 0 0 color-mix(in oklab, var(--peer-ink) 75%, transparent)',
            backgroundColor: 'color-mix(in oklab, var(--peer-ink) 4%, transparent)',
        },

        '.cm-peer-cell.cm-cell-inactive': { opacity: '0.62' },
        '.cm-peer-line.cm-cell-inactive':  { opacity: '0.85' },

        '.cm-lintRange-error': {
            backgroundImage: 'none',
            textDecoration: 'underline wavy oklch(0.63 0.21 25 / 0.85)',
            textUnderlineOffset: '3px',
            backgroundColor: 'oklch(0.63 0.21 25 / 0.08)',
        },
        '.cm-lint-marker': {
            width: '0.75em',
            height: '1em',
        },
        '.cm-lint-marker-error': {
            content: 'none',
            '&:before': {
                content: '"✶"',
                color: ERROR_RED,
                textShadow: '0 0 6px rgb(240 168 61 / 0.6)',
                fontSize: '10px',
                lineHeight: '1.4',
            },
        },
        '.cm-lint-marker-warning': {
            content: 'none',
            '&:before': {
                content: '"!"',
                color: PHOSPHOR,
                fontWeight: '700',
                fontSize: '10px',
                lineHeight: '1.4',
            },
        },
        '.cm-tooltip': {
            backgroundColor: 'rgb(22 15 27 / 0.96)',
            border: '1px solid rgb(240 168 61 / 0.25)',
            color: GOLD,
        },
        '.cm-diagnostic': {
            padding: '3px 8px',
            fontFamily: CODE_FONT,
            fontSize: '12px',
        },
        '.cm-diagnostic-error': { borderLeft: `2px solid ${ERROR_RED}` },
        '.cm-diagnosticSource': {
            color: DIM,
            fontSize: '10px',
            letterSpacing: '0.12em',
            textTransform: 'uppercase',
        },
        ...completionStyles({
            shadow: '0 18px 38px rgb(0 0 0 / 0.42)',
            facetColor: 'var(--color-primary-content)',
            boldKeywords: '600',
        }),

    }, { dark: true }),

    syntaxHighlighting(HighlightStyle.define([
        { tag: tags.keyword,                                        color: '#d80450', fontWeight: 'bold', fontFamily: CODE_FONT },
        { tag: tags.number,                                         color: '#D42A04', fontFamily: CODE_FONT },
        { tag: [tags.variableName,
                tags.definition(tags.variableName),
                tags.standard(tags.name)],                          color: '#D3D05B', fontFamily: CODE_FONT },
        { tag: tags.comment,                                        color: '#fbb32f', fontStyle: 'italic', fontFamily: PROSE_FONT },
        { tag: tags.string,                                         color: '#e6a2f3', fontFamily: CODE_FONT },
        { tag: [tags.bracket, tags.propertyName],                   color: '#fef3b4', fontFamily: CODE_FONT },
        { tag: tags.operator,                                       fontWeight: 'bold', fontFamily: CODE_FONT },
        { tag: tags.tagName,                                        color: '#d80450', fontWeight: 'bold', fontFamily: CODE_FONT },
        { tag: tags.typeName,                                       color: 'oklch(0.68 0.14 140)', fontFamily: CODE_FONT },
        { tag: tags.meta,                                           color: '#ec6c99', fontFamily: CODE_FONT },
        { tag: tags.invalid,                                        color: ERROR_RED, fontFamily: CODE_FONT },

        { tag: tags.lineComment,                                    color: 'rgba(251,179,47,0.3)', fontSize: '0.8em' },
        { tag: tags.labelName,                                      color: '#fbb32f', fontStyle: 'italic', fontFamily: PROSE_FONT, fontSize: '0.85em', letterSpacing: '0.06em' },
        { tag: tags.heading1,                                       color: '#ffd479', fontWeight: 'bold', fontFamily: PROSE_FONT, fontSize: H1 },
        { tag: tags.heading2,                                       color: '#ffd479', fontWeight: 'bold', fontFamily: PROSE_FONT, fontSize: H2 },
        { tag: tags.heading3,                                       color: '#ffd479', fontWeight: 'bold', fontFamily: PROSE_FONT, fontSize: H3 },
        { tag: tags.heading,                                        color: '#ffd479', fontWeight: 'bold', fontFamily: PROSE_FONT },
        { tag: tags.strong,                                         color: '#fbb32f', fontWeight: 'bold', fontFamily: PROSE_FONT },
        { tag: tags.emphasis,                                       color: '#fbb32f', fontStyle: 'italic', fontFamily: PROSE_FONT },
        { tag: tags.quote,                                          color: '#c2b280', fontStyle: 'italic', fontFamily: PROSE_FONT },
        { tag: tags.monospace,                                      fontFamily: CODE_FONT, opacity: '0.6' },
        { tag: tags.link,                                           color: '#e6a2f3', textDecoration: 'underline', textShadow: '0 0 6px rgba(230,162,243,0.7)', fontSize: 'inherit' },
    ])),
];

const everforestLight = ({ EditorView, HighlightStyle, syntaxHighlighting, tags }) => [
    EditorView.theme({
        '&': {
            backgroundColor: 'rgba(253, 246, 227, .1)',
            color: '#5c6a72',
            fontFamily: '"FiraCode", monospace',
            fontSize: BASE_FONT_SIZE,
        },

        '.cm-indent-guide': {
            backgroundImage: 'linear-gradient(to right, rgba(141,161,1,0.38) 1px, transparent 1px)',
        },
        '.cm-gutters': {
            backgroundColor: 'rgba(253, 246, 227, .1)',
            border: 'none',
        },
        '.cm-lineNumbers .cm-gutterElement': { color: 'rgba(164, 173, 158, 0.63)' },
        ...cursorStyles('#814b15', '#fff6de'),
        '.cm-activeLine': { backgroundColor: 'rgba(239, 235, 212, 0.44)' },
        '.cm-activeLineGutter': { backgroundColor: 'rgba(239, 235, 212, 0.44)' },

        '.cm-foldGutter .cm-gutterElement span': {
            cursor: 'pointer',
            fontSize: '16px',
            color: '#8da101',
            marginLeft: '-1px',
            lineHeight: '1.4',
            display: 'block',
        },

        '.cm-foldPlaceholder': {
            fontSize: '0',
            background: 'transparent',
            border: 'none',
            padding: '0 2px',
            cursor: 'pointer',
            verticalAlign: 'middle',
        },
        '.cm-foldPlaceholder::after': {
            content: '"❦"',
            fontSize: '12px',
            lineHeight: '0.3',
            color: '#C89B40',
            cursor: 'pointer',
        },

        '&.cm-focused:not([data-number-scrubbing]) .cm-matchingBracket': {
            backgroundColor: 'oklch(92.43% 0.1151 95.75 / 0.8)',
            color: 'oklch(0.088 0.0413 315.13)',
            fontWeight: 'bold',
        },
        '.cm-matchingBracket': {
            outline: '1px solid oklch(0.088 0.0413 315.13 / 0.22)',
        },
        '&.cm-focused .cm-nonmatchingBracket': {
            background: '#f85552',
            color: '#ffffff',
        },
        '.cm-nonmatchingBracket': {
            background: '#f85552',
            color: '#ffffff',
        },

        '.cm-cell-inactive': { opacity: '0.42' },
        '.cm-cell-kindled':  { backgroundColor: 'rgba(141, 161, 1, 0.07)' },

        '.cm-peer-line': {
            backgroundColor: 'color-mix(in oklab, var(--peer-ink) 14%, transparent)',
            boxShadow: 'inset 0 -1px 0 color-mix(in oklab, var(--peer-ink) 45%, transparent)',
        },
        '.cm-peer-cell': {
            boxShadow: 'inset -2px 0 0 color-mix(in oklab, var(--peer-ink) 70%, transparent)',
            backgroundColor: 'color-mix(in oklab, var(--peer-ink) 4%, transparent)',
        },
        '.cm-peer-cell.cm-cell-inactive': { opacity: '0.66' },
        '.cm-peer-line.cm-cell-inactive':  { opacity: '0.88' },

        '.cm-lintRange-error': {
            backgroundImage: 'none',
            textDecoration: 'underline wavy rgba(248, 85, 82, 0.75)',
            textUnderlineOffset: '3px',
            backgroundColor: 'rgba(248, 85, 82, 0.07)',
        },
        '.cm-lint-marker': {
            width: '0.75em',
            height: '1em',
        },
        '.cm-lint-marker-error': {
            content: 'none',
            '&:before': {
                content: '"✶"',
                color: '#f85552',
                fontSize: '10px',
                lineHeight: '1.4',
            },
        },
        '.cm-lint-marker-warning': {
            content: 'none',
            '&:before': {
                content: '"!"',
                color: '#dfa000',
                fontWeight: '700',
                fontSize: '10px',
                lineHeight: '1.4',
            },
        },
        '.cm-tooltip': {
            backgroundColor: '#fdf6e3',
            border: '1px solid rgb(217 111 55 / 0.35)',
            color: '#5c6a72',
        },
        '.cm-diagnostic': {
            padding: '3px 8px',
            fontFamily: CODE_FONT,
            fontSize: '12px',
        },
        '.cm-diagnostic-error': { borderLeft: '2px solid rgba(248, 85, 82, 0.9)' },
        '.cm-diagnosticSource': {
            color: '#829181',
            fontSize: '10px',
            letterSpacing: '0.12em',
            textTransform: 'uppercase',
        },
        ...completionStyles({
            shadow: '0 14px 32px rgba(92, 106, 114, 0.14)',
            facetColor: 'var(--color-secondary-content)',
            boldKeywords: '500',
        }),
    }, { dark: false }),

    syntaxHighlighting(HighlightStyle.define([
        { tag: tags.keyword,                                        color: '#E34234' },
        { tag: tags.number,                                         color: '#5c6a72' },
        { tag: [tags.variableName,
                tags.definition(tags.variableName)],                color: '#8da101' },
        { tag: tags.comment,                                        color: '#C89B40', fontStyle: 'italic', fontFamily: PROSE_FONT },
        { tag: tags.string,                                         color: '#dfa000' },
        { tag: [tags.bracket, tags.propertyName],                   color: '#5c6a72' },
        { tag: tags.operator,                                       color: '#f57d26' },
        { tag: tags.tagName,                                        color: '#f57d26' },
        { tag: tags.typeName,                                       color: '#3a94c5' },
        { tag: tags.meta,                                           color: '#35a77c' },
        { tag: tags.invalid,                                        color: '#f85552' },

        { tag: tags.lineComment,                                    color: 'rgba(200,155,64,0.35)', fontSize: '0.8em' },
        { tag: tags.labelName,                                      color: '#C89B40', fontStyle: 'italic', fontFamily: PROSE_FONT, fontSize: '0.85em', letterSpacing: '0.06em' },
        { tag: tags.heading1,                                       color: '#8da101', fontWeight: 'bold', fontFamily: PROSE_FONT, fontSize: H1 },
        { tag: tags.heading2,                                       color: '#8da101', fontWeight: 'bold', fontFamily: PROSE_FONT, fontSize: H2 },
        { tag: tags.heading3,                                       color: '#8da101', fontWeight: 'bold', fontFamily: PROSE_FONT, fontSize: H3 },
        { tag: tags.heading,                                        color: '#8da101', fontWeight: 'bold', fontFamily: PROSE_FONT },
        { tag: tags.strong,                                         color: '#C89B40', fontWeight: 'bold', fontFamily: PROSE_FONT },
        { tag: tags.emphasis,                                       color: '#C89B40', fontStyle: 'italic', fontFamily: PROSE_FONT },
        { tag: tags.quote,                                          color: '#829181', fontStyle: 'italic', fontFamily: PROSE_FONT },
        { tag: tags.monospace,                                      fontFamily: CODE_FONT, opacity: '0.6' },
        { tag: tags.link,                                           color: '#df69ba', textDecoration: 'underline', textShadow: '0 0 5px rgba(223,105,186,0.5)', fontSize: 'inherit' },
    ])),
];

export const themes = {
    abbott:     abbottDark,
    everforest: everforestLight,
};
