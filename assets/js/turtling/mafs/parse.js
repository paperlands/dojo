import { ASTNode } from "../ast.js"
import { Lexer } from "./lexer.js"
import { getOperator } from "./operators.js"
import { isOpenType, isCloseType, closerTypeFor, openerTypeFor, glyphOf } from "./delimiters.js"
import { finiteScalar, isNumericLiteral, readNumber } from "./number.js"
import { TOWER_BUILTINS, SHADOWABLE_BUILTINS } from "./tower.js"
import { mapTuple } from "./value.js"
import { ruleIn } from "./rule.js"

import { CALLABLE_ARITY } from "../geometry.js"

const EXPRESSION_START = new Set(['NUMBER', 'IDENTIFIER', 'STRING', 'LPAREN', 'LBRACKET'])

const startsExpression = (token) => token.type === 'OPERATOR'
    ? Boolean(getOperator(token.value, 'prefix'))
    : EXPRESSION_START.has(token.type)

const nothingToClose = (token) =>
    new Error(`Nothing to close: '${token.value}' has no opening '${glyphOf(openerTypeFor(token.type))}'`)

export function heldValue(value) {
    if (Array.isArray(value)) return mapTuple(value, heldValue)
    if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
        return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, heldValue(v)]))
    }
    return value
}

const operandNames = (ast, names = new Set()) => {
    if (ast.type === 'operand' && typeof ast.value === 'string') names.add(ast.value)
    for (const child of ast.children ?? []) operandNames(child, names)
    return names
}

function bindOperands(ast, values, ctx, params) {
    if (ast.type === 'function' && ast.children.length === 1 && !params.includes(ast.value)) {
        const rule = ruleIn(ctx, ast.value)
        if (rule) ast.meta.rule = rule
    }
    if (ast.type === 'operand' && values.has(ast.value)) {
        ast.type = 'literal'
        ast.value = heldValue(values.get(ast.value))
        return
    }
    if ((ast.type === 'operand' || ast.type === 'function') && typeof ast.value === 'string') {
        const dot = ast.value.indexOf('.')
        const subject = ast.value.slice(0, dot)
        const formal = params.includes(subject) || (ast.type === 'operand' && params.includes(ast.value))
        if (dot > 0 && !formal && Object.hasOwn(ctx, subject)) {
            throw new Error(`cannot capture qualified binding '${subject}' in a numeric function; use explicit inputs`)
        }
    }
    for (const child of ast.children) bindOperands(child, values, ctx, params)
}

export class Parser {
    constructor() {

        this.builtins = new Map(
            TOWER_BUILTINS.map((builtin) => [builtin.name, builtin.arity])
        );

        this.shadowable = new Set(SHADOWABLE_BUILTINS);

        this.userspace = new Map();

        this.epoch = 0;
        this.lexer = new Lexer();
    }

    parse(expression, options = {}) {
        try {
            const tokens = this.lexer.tokenize(expression);
            this.tokens = tokens;
            this.position = 0;

            const ast = this.parseExpression(0, options);

            if (this.position < this.tokens.length) {
                const token = this.currentToken();
                if (isCloseType(token.type)) throw nothingToClose(token);
                throw new Error(`Unexpected token: ${token.value}`);
            }

            return ast;
        } catch (error) {
            throw new Error(error.message);
        }
    }

    parseExpression(minPrec, options = {}, includeEqual = true) {
        const start = this.position;
        let left = this.parsePrimary(options);
        this.locate?.(left, start);

        while (this.hasMoreTokens()) {
            const token = this.currentToken();

            const row = token.type === 'OPERATOR' && getOperator(token.value, 'infix');
            if (!row) break;

            const prec = row.prec;
            if (prec < minPrec || (prec === minPrec && !includeEqual)) break;

            const op = token.value;
            if (row.assoc === 'none' && left.type === 'operator' && left.value === op) {
                throw new Error('a span needs just two bounds')
            }
            this.advance();

            const right = this.parseExpression(prec, options, row.assoc === 'right');

            left = new ASTNode('operator', op, [left, right]);
            this.locate?.(left, start);
        }

        return left;
    }

    parsePrimary(options = {}) {
        const token = this.currentToken();

        if (!token) {
            throw new Error('Unexpected end of expression');
        }

        const row = token.type === 'OPERATOR' && getOperator(token.value, 'prefix');
        if (row) {
            const op = token.value;
            this.advance();
            const operand = this.parseExpression(row.prec, options);
            return new ASTNode('unary_operator', op, [operand]);
        }

        if (token.type === 'NUMBER') {
            this.advance();

            return new ASTNode('literal', readNumber(token.value));
        }

        if (token.type === 'IDENTIFIER') {
            return this.parseIdentifier(options);
        }

        if (isOpenType(token.type)) {
            return this.parseGroup(options);
        }

        if (token.type === 'STRING') {
            this.advance();
            const name = new ASTNode('string', token.value);
            if (this.currentToken()?.type !== 'DOT') return name;
            this.advance();
            const path = this.currentToken();
            if (path?.type !== 'IDENTIFIER') throw new Error('Expected a property after quoted name');
            this.advance();
            if (isOpenType(this.currentToken()?.type)) {
                const call = this.parseFunctionCall('.' + path.value, options);
                return new ASTNode('access_call', path.value, [name, ...call.children]);
            }
            return new ASTNode('access', path.value, [name]);
        }
        throw isCloseType(token.type) ? nothingToClose(token) : new Error(`Unexpected token: ${token.value}`);
    }

    parseIdentifier(options) {
        const name = this.currentToken().value;
        this.advance();

        if (this.hasMoreTokens() && isOpenType(this.currentToken().type)) {
            return this.parseFunctionCall(name, options);
        }

        const entry = !options.skipValidation && !options.params?.includes(name) && this.userspace.get(this.makeKey(name, 0))
        if (entry) {
            const body = this.cloneAST(entry[0])
            if (!options.capture) body.meta.expansion = { name, entry }
            return body
        }

        return new ASTNode('operand', name);
    }

    parseFunctionCall(name, options = {}) {
        const openType = this.currentToken().type;
        const closeType = closerTypeFor(openType);
        this.advance();
        const args = this.parseArgumentList(closeType, options);

        const found = this.currentToken();
        if (!found || found.type !== closeType) {
            if (found && found.type !== closeType && !isCloseType(found.type) && startsExpression(found)) {
                throw new Error(`A comma separates arguments: ${name}(1, 2)`);
            }
            throw this.closingError(openType);
        }
        this.advance();

        if (!options.skipValidation && !name.includes('.') && !this.functionExists(name, args.length)) {
            if (args.length !== 1 || !(options.params?.includes(name) || this.callableValue(name, options.scope)))
                throw new Error(`Unknown function: ${name} with ${args.length} arguments`)
            options.required?.push(name)
        }
        return new ASTNode('function', name, args);
    }

    parseArgumentList(closeType, options) {
        const args = [];

        if (this.currentToken()?.type === closeType) {
            return args;
        }

        do {
            args.push(this.parseExpression(0, options));

            if (this.currentToken()?.type === 'COMMA') {
                this.advance();
            } else {
                break;
            }
        } while (this.hasMoreTokens());

        return args;
    }

    parseGroup(options = {}) {
        const openType = this.currentToken().type;
        const closeType = closerTypeFor(openType);
        const isBracket = openType === 'LBRACKET';
        this.advance();

        if (this.currentToken()?.type === closeType) {
            throw new Error(isBracket
                ? 'An empty vector literal has no components'
                : 'An empty grouping has nothing to group');
        }

        const elements = [this.parseExpression(0, options)];
        let listed = isBracket;
        while (this.currentToken()?.type === 'COMMA') {
            this.advance();
            listed = true;

            if (this.currentToken()?.type === closeType) break;
            elements.push(this.parseExpression(0, options));
        }
        const found = this.currentToken();
        if (found?.type === closeType) {
            this.advance();
        } else if (!found || isCloseType(found.type)) {
            throw this.closingError(openType);
        } else if (startsExpression(found)) {
            throw new Error(isBracket
                ? 'A comma separates components: [1, 2]'
                : 'A comma separates coordinates: (1, 2)');
        } else {
            throw new Error(`Unexpected token: ${found.value}`);
        }

        if (!listed) return elements[0];
        return new ASTNode(isBracket ? 'vector' : 'point', null, elements);
    }

    closingError(openType) {
        const found = this.currentToken();
        const expected = closerTypeFor(openType);
        if (found && isCloseType(found.type)) {
            return new Error(`Mismatched delimiters: '${glyphOf(openType)}' must close with '${glyphOf(expected)}', not '${found.value}'`);
        }
        return new Error(`Missing closing '${glyphOf(expected)}'`);
    }

    defineFunction(signature, expression, ctx = {}) {
        const signatureAST = this.parseSignature(signature);
        const { name, params } = this.extractSignature(signatureAST);

        if (this.builtins.has(name) && !this.shadowable.has(name)) {
            throw new Error(`Cannot override built-in function ${name}`);
        }

        const body = finiteScalar(expression) ? new ASTNode('literal', expression)
            : this.parse(expression, { capture: true, params, scope: ctx })
        const referenced = operandNames(body)
        const values = new Map()
        for (const key of Object.keys(ctx)) {
            if (referenced.has(key) && !params.includes(key) && !params.includes(key.split('.')[0])) {
                values.set(key, heldValue(ctx[key]))
            }
        }
        bindOperands(body, values, ctx, params)
        this.userspace.set(this.makeKey(name, params.length), [body, params])

        this.epoch++;
    }

    parseSignature(signature) {
        try {
            return this.parse(signature, { skipValidation: true });
        } catch (error) {
            throw new Error(`Invalid function signature: ${signature}`);
        }
    }

    extractSignature(ast) {
        if (ast.type === 'operand') {

            return { name: ast.value, params: [] };
        }

        if (ast.type === 'function') {

            const name = ast.value;
            const params = ast.children.map(child => {
                if (child.type !== 'operand') {
                    throw new Error('Function parameters must be identifiers');
                }
                return child.value;
            });
            return { name, params };
        }

        throw new Error('Invalid function signature format');
    }

    cloneAST(ast) {
        const value = ast.type === 'literal' ? heldValue(ast.value) : ast.value
        return new ASTNode(ast.type, value, ast.children.map(child => this.cloneAST(child)), { ...ast.meta })
    }

    makeKey(name, arity) {
        return `${name}:${arity}`;
    }

    callableValue(name, scope) {
        return ruleIn(scope, name) || (!this.builtins.has(name) && this.hasValue?.(name))
    }
    functionExists(name, arity) {
        if (this.builtins.has(name)) {
            const arities = this.builtins.get(name)
            if (Array.isArray(arities) ? arities.includes(arity) : arities === arity) return true
        }

        const external = Object.hasOwn(CALLABLE_ARITY, name) ? CALLABLE_ARITY[name] : undefined
        if (external !== undefined && (external === '*' || external === arity)) return true
        return this.userspace.has(this.makeKey(name, arity))
    }

    getUserFunction(name, arity) {
        const key = this.makeKey(name, arity);
        if (!this.userspace.has(key)) {
            throw new Error(`Unknown user function: ${name} with ${arity} arguments`);
        }
        return this.userspace.get(key);
    }

    currentToken() {
        return this.hasMoreTokens() ? this.tokens[this.position] : null;
    }

    advance() {
        this.position++;
    }

    hasMoreTokens() {
        return this.position < this.tokens.length;
    }

    isConstant(name) {
        return this.userspace.has(this.makeKey(name, 0));
    }

    isUserDefined(name, arity) {
        return this.userspace.has(this.makeKey(name, arity));
    }

    isNumeric(str) {
        if (typeof str !== "string") return false;
        return isNumericLiteral(str);
    }

    reset() {
        this.userspace = new Map();
        this.epoch++;
    }
}
export class ReadingParser extends Parser {
    positions = new WeakMap()

    constructor(definitions = new WeakMap()) {
        super()
        this.definitions = definitions
    }

    recordDefinition(name, line) {
        const write = Object.freeze({ name, line, slot: 1 })
        this.definitions.set(this.getUserFunction(name, 0), write)
        return Object.freeze([write])
    }

    locate(node, start) {
        const first = this.tokens[start], last = this.tokens[this.position - 1]
        const prior = this.positions.get(node)
        const span = { from: first.position, to: last.position + last.value.length }
        if (prior?.tokens === this.tokens) prior.spans.push(span)
        else {
            const write = this.definitions.get(node.meta.expansion?.entry)
            this.positions.set(node, { tokens: this.tokens, spans: [span], write })
        }
    }
}
