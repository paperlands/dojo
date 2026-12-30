import { ASTNode } from "../ast.js"
import { Lexer } from "./lexer.js"
import { getOperator } from "./operators.js"
import { isOpenType, isCloseType, closerTypeFor, openerTypeFor, glyphOf } from "./delimiters.js"
import { finiteScalar, isNumericLiteral, readNumber } from "./number.js"
import { TOWER_BUILTINS, SHADOWABLE_BUILTINS } from "./tower.js"
import { mapTuple, snapshotValue } from "./value.js"
import { readParameterFacet } from "../bindings.js"
import { isBeing } from "../reference.js"
import { ruleIn } from "./rule.js"

import { CALLABLE_ARITY } from "../geometry.js"

const EXPRESSION_START = new Set(['NUMBER', 'IDENTIFIER', 'STRING', 'LPAREN', 'LBRACKET'])

const startsExpression = (token) => token.type === 'OPERATOR'
    ? Boolean(getOperator(token.value, 'prefix'))
    : EXPRESSION_START.has(token.type)

const nothingToClose = (token) =>
    new Error(`Nothing to close: '${token.value}' has no opening '${glyphOf(openerTypeFor(token.type))}'`)

export function heldValue(value, path) {
    if (!value || typeof value !== 'object') return value
    if (isBeing(value)) throw new Error('cannot capture a being in a numeric function; use explicit inputs')
    const tuple = Array.isArray(value)
    if (!tuple && Object.getPrototypeOf(value) !== Object.prototype) return value
    path ??= new Set()
    if (path.has(value)) throw new Error('cannot capture a cyclic value in a numeric function')
    path.add(value)
    const held = tuple ? mapTuple(value, part => heldValue(part, path))
        : Object.fromEntries(Object.entries(value).map(([key, part]) => [key, heldValue(part, path)]))
    path.delete(value)
    return held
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
            const held = Object.getOwnPropertyDescriptor(ctx, subject)?.value
            if (ast.type === 'operand' && Array.isArray(held)) {
                ast.type = 'literal'
                ast.value = heldValue(readParameterFacet(held, ast.value.slice(dot + 1)))
                return
            }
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

    tokensFor(expression) {
        return this.lexer.tokenize(expression)
    }
    parse(expression, options = {}) {
        try {
            this.tokens = this.tokensFor(expression)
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
            else this.captureScalar?.(body, entry)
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

    signatureOf(signature) {
        if (this.lastSignature && this.lastSignature.text === signature) return this.lastSignature
        const head = this.parseSignature(signature)
        const { name, params } = this.extractSignature(head)
        return this.lastSignature = Object.freeze({ text: signature, name, params: Object.freeze(params), bare: head.type === 'operand' })
    }

    defineFunction(signature, expression, ctx) {
        const { name, params } = this.signatureOf(signature)

        if (this.builtins.has(name) && !this.shadowable.has(name)) {
            throw new Error(`Cannot override built-in function ${name}`);
        }

        const body = typeof expression === 'string'
            ? this.captureBody(expression, params, ctx ?? {})
            : new ASTNode('literal', snapshotValue(expression))
        this.userspace.set(this.makeKey(name, params.length), [body, params])

        this.epoch++;
        this.onDefinitionsChanged?.()
    }

    captureBody(expression, params, ctx) {
        const body = this.parse(expression, { capture: true, params, scope: ctx })
        const referenced = operandNames(body)
        const values = new Map()
        for (const key of Object.keys(ctx)) {
            if (referenced.has(key) && !params.includes(key) && !params.includes(key.split('.')[0])) {
                values.set(key, heldValue(ctx[key]))
            }
        }
        bindOperands(body, values, ctx, params)
        return body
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
        this.lastSignature = null
        this.epoch++;
        this.onDefinitionsChanged?.()
    }
}
export class ReadingParser extends Parser {
    signatures = new WeakMap()

    constructor(definitions = new WeakMap(), positions = new WeakMap()) {
        super()
        this.definitions = definitions
        this.positions = positions
        this.lexemes = new Map()
    }

    tokensFor(expression) {
        const cached = this.lexemes.get(expression)
        // Token array identity ties the reading to this parse, not just this spelling.
        if (cached) return cached.slice()
        const tokens = super.tokensFor(expression)
        if (this.lexemes.size >= 64) this.lexemes.clear()
        for (const token of tokens) Object.freeze(token)
        this.lexemes.set(expression, Object.freeze(tokens))
        return tokens
    }

    rebindScalar(node, depth = 0) {
        if (depth > 64) return null
        const expansion = node.meta.expansion
        let next
        if (expansion) {
            const { name } = expansion
            const entry = this.userspace.get(this.makeKey(name, 0))
            if (node.type !== 'literal' || !finiteScalar(node.value) ||
                entry?.[0].type !== 'literal' || !finiteScalar(entry[0].value)) return null
            if (entry === expansion.entry) return node
            next = new ASTNode('literal', entry[0].value, [], { expansion: { name, entry } })
        } else if (node.type === 'operand') {
            return this.userspace.has(this.makeKey(node.value, 0)) ? null : node
        } else if (node.type === 'literal') {
            return node
        } else {
            if (node.type !== 'operator' && node.type !== 'unary_operator') return null
            let changed
            for (let i = 0; i < node.children.length; i++) {
                const child = this.rebindScalar(node.children[i], depth + 1)
                if (!child) return null
                if (child !== node.children[i]) (changed ??= node.children.slice())[i] = child
            }
            if (!changed) return node
            next = new ASTNode(node.type, node.value, changed)
        }
        this.positions.set(next, this.positions.get(node))
        return next
    }

    writeOf(node) {
        const expansion = node.meta.expansion
        return expansion && this.definitions.get(expansion.entry)
    }

    extractSignature(ast) {
        const signature = super.extractSignature(ast)
        if (signature.params.length)
            this.signatures.set(signature.params, ast.children.map(child => this.positions.get(child)?.spans[0]))
        return signature
    }

    captureScalar(body, entry) {
        const write = this.definitions.get(entry)
        if (write) this.positions.set(body, { write })
    }

    recordRule(signature, node, admission, bindings) {
        if (!admission || !signature) return
        const { name, params } = this.signatureOf(signature)
        const spans = this.signatures.get(params)
        const head = admission.argumentSite(node, 0)?.range
        const body = admission.argumentSite(node, 1)?.range
        if (!head || !body || !spans || spans.some(span => !span)) return
        const inputs = spans.map(({ from, to }, i) => Object.freeze({
            from: head.from + from, to: head.from + to, name: params[i],
        }))
        const rule = Object.freeze({ name, head, body, inputs: Object.freeze(inputs) })
        const root = this.getUserFunction(name, params.length)[0]
        this.definitions.set(root, rule)
        if (bindings) {
            const capture = part => {
                const position = this.positions.get(part)
                if (part.type === 'literal' && position?.operand && bindings.has(position.operand))
                    position.write = bindings.get(position.operand)
                for (const child of part.children) capture(child)
            }
            capture(root)
        }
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
            const position = { tokens: this.tokens, spans: [span] }
            if (prior?.write) position.write = prior.write
            if (node.type === 'operand') position.operand = node.value
            this.positions.set(node, position)
        }
    }
}
