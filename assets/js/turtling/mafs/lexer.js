import { isOperatorLexeme, OPERATOR_PATTERN } from "./operators.js"
import { TYPE_OF_GLYPH, isOpenType, isCloseType } from "./delimiters.js"
import { NUMBER_PATTERN } from "./number.js"
export { OPERATOR_LEXEMES as OPERATORS } from "./operators.js"

const TOKEN_PATTERN = [
    NUMBER_PATTERN,

    '\'[^\']*\'|"[^"]*"',
    '[a-zA-Z][a-zA-Z0-9_]*(?:\\.[a-zA-Z][a-zA-Z0-9_]*)*',
    OPERATOR_PATTERN,
    '[\\[\\],\\(\\)\\.]',
    '\\s+'
].join('|')

class Token {
    constructor(type, value, position = 0) {
        this.type = type;
        this.value = value;
        this.position = position;
    }
}

export class Lexer {
    constructor() {
        this.pattern = new RegExp(TOKEN_PATTERN, 'g');
    }

    tokenize(expression) {
        const tokens = [];
        const pattern = this.pattern;
        pattern.lastIndex = 0;
        let cursor = 0;
        let match;
        while ((match = pattern.exec(expression)) !== null) {

            if (match.index !== cursor) {
                throw new Error(`Unknown token: ${expression[cursor]} at position ${cursor}`);
            }
            cursor = match.index + match[0].length;
            const value = match[0];

            if (/^\s+$/.test(value)) {
                continue;
            }

            let type;
            if (/^\d/.test(value)) {
                type = 'NUMBER';
            } else if (value === '..' && tokens.at(-1)?.type === 'STRING') {
                throw new Error(`Unknown token: ${value} at position ${match.index}`)
            } else if (isOperatorLexeme(value)) {
                type = 'OPERATOR';
            } else if (/^[a-zA-Z]/.test(value)) {
                type = 'IDENTIFIER';
            } else if (TYPE_OF_GLYPH[value]) {
                type = TYPE_OF_GLYPH[value];
            } else if (value === '.') {
                if (tokens.at(-1)?.type !== 'STRING') {
                    throw new Error(`Unknown token: ${value} at position ${match.index}`);
                }
                type = 'DOT';
            } else if (value === ',') {
                type = 'COMMA';
            } else if (/^['"]/.test(value)) {
                type = 'STRING';
            } else {
                throw new Error(`Unknown token: ${value} at position ${match.index}`);
            }

            tokens.push(new Token(type, type === 'STRING' ? value.slice(1, -1) : value, match.index));
        }

        if (cursor < expression.length) {
            throw new Error(`Unknown token: ${expression[cursor]} at position ${cursor}`);
        }

        return this.insertImplicitMultiplication(tokens);
    }

    insertImplicitMultiplication(tokens) {
        const result = [];

        for (let i = 0; i < tokens.length; i++) {
            result.push(tokens[i]);

            if (i < tokens.length - 1) {
                const current = tokens[i];
                const next = tokens[i + 1];

                const shouldInsertMult = (

                    (current.type === 'NUMBER' && next.type === 'IDENTIFIER') ||

                    (current.type === 'NUMBER' && isOpenType(next.type)) ||

                    (isCloseType(current.type) && next.type === 'IDENTIFIER') ||

                    (isCloseType(current.type) && isOpenType(next.type)) ||

                    (current.type === 'IDENTIFIER' && next.type === 'IDENTIFIER') ||

                    (current.type === 'IDENTIFIER' && next.type === 'NUMBER') ||

                    (current.type === 'IDENTIFIER' && isOpenType(next.type) && !this.couldBeFunction(current, next, i, tokens))
                );

                if (shouldInsertMult) {
                    result.push(new Token('OPERATOR', '*', current.position));
                }
            }
        }

        return result;
    }

    couldBeFunction(identifierToken, parenToken, index, tokens) {

        return true;
    }
}
