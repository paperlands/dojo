import { getOperator } from "./operators.js"
import { createTower, installScalarFloor, installVectorFloor, installColorFloor, SHADOWABLE_BUILTINS, asKind } from "./tower.js"
import { isNamedInk } from "../color_ink.js"
import { Parser } from "./parse.js"
import { parseMemo } from "./parse_memo.js"
import { bindParameter, isLocal, extend, useOf } from "../bindings.js"
import { isPath } from "../geometry.js"
import { steps, stops } from "../traversal.js"
import { constructPath } from "../sweep.js"

const DEFAULT_TOWER = Object.freeze(installColorFloor(installVectorFloor(installScalarFloor(createTower()))).seal())


function observeDefinition(reads, name, arity, entry) {
    ;(reads.functions ??= new Map()).set(`${name}:${arity}`, entry)
    if (entry) reads.inputs.push(['function', name, ...entry])
}
export class Evaluator {
    constructor() {
        this.constants = {
            'pi': () => Math.PI,
            'e': () => Math.E,
            'random': () => Math.random(),
        };

        this.tower = DEFAULT_TOWER

        this.deferred = new Set(['random']);

        this.userFunctions = null;

        this.shadowable = new Set(SHADOWABLE_BUILTINS);

        this.reads = null
        this.paths = new WeakMap()
        this.traceMax = 100_000
    }

    beginReads() {
        this.reads = { live: false, frames: new Set(), inputs: [], samples: [], locals: new Set(), occurrences: new Map() }
        return this.reads
    }

    noteOccurrence(detail) {
        const reads = this.reads, node = this._node
        if (!reads || !node || !reads.occurrences) return
        reads.occurrences.set(node, detail)
    }

    namespace_check(val) {
        if (val in this.constants) return true

        if (typeof val === 'string' && val.includes('.') && this.resolveExternal) return true
        return false
    }

    interpolate(text, context, read = tree => this.run(tree, context)) {
        let processed = text;
        let previous;
        do {
            previous = processed;
            processed = processed.replace(/\[([^[\]](?:[^[\]]|\[(?:\\.|[^[\]])*\])*)\]/g, (match, expr) => {
                if (expr.trim().match(/^`.*`$/)) return match;
                const parser = this.parser ?? (this.parser = new Parser());
                const value = read(parseMemo(parser, expr.trim()));
                return value !== undefined ? String(value) : match;
            });
        } while (processed !== previous);
        return processed;
    }

    boundFacet(name, context, args) {
        if (typeof name !== 'string' || !context) return { handled: false };
        const dot = name.indexOf('.');
        if (dot <= 0) return { handled: false };
        const subject = name.slice(0, dot);

        const local = this.reads?.locals?.has(subject);

        const present = Object.hasOwn(context, subject);
        const owns = !local && this.owns?.(subject) === true && (!present || this.declaredHere(context, subject));
        const held = owns ? this.ownSubject?.(subject)
            : present ? context[subject] : undefined;
        if (held === undefined && !owns) return { handled: false };

        if (!this.isSubject?.(held)) {
            if (typeof held === 'string') return { handled: false };

            if (!args && isPath(held) && name.slice(dot + 1) === 'path') return { handled: true, value: held };
            if (owns) return { handled: true, value: null };
            return { handled: false };
        }
        return { handled: true, value: this.readSubjectFacet(held, name.slice(dot + 1), args) };
    }

    declaredHere(context, name) {
        return isLocal(context, name)
    }

    run(ast, context) {
        if (!ast) return 0;
        const previousNode = this._node
        this._node = ast
        try {
        if (!ast) return 0;
        if (this.reads?.inputs && ast.meta?.expansion) {
            const { name, entry } = ast.meta.expansion
            observeDefinition(this.reads, name, 0, entry)
        }

        if (ast.type === 'literal') return ast.value;
        if (ast.type === 'string') return this.interpolate(ast.value, context);
        if (ast.type === 'access' || ast.type === 'access_call') {
            const name = this.run(ast.children[0], context) + '.' + ast.value;
            if (ast.type === 'access_call') {
                return this.applyFunction(name, ast.children.slice(1).map(child => this.run(child, context)), context);
            }

            if (context && name in context) return this.readContext(name, context);
            if (!this.resolveExternal) return null;
            return this.resolveContext(name, context);
        }

        if (ast.type === 'vector' || ast.type === 'point') {
            if (this.domain?.tuple) return this.domain.tuple(ast, element => this.run(element, context))
            return asKind(ast.children.map((element) => this.run(element, context)), ast.type)
        }

        if (ast.type === 'operand') {
            if (context && ast.value in context) {
                return this.readContext(ast.value, context);
            }
            else if (ast.value in this.constants) {
                return this.readConstant(ast.value);
            } else {

                const facet = this.boundFacet(ast.value, context);
                if (facet.handled) return facet.value;
                let name = ast.value;
                const dot = typeof name === 'string' ? name.indexOf('.') : -1;
                const subject = dot > 0 ? name.slice(0, dot) : null;
                if (context && subject && Object.hasOwn(context, subject) && typeof context[subject] === 'string') {
                    name = this.readContext(subject, context) + name.slice(dot);
                }
                return this.resolveContext(name, context);
            }
        } else if (ast.type === 'function') {
            if (ast.value === 'path' && !this.userEntry('path', ast.children.length)) {
                return constructPath(this, ast, context)
            }
            const args = ast.children.map(child => this.run(child, context));
            if (ast.value === 'stops' && !this.userEntry('stops', args.length)) return stops(args, this.traceMax)
            if (ast.value === 'steps' && !this.userEntry('steps', 2)) return steps(args[0], args[1], this.traceMax)
            return this.applyFunction(ast.value, args, context);
        } else if (ast.type === 'operator') {
            const left = this.run(ast.children[0], context);
            const right = this.run(ast.children[1], context);
            return this.applyOperator(ast.value, left, right);
        }
        else if (ast.type === 'unary_operator'){
            const operand = this.run(ast.children[0], context);
            return this.applyUnaryOperator(ast.value, operand)
        }
        } finally { this._node = previousNode }
    }

    userEntry(name, arity) {
        const entry = this.userFunctions?.get(`${name}:${arity}`)
        if (entry && (this.shadowable.has(name) || !this.tower.known(name))) return entry
    }

    applyFunction(func, args, context) {
        for (let i = 0; i < args.length; i++) {
            if (args[i] === null || args[i] === undefined) return null
        }

        if (context && typeof func === 'string') {
            const dot = func.indexOf('.');
            if (dot > 0) {
                const facet = this.boundFacet(func, context, args);
                if (facet.handled) return facet.value;

                const bound = context[func.slice(0, dot)];
                if (typeof bound === 'string') func = this.readContext(func.slice(0, dot), context) + func.slice(dot);
            }
        }

        const reads = this.reads
        const entry = this.userEntry(func, args.length)
        if (reads?.inputs && (entry || this.shadowable.has(func))) observeDefinition(reads, func, args.length, entry)
        if (entry) {
            const [body, params] = entry
            const childContext = extend(context, params)
            const locals = reads?.locals
            if (reads) {
                reads.locals = new Set([...(locals ?? []), ...params])
            }
            params.forEach((p, i) => bindParameter(childContext, p, args[i], reads?.locals))
            try { return this.run(body, childContext) }
            finally { if (reads) reads.locals = locals }
        }

        if (this.tower.known(func)) {
            if (this.domain) return this.tower.applyIn(this.domain, func, ...args)
            if (args.length === 1) return this.tower.apply(func, args[0])
            if (args.length === 2) return this.tower.apply(func, args[0], args[1])
            return this.tower.apply(func, ...args)
        }
        if (this.resolveExternal) {
            const result = this.readExternal(func, args);
            if (result !== undefined) return result;
        }
        throw new Error(`Undefined function: ${func}`);
    }

    readExternal(name, args) {
        const value = this.resolveExternal(name, args)
        this.reads?.inputs?.push(['external', name, args ?? null, value])
        if (this.reads) {
            const binding = this.reads.uses?.get(name)
            const facet = this.reads.facets?.get(name)
            const captured = this.reads.captured?.has(name) ? this.reads.captured.get(name) : undefined
            if (binding) this.noteOccurrence({ kind: 'reference', name, value, binding })
            else if (facet) this.noteOccurrence({ kind: 'facet', name, value, facet })
            else if (captured !== undefined) this.noteOccurrence({ kind: 'value', name, value })
            else this.noteOccurrence({ kind: 'external', name, value })
        }
        return value
    }

    readSubjectFacet(being, property, args) {
        const value = this.resolveSubjectFacet(being, property, args)
        const key = `@${being.id}.${property}`
        this.reads?.inputs?.push(['external', key, args ?? null, value])
        if (this.reads) {
            const facet = this.reads.facets?.get(key)
            this.noteOccurrence({ kind: 'facet', name: key, value, facet, being, property })
        }
        return value
    }

    readContext(name, context) {
        const local = this.reads?.locals?.has(name)

        if (!local && this.resolveExternal && this.declaredHere(context, name)) return this.readExternal(name)
        const binding = this.reads && !local ? useOf(context, name) : null
        const value = !local && this.reads?.bind
            ? this.reads.bind('scope', name, () => context[name]) : context[name]
        if (!local) this.reads?.inputs?.push(['scope', name, value])
        if (this.reads) this.noteOccurrence(binding
            ? { kind: 'reference', name, value, binding }
            : { kind: local ? 'local' : 'reference', name, value })
        return value
    }

    readConstant(name) {
        if (!this.reads) return this.constants[name]()
        const deferred = this.deferred.has(name)
        if (deferred && this.reads.waiting) return null
        const provide = () => this.constants[name]()
        const value = deferred
            ? (this.reads?.sample ? this.reads.sample(name) : provide())
            : (this.reads?.bind ? this.reads.bind('constant', name, provide) : provide())
        if (deferred) {
            this.reads?.samples?.push([name, value])
            this.noteOccurrence({ kind: 'sample', name, value })
        } else {
            this.reads?.inputs?.push(['constant', name, value])
            this.noteOccurrence({ kind: 'constant', name, value })
        }
        return value
    }

    resolveContext(variable, context) {
        if (variable in context) {
            return this.readContext(variable, context);
        }
        if (this.resolveExternal) {
            const resolved = this.readExternal(variable);
            if (resolved !== undefined) return resolved;
        }
        if (isNamedInk(variable)) return variable;
        throw new Error(`Undefined variable: ${variable}`);
    }

    applyUnaryOperator(operator, operand) {
        if (operand === null || operand === undefined) return null
        const row = getOperator(operator, 'prefix');
        if (!row) throw new Error('Unsupported operator');
        return this.domain ? this.tower.applyIn(this.domain, row.lexeme, operand) : this.tower.apply(row.lexeme, operand)
    }

    applyOperator(operator, left, right) {
        if (left === null || left === undefined || right === null || right === undefined) return null
        const row = getOperator(operator, 'infix');
        if (!row) throw new Error(`Unknown operator: ${operator}`);
        if (this.domain) return this.tower.applyIn(this.domain, row.lexeme, left, right)
        return this.tower.apply(row.lexeme, left, right)
    }
}
