import { getOperator } from "./operators.js"
import { asKind, kindOf, valueText } from "./value.js"
import { createTower, installScalarFloor, installVectorFloor, installColorFloor, SHADOWABLE_BUILTINS, TOWER_BUILTINS, DomainRefusal } from "./tower.js"
import { Rule, ruleIn } from "./rule.js"
import { applyPrimitive, fixed, readArguments, readOperation, recordCalculation, stabilityOf } from "./calculation.js"
import { isNamedInk } from "../color_ink.js"
import { Parser } from "./parse.js"
import { parseMemo } from "./parse_memo.js"
import { isLocal, isBoundParameter, useOf, valueSource, recordSource, parameterSlot, readParameterFacet } from "../bindings.js"
import { installPathActions, isPath } from "../geometry.js"
import { installReferences, referent, rolesFor } from "../reference.js"
import { steps, stops } from "../traversal.js"
import { constructPath } from "../sweep.js"

export { finiteScalar, represented } from "./number.js"
export { isTermValue } from "./value.js"

const suppliesPath = subject => subject.profile === 'derived' || (!subject.isPlace && !subject.isAmbient)
const floors = [installScalarFloor, installVectorFloor, installColorFloor, installPathActions, installReferences]
const DEFAULT_TOWER = Object.freeze(floors.reduce((tower, install) => install(tower), createTower()).seal())
const unaryBuiltins = new Map(TOWER_BUILTINS
    .filter(({ arity }) => [arity].flat().includes(1))
    .map(({ name }) => [name, Rule.primitive(name)]))


function observeDefinition(reads, name, arity, entry) {
    ;(reads.functions ??= new Map()).set(`${name}:${arity}`, entry)
    if (entry) reads.inputs.push(['function', name, ...entry])
}


function formal(frame, name) {
    const index = frame?.params.lastIndexOf(name) ?? -1
    return index < 0 ? undefined : index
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
        this.pathSite = null
        this.traceMax = 100_000
    }

    beginReads() {
        this.reads = { live: false, frames: new Set(), inputs: [], samples: [], sources: [] }
        return this.reads
    }


    namespace_check(val) {
        if (val in this.constants) return true

        if (typeof val === 'string' && val.includes('.') && this.resolveExternal) return true
        return false
    }

    interpolate(text, context, read = tree => this.run(tree, context)) {
        return this.render(text, expr => {
            const parser = this.parser ??= new Parser()
            return read(parseMemo(parser, expr, null, context))
        })
    }

    render(text, read) {
        let start = 0, depth = 0, cursor = 0, out = ''
        for (let i = 0; i < text.length; i++) {
            const ch = text[i]
            if (depth && (ch === '"' || ch === "'" || ch === '`')) {
                const end = text.indexOf(ch, i + 1)
                if (end < 0) break
                i = end
            } else if (ch === '[') {
                if (depth++ === 0) start = i
            } else if (ch === ']' && depth && --depth === 0) {
                const expr = text.slice(start + 1, i).trim()
                if (!expr || /^`.*`$/.test(expr)) continue
                const value = read(expr)
                if (value === undefined) continue
                out += text.slice(cursor, start) + valueText(value)
                cursor = i + 1
            }
        }
        return out + text.slice(cursor)
    }

    boundFacet(name, context, args) {
        if (typeof name !== 'string' || !context) return { handled: false };
        const dot = name.indexOf('.');
        if (dot <= 0) return { handled: false };
        const subject = name.slice(0, dot);

        const present = Object.hasOwn(context, subject);
        const owns = this.owns?.(subject) === true && (!present || this.declaredHere(context, subject));
        const held = owns ? this.ownSubject?.(subject, this.reads)
            : present ? context[subject] : undefined;
        if (held === undefined && !owns) return { handled: false };

        if (!this.isSubject?.(held)) {
            if (typeof held === 'string') return { handled: false };

            if (!args && Array.isArray(held) && kindOf(held) === 'vector') {
                const property = name.slice(dot + 1)
                if (owns) return { handled: true, value: this.recordExternal(subject, null, held, property) }
                if (this.reads) recordSource(this.reads, { ...valueSource(subject, held, useOf(context, subject)), property })
                return { handled: true, value: readParameterFacet(held, property, this.domain) }
            }
            if (!args && isPath(held) && name.slice(dot + 1) === 'path') return { handled: true, value: held };
            if (owns || isBoundParameter(context, subject)) return { handled: true, value: null };
            return { handled: false };
        }
        return { handled: true, value: this.readSubjectFacet(held, name.slice(dot + 1), args) };
    }

    declaredHere(context, name) {
        return isLocal(context, name)
    }

    run(ast, context, role = null, frame = null) {
        if (!ast) return 0;
        const reads = this.reads
        if (!reads) return this.compute(ast, context, role, frame)
        return recordCalculation(reads, ast, frame, () => this.compute(ast, context, role, frame))
    }

    compute(ast, context, role, frame) {
        let value
        if (!this.pathSite && (frame?.pathSite || ast.type === 'function' || ast.type === 'access_call')) {
            this.pathSite = frame?.pathSite ?? ast
            try { value = this.expression(ast, context, role, frame) }
            finally { this.pathSite = null }
        } else value = this.expression(ast, context, role, frame)
        if (!role || role === 'reference') return value
        const subject = role === 'addend' ? referent(value) ?? value : value
        if (Array.isArray(subject) || !this.isSubject?.(subject)) return value
        if (role === 'image' && suppliesPath(subject))
            return this.readSubjectFacet(subject, 'path')
        const position = this.readSubjectFacet(subject, 'position')
        const kind = subject === value ? 'point' : '-point'
        if (this.reads?.node) this.reads.node.pointKind = kind
        return position == null ? position : asKind(position, kind)
    }

    expression(ast, context, role, frame) {
        const reads = this.reads
        if (reads?.inputs && ast.meta?.expansion) {
            const { name, entry } = ast.meta.expansion
            observeDefinition(reads, name, 0, entry)
        }

        if (ast.type === 'literal') return ast.value;
        if (ast.type === 'string') return this.interpolate(ast.value, context, tree => this.run(tree, context, false, frame))
        if (ast.type === 'access' || ast.type === 'access_call') {
            const name = this.run(ast.children[0], context, false, frame) + '.' + ast.value;
            if (ast.type === 'access_call') {
                const args = ast.children.slice(1).map(child => this.run(child, context, 'reference', frame));
                if (args.some(arg => arg == null)) return null
                if (this.resolveExternal) {
                    const result = this.readExternal(name, args);
                    if (result !== undefined) return result;
                }
                throw new Error(`Undefined function: ${name}`);
            }

            if (this.resolveExternal) {
                const resolved = this.readExternal(name);
                if (resolved !== undefined) return resolved;
                throw new Error(`Undefined variable: ${name}`);
            }
            if (context && name in context) return this.readContext(name, context)
            if (this.reads) recordSource(this.reads, { kind: 'unavailable', key: name });
            return null;
        }

        if (ast.type === 'operand') {
            if (frame) {
                const direct = formal(frame, ast.value)
                if (direct !== undefined) {
                    if (reads) recordSource(reads, { kind: 'local', index: direct })
                    return parameterSlot(frame.args, direct, this.domain)
                }
                const dot = ast.value.indexOf('.')
                const index = dot > 0 ? formal(frame, ast.value.slice(0, dot)) : undefined
                if (index !== undefined) {
                    const held = parameterSlot(frame.args, index, this.domain)
                    const property = ast.value.slice(dot + 1)
                    if (this.isSubject?.(held)) return this.readSubjectFacet(held, property)
                    if (typeof held === 'string') {
                        const key = held + '.' + property
                        const value = this.resolveContext(key, context)
                        if (reads && !fixed(frame.call?.children[index]?.stability)) recordSource(reads, { kind: 'unavailable', key })
                        return value
                    }
                    if (reads) recordSource(reads, { kind: 'local', index, property })
                    return readParameterFacet(held, property, this.domain)
                }
            }
            if (context && ast.value in context) {
                return this.readContext(ast.value, context);
            }
            else if (ast.value in this.constants) {
                return this.readConstant(ast.value);
            } else {

                if (role && typeof ast.value === 'string' && !ast.value.includes('.')) {
                    const being = this.resolveSubject?.(ast.value, reads)
                    if (this.isSubject?.(being)) {
                        if (this.reads) recordSource(this.reads, valueSource(ast.value, being))
                        return this.recordExternal(ast.value, null, being)
                    }
                }
                const entry = this.userEntry(ast.value, 1)
                if ((entry || unaryBuiltins.has(ast.value)) && !this.owns?.(ast.value, reads)) {
                    const rule = entry ? new Rule(ast.value, entry) : unaryBuiltins.get(ast.value)
                    if (reads) {
                        if (entry || this.shadowable.has(ast.value)) observeDefinition(reads, ast.value, 1, entry)
                        if (role && this.resolveSubject) reads.live = true
                        recordSource(reads, { kind: 'constant', value: rule })
                    }
                    return rule
                }
                const facet = this.boundFacet(ast.value, context);
                if (facet.handled) return facet.value;
                let name = ast.value;
                const dot = typeof name === 'string' ? name.indexOf('.') : -1;
                const subject = dot > 0 ? name.slice(0, dot) : null;
                if (context && subject && Object.hasOwn(context, subject) && typeof context[subject] === 'string') {
                    name = this.readContext(subject, context) + name.slice(dot)
                    const use = reads?.node.source?.use
                    if (use && !fixed(stabilityOf(use))) recordSource(reads, { kind: 'unavailable', key: name })
                }
                return this.resolveContext(name, context);
            }
        } else if (ast.type === 'function') {
            const rule = this.callable(ast, context, frame)
            const entry = rule?.entry ?? this.userEntry(ast.value, ast.children.length)
            const traversal = !entry && (ast.value === 'steps' || ast.value === 'stops')
            const path = !entry && ast.value === 'path'
            if (reads && (traversal || path)) reads.node.type = 'construction'
            if (path) return constructPath(this, ast, context, frame)
            const read = this.operandReader(ast, context, frame, !!entry || ast.value.includes('.'))
            const args = readArguments(ast.children, read, entry && this.domain)
            if (traversal) {
                const limit = this.traceMax
                const build = ast.value === 'stops' ? xs => stops(xs, limit) : xs => steps(xs[0], xs[1], limit)
                if (reads?.captured) reads.node.construct = build
                return build(args)
            }
            if (rule) return this.applyRule(rule, args, context, reads?.node)
            return this.applyFunction(ast.value, args, context, entry, frame, reads?.node)
        }
        const tuple = ast.type === 'point' || ast.type === 'vector'
        const read = this.operandReader(ast, context, frame, tuple && role === 'reference')
        return readOperation(ast, read, this, this.domain)
    }

    operandReader(ast, context, frame, binding) {
        const roles = binding ? null : rolesFor(ast.value, ast.children.length)
        return (child, i) => {
            const role = binding ? 'reference' : roles?.[i]
            const value = this.run(child, context, role, frame)
            if (this.reads && role === 'image' && isPath(value)) this.reads.constructedPath = true
            return value
        }
    }

    callable(ast, context, frame) {
        const name = ast.value
        if (ast.children.length !== 1 || name.includes('.')) return
        if (ast.meta?.rule) {
            if (this.reads) recordSource(this.reads, valueSource(name, ast.meta.rule))
            return ast.meta.rule
        }
        const index = formal(frame, name)
        if (index === undefined && !isBoundParameter(context, name) && !ruleIn(context, name) &&
            (this.tower.known(name) || !this.owns?.(name, this.reads))) return
        if (this.reads && index !== undefined) recordSource(this.reads, { kind: 'local', index })
        const value = index === undefined ? this.resolveContext(name, context) : parameterSlot(frame.args, index, this.domain)
        if (!(value instanceof Rule)) throw new DomainRefusal(name, 'a unary function', typeof value)
        return value
    }

    applyRule(rule, args, context, call = null) {
        if (args.some(x => x == null)) {
            if (call && this.reads.captured) call.skipped = true
            if (call) recordSource(this.reads, { kind: 'unavailable' })
            return null
        }
        const [body, params] = rule.entry
        if (call) {
            call.entry = rule.entry
            call.stableOperands = call.source?.use ? stabilityOf(call.source.use) : call.source?.kind === 'constant'
        }
        return this.run(body, context, false, { params, args: rule.bind(args, this.domain), call })
    }

    unary(name) {
        return this.userEntry(name, 1) || unaryBuiltins.has(name)
    }

    userEntry(name, arity) {
        const entry = this.userFunctions?.get(`${name}:${arity}`)
        if (entry && (this.shadowable.has(name) || !this.tower.known(name))) return entry
    }

    applyFunction(func, args, context, entry = this.userEntry(func, args.length), frame = null, call = null) {
        const reads = this.reads
        if (reads?.inputs && (entry || this.shadowable.has(func))) observeDefinition(reads, func, args.length, entry)
        if (args.some(arg => arg == null)) {
            if (call && reads.captured) call.skipped = true
            return null
        }

        if (typeof func === 'string') {
            const dot = func.indexOf('.');
            if (dot > 0) {
                const subject = func.slice(0, dot);
                const index = formal(frame, subject)
                if (index !== undefined) {
                    const held = parameterSlot(frame.args, index, this.domain)
                    if (this.isSubject?.(held)) return this.readSubjectFacet(held, func.slice(dot + 1), args);
                    if (typeof held === 'string') func = held + func.slice(dot);
                    else {
                        if (this.reads) recordSource(this.reads, { kind: 'unavailable', key: func })
                        return null;
                    }
                } else if (context) {
                    const facet = this.boundFacet(func, context, args);
                    if (facet.handled) return facet.value;

                    const bound = context[subject];
                    if (typeof bound === 'string') func = this.readContext(subject, context) + func.slice(dot);
                }
            }
        }

        if (entry) {
            const [body, params] = entry
            return this.run(body, context, false, { params, args, call })
        }

        if (this.tower.known(func)) {
            if (call) call.type = 'primitive'
            return applyPrimitive(this.tower, func, args, this.domain)
        }
        if (this.resolveExternal) {
            const result = this.readExternal(func, args);
            if (result !== undefined) return result;
        }
        throw new Error(`Undefined function: ${func}`);
    }

    recordExternal(key, args, value, property = null) {
        const answer = property === null ? value : readParameterFacet(value, property, this.domain)
        const reads = this.reads
        if (reads) {
            if (reads.node?.source?.key !== key) recordSource(reads, { kind: 'unavailable', key })
            if (property === null) reads.inputs.push(['external', key, args ?? null, value])
            else {
                reads.live = true
                reads.node.source.property = property
                reads.inputs.push(['component', key, property, answer])
            }
            reads.captured?.set(reads.node.source, value)
        }
        return answer
    }

    readExternal(name, args) {
        const value = this.resolveExternal(name, args)
        if (value === undefined && !args && isNamedInk(name)) return this.readInk(name)
        return this.recordExternal(name, args, value)
    }

    readSubjectFacet(being, property, args) {
        return this.recordExternal(`@${being.id}.${property}`, args, this.resolveSubjectFacet(being, property, args))
    }

    readContext(name, context) {
        if (this.resolveExternal && this.declaredHere(context, name)) return this.readExternal(name)
        const binding = this.reads ? useOf(context, name) : null
        const value = this.reads?.bind
            ? this.reads.bind('scope', name, () => context[name]) : context[name]
        this.reads?.inputs?.push(['scope', name, value])
        if (this.reads) recordSource(this.reads, valueSource(name, value, binding))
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
            if (this.reads) recordSource(this.reads, { kind: 'sample', key: name })
        } else {
            this.reads?.inputs?.push(['constant', name, value])
            if (this.reads) recordSource(this.reads, valueSource(name, value))
        }
        return value
    }

    readInk(name) {
        if (this.reads) recordSource(this.reads, valueSource(name, name))
        return name
    }
    resolveContext(variable, context) {
        if (context && variable in context) {
            return this.readContext(variable, context);
        }
        if (this.resolveExternal) {
            const resolved = this.readExternal(variable);
            if (resolved !== undefined) return resolved;
        }
        if (isNamedInk(variable)) return this.readInk(variable)
        throw new ReferenceError(`Undefined variable: ${variable}`)
    }

    applyUnaryOperator(operator, operand, domain = this.domain) {
        if (operand === null || operand === undefined) return null
        const row = getOperator(operator, 'prefix');
        if (!row) throw new Error('Unsupported operator');
        return domain ? this.tower.applyIn(domain, row.lexeme, operand) : this.tower.apply(row.lexeme, operand)
    }

    applyOperator(operator, left, right, domain = this.domain) {
        if (left === null || left === undefined || right === null || right === undefined) return null
        const row = getOperator(operator, 'infix');
        if (!row) throw new Error(`Unknown operator: ${operator}`);
        if (domain) return this.tower.applyIn(domain, row.lexeme, left, right)
        return this.tower.apply(row.lexeme, left, right)
    }
}
