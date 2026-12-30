const INDENT_SIZE = 2;

export const createIndentGuidesExtension = (cm6) => {
    const { ViewPlugin, RangeSetBuilder, Decoration } = cm6;

    const guideMark = Decoration.mark({ class: 'cm-indent-guide' });

    const scan = (view) => {
        const builder = new RangeSetBuilder();
        const { from, to } = view.viewport;
        const state = view.state;

        for (let pos = from; pos <= to;) {
            const line = state.doc.lineAt(pos);
            const text = line.text;

            let indent = 0;
            while (indent < text.length && text[indent] === ' ') indent++;

            if (indent > 0 && indent < text.length) {
                const levels = Math.floor(indent / INDENT_SIZE);
                for (let level = 0; level < levels; level++) {
                    const guidePos = line.from + level * INDENT_SIZE;
                    builder.add(guidePos, guidePos + 1, guideMark);
                }
            }

            pos = line.to + 1;
        }

        return builder.finish();
    };

    return ViewPlugin.fromClass(
        class {
            constructor(view) { this.decorations = scan(view); }
            update(update) {
                if (update.docChanged || update.viewportChanged) {
                    this.decorations = scan(update.view);
                }
            }
        },
        { decorations: (v) => v.decorations }
    );
};
