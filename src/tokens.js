/* global process */

import { has, isNil } from 'min-dash';

import {
  insertSemi,
  Identifier,
  functionDefinitionStart,
  FunctionDefinition,
  contextStart,
  Context,
  forExpressionStart,
  forExpressionBodyStart,
  ForExpression,
  quantifiedExpressionStart,
  QuantifiedExpression,
  ContextEntry,
  Name,
  ForInExpression,
  identifier,
  VariableName,
  expression0,
  QuantifiedInExpression,
  PositiveUnaryTest,
  nameIdentifier,
  propertyIdentifier,
  PropertyIdentifier,
  PropertyName,
  StringLiteral,
  BooleanLiteral,
  NumericLiteral,
  List,
  listStart,
  pathExpressionStart,
  PathExpression,
  ParameterName,
  IfExpression,
  ifExpressionStart,
  filterExpressionStart,
  FilterExpression,
  ArithmeticExpression,
  arithmeticPlusStart,
  arithmeticTimesStart,
  arithmeticExpStart,
  arithmeticUnaryStart,
  nil,
  AdditionalIdentifier,
  FunctionInvocation,
  functionInvocationStart,
  PathName
} from './parser.terms.js';

import {
  ContextTracker,
  ExternalTokenizer
} from '@lezer/lr';

// @ts-expect-error env access
const LOG_PARSE = typeof process != 'undefined' && process.env && /\bfparse(:dbg)?\b/.test(process.env.LOG);

// @ts-expect-error env access
const LOG_PARSE_DEBUG = typeof process != 'undefined' && process.env && /\bfparse:dbg\b/.test(process.env.LOG);

// @ts-expect-error env access
const LOG_VARS = typeof process != 'undefined' && process.env && /\bcontext\b/.test(process.env.LOG);

const spaceChars = [
  9, 11, 12, 32, 133, 160,
  5760, 8192, 8193, 8194, 8195, 8196, 8197, 8198,
  8199, 8200, 8201, 8202, 8232, 8233, 8239, 8287, 12288
];

const newlineChars = chars('\n\r');

const asterix = '*'.charCodeAt(0);

const additionalNameChars = chars("'./-+*^");

/**
 * @typedef { VariableContext | any } ContextValue
 */

/**
 * @param { string } str
 * @return { number[] }
 */
function chars(str) {
  return Array.from(str).map(s => s.charCodeAt(0));
}

/**
 * @param { number } ch
 * @return { boolean }
 */
function isStartChar(ch) {
  return (
    ch === 63 // ?
  ) || (
    ch >= 65 && ch <= 90 // A-Z
  ) || (
    ch === 95 // _
  ) || (
    ch >= 97 && ch <= 122 // a-z
  ) || (
    ch >= 0xC0 && ch <= 0xD6
  ) || (
    ch >= 0xD8 && ch <= 0xF6
  ) || (
    ch >= 0xF8 && ch <= 0x2FF
  ) || (
    ch >= 0x370 && ch <= 0x37D
  ) || (
    ch >= 0x37F && ch <= 0x1FFF
  ) || (
    ch >= 0x200C && ch <= 0x200D
  ) || (
    ch >= 0x2070 && ch <= 0x218F
  ) || (
    ch >= 0x2C00 && ch <= 0x2FEF
  ) || (
    ch >= 0x3001 && ch <= 0xD7FF
  ) || (
    ch >= 0xF900 && ch <= 0xFDCF
  ) || (
    ch >= 0xFDF0 && ch <= 0xFFFD
  ) || (
    ch >= 0xD800 && ch <= 0xDBFF // upper surrogate
  ) || (
    ch >= 0xDC00 && ch <= 0xDFFF // lower surrogate
  );
}

/**
 * @param { number } ch
 * @return { boolean }
 */
function isAdditional(ch) {
  return additionalNameChars.includes(ch);
}

/**
 * @param { number } ch
 * @return { boolean }
 */
function isPartChar(ch) {
  return (
    ch >= 48 && ch <= 57 // 0-9
  ) || (
    ch === 0xB7
  ) || (
    ch >= 0x0300 && ch <= 0x036F
  ) || (
    ch >= 0x203F && ch <= 0x2040
  );
}

/**
 * @param { number } ch
 * @return { boolean }
 */
function isSpace(ch) {
  return spaceChars.includes(ch);
}

function indent(str, spaces) {
  return spaces.concat(
    str.split(/\n/g).join('\n' + spaces)
  );
}

/**
 * @param { import('@lezer/lr').InputStream } input
 * @param  { number } [offset]
 *
 * @return { { token: string, offset: number } | null }
 */
function parseAdditionalSymbol(input, offset = 0) {

  const next = input.peek(offset);

  if (next === asterix && input.peek(offset + 1) === asterix) {

    return {
      offset: 2,
      token: '**'
    };
  }

  if (isAdditional(next)) {
    return {
      offset: 1,
      token: String.fromCharCode(next)
    };
  }

  return null;
}

/**
 * @param { import('@lezer/lr').InputStream } input
 * @param { number } [offset]
 * @param { boolean } [namePart]
 *
 * @return { { token: string, offset: number } | null }
 */
function parseIdentifier(input, offset = 0, namePart = false) {
  for (let inside = false, chars = [], i = 0;; i++) {
    const next = input.peek(offset + i);

    if (isStartChar(next) || ((inside || namePart) && isPartChar(next))) {
      if (!inside) {
        inside = true;
      }

      chars.push(next);
    } else {

      if (chars.length) {
        return {
          token: String.fromCharCode(...chars),
          offset: i
        };
      }

      return null;
    }
  }
}

/**
 * @param { import('@lezer/lr').InputStream } input
 * @param  { number } offset
 *
 * @return { { token: string, offset: number } | null }
 */
function parseSpaces(input, offset) {

  for (let inside = false, i = 0;; i++) {
    let next = input.peek(offset + i);

    if (isSpace(next)) {
      if (!inside) {
        inside = true;
      }
    } else {
      if (inside) {
        return {
          token: ' ',
          offset: i
        };
      }

      return null;
    }
  }
}

/**
 * Parse a name from the input and return the first match, if any.
 *
 * @param { import('@lezer/lr').InputStream } input
 * @param { Variables } variables
 *
 * @return { { token: string, offset: number, term: number } | null }
 */
function parseName(input, variables) {
  const cache = variables.contextCache();

  const start = variables.tokens;

  const startName = start.join(' ');

  for (let i = 0, tokens = [], name = startName, nextMatch = null;;) {

    const namePart = (start.length + tokens.length) > 0;
    const maybeSpace = tokens.length > 0;

    const match = (
      parseIdentifier(input, i, namePart) ||
      namePart && parseAdditionalSymbol(input, i) ||
      maybeSpace && parseSpaces(input, i)
    );

    // match is required
    if (!match) {
      return nextMatch;
    }

    const {
      token,
      offset
    } = match;

    i += offset;

    if (token === ' ') {
      continue;
    }

    tokens.push(token);

    // equivalent to [ ...start, ...tokens ].join(' ')
    name = (start.length + tokens.length) > 1 ? name + ' ' + token : token;

    if (cache.hasKey(name)) {
      const token = tokens[0];

      nextMatch = {
        token,
        offset: token.length,
        term: nameIdentifier
      };
    }

    if (cache.hasPrefix(name)) {
      continue;
    }

    if (dateTimeIdentifiers.some(el => el === name)) {
      const token = tokens[0];

      // parse date time identifiers as normal
      // identifiers to allow specialization to kick in
      //
      // cf. https://github.com/nikku/lezer-feel/issues/8
      nextMatch = {
        token,
        offset: token.length,
        term: identifier
      };
    }

    if (dateTimeIdentifiers.some(el => el.startsWith(name))) {
      continue;
    }

    return nextMatch;
  }

}

const identifiersMap = {
  [ identifier ]: 'identifier',
  [ nameIdentifier ]: 'nameIdentifier'
};

export const identifiers = new ExternalTokenizer((input, stack) => {

  LOG_PARSE_DEBUG && console.log('%s: T <identifier | nameIdentifier>', input.pos);

  const nameMatch = parseName(input, stack.context);

  const start = stack.context.tokens;

  const match = nameMatch || parseIdentifier(input, 0, start.length > 0);

  if (match) {
    input.advance(match.offset);
    input.acceptToken(nameMatch ? nameMatch.term : identifier);

    LOG_PARSE && console.log('%s: MATCH <%s> <%s>', input.pos, nameMatch ? identifiersMap[nameMatch.term] : 'identifier', match.token);
  }
}, { contextual: true });


export const propertyIdentifiers = new ExternalTokenizer((input, stack) => {

  LOG_PARSE_DEBUG && console.log('%s: T <propertyIdentifier>', input.pos);

  const start = stack.context.tokens;

  const match = parseIdentifier(input, 0, start.length > 0);

  if (match) {
    input.advance(match.offset);
    input.acceptToken(propertyIdentifier);

    LOG_PARSE && console.log('%s: MATCH <propertyIdentifier> <%s>', input.pos, match.token);
  }
});


export const insertSemicolon = new ExternalTokenizer((input, stack) => {

  LOG_PARSE_DEBUG && console.log('%s: T <insertSemi>', input.pos);

  let offset;
  let insert = false;

  for (offset = 0;; offset++) {
    const char = input.peek(offset);

    if (spaceChars.includes(char)) {
      continue;
    }

    if (newlineChars.includes(char)) {
      insert = true;
    }

    break;
  }

  if (insert) {

    const identifier = parseIdentifier(input, offset + 1);
    const spaces = parseSpaces(input, offset + 1);

    if (spaces || identifier && /^(then|else|return|satisfies)$/.test(identifier.token)) {
      return;
    }

    LOG_PARSE && console.log('%s: MATCH <insertSemi>', input.pos);
    input.acceptToken(insertSemi);
  }
});

const prefixedContextStarts = {
  [ functionInvocationStart ]: 'FunctionInvocation',
  [ filterExpressionStart ]: 'FilterExpression',
  [ pathExpressionStart ]: 'PathExpression'
};

const contextStarts = {
  [ contextStart ]: 'Context',
  [ functionDefinitionStart ]: 'FunctionDefinition',
  [ forExpressionStart ]: 'ForExpression',
  [ listStart ]: 'List',
  [ ifExpressionStart ]: 'IfExpression',
  [ quantifiedExpressionStart ]: 'QuantifiedExpression'
};

const contextEnds = {
  [ Context ]: 'Context',
  [ FunctionDefinition ]: 'FunctionDefinition',
  [ ForExpression ]: 'ForExpression',
  [ List ]: 'List',
  [ IfExpression ]: 'IfExpression',
  [ QuantifiedExpression ]: 'QuantifiedExpression',
  [ PathExpression ]: 'PathExpression',
  [ FunctionInvocation ]: 'FunctionInvocation',
  [ FilterExpression ]: 'FilterExpression',
  [ ArithmeticExpression ]: 'ArithmeticExpression'
};

/**
 * A simple producer that retrievs a value from
 * a given context. Used to lazily take things.
 */
class ValueProducer {

  /**
   * @param { Function } fn
   */
  constructor(fn) {
    this.fn = fn;
  }

  get(variables) {
    return this.fn(variables);
  }

  /**
   * @param { (variables: Variables) => ContextValue } fn
   *
   * @return { ValueProducer }
   */
  static of(fn) {
    return new ValueProducer(fn);
  }

}

const dateTimeLiterals = {
  'date and time': 1,
  'date': 1,
  'time': 1,
  'duration': 1
};

const dateTimeIdentifiers = Object.keys(dateTimeLiterals);

/**
 * Maximum number of keys layered on top of a flat context cache,
 * before the layers get flattened into a new flat cache.
 */
const MAX_CACHE_LAYERS = 32;

/**
 * Normalized keys of a context, mapped to their original keys.
 */
class ContextKeys {

  constructor() {

    /**
     * Normalized keys.
     *
     * @type { Set<string> }
     */
    this.keys = new Set();

    /**
     * Normalized keys, sorted on demand.
     *
     * @type { string[] }
     */
    this.sortedKeys = [];

    /**
     * @type { boolean }
     */
    this.sorted = true;

    /**
     * Normalized key to original key.
     *
     * @type { Map<string, string> }
     */
    this.originalMap = new Map();
  }

  /**
   * Add a key, in place.
   *
   * @param { string } key
   * @param { string } normalizedKey
   */
  add(key, normalizedKey) {

    if (!this.keys.has(normalizedKey)) {
      this.keys.add(normalizedKey);
      this.sortedKeys.push(normalizedKey);
      this.sorted = false;
    }

    this.originalMap.set(normalizedKey, key);
  }

  /**
   * @return { string[] }
   */
  getSortedKeys() {

    if (!this.sorted) {

      // sort by UTF-16 code units, as `<` compares
      this.sortedKeys.sort();
      this.sorted = true;
    }

    return this.sortedKeys;
  }

  /**
   * @return { ContextKeys }
   */
  copy() {

    const copy = new ContextKeys();

    copy.keys = new Set(this.keys);
    copy.sortedKeys = this.sortedKeys.slice();
    copy.sorted = this.sorted;
    copy.originalMap = new Map(this.originalMap);

    return copy;
  }
}

/**
 * Fast lookup of the (normalized) keys of a context: Is a name a key,
 * is it the prefix of a key, and which original key does it map to?
 *
 * A cache holds the keys of a context, plus one key per layer on top.
 * Adding a key (cf. `Variables#define`) adds a layer, without copying
 * the keys below. Too deep layers get flattened into a new cache.
 */
class ContextCache {

  /**
   * @param { ContextKeys } base keys below all layers, never modified
   * @param { ContextCache | null } [parent] layer below, if any
   * @param { string } [key] key added by this layer
   */
  constructor(base, parent = null, key = '') {

    /**
     * @type { ContextKeys }
     */
    this.__base = base;

    /**
     * @type { ContextCache | null }
     */
    this.parent = parent;

    /**
     * @type { string }
     */
    this.key = key;

    /**
     * @type { string }
     */
    this.normalizedKey = parent ? normalizeContextKey(key) : '';

    /**
     * @type { number }
     */
    this.depth = parent ? parent.depth + 1 : 0;
  }

  /**
   * @param { string } name normalized name
   *
   * @return { boolean } whether a key with the given name exists
   */
  hasKey(name) {

    /**
     * @type { ContextCache }
     */
    let layer = this;

    for (; layer.parent; layer = layer.parent) {
      if (layer.normalizedKey === name) {
        return true;
      }
    }

    return this.__base.keys.has(name);
  }

  /**
   * @param { string } name normalized name
   *
   * @return { boolean } whether a key starts with the given (non-empty) name
   */
  hasPrefix(name) {

    if (!name.length) {
      return false;
    }

    /**
     * @type { ContextCache }
     */
    let layer = this;

    for (; layer.parent; layer = layer.parent) {
      if (layer.normalizedKey.startsWith(name)) {
        return true;
      }
    }

    // keys starting with <name> directly follow <name> in sort order
    const keys = this.__base.getSortedKeys();

    let low = 0;
    let high = keys.length;

    while (low < high) {
      const mid = Math.floor((low + high) / 2);

      if (keys[mid] < name) {
        low = mid + 1;
      } else {
        high = mid;
      }
    }

    return low < keys.length && keys[low].startsWith(name);
  }

  /**
   * @param { string } name normalized name
   *
   * @return { string | undefined } the original key, last one wins
   */
  getOriginalKey(name) {

    /**
     * @type { ContextCache }
     */
    let layer = this;

    for (; layer.parent; layer = layer.parent) {
      if (layer.normalizedKey === name) {
        return layer.key;
      }
    }

    return this.__base.originalMap.get(name);
  }

  /**
   * Return a new cache with the given key added.
   *
   * @param { string } key
   *
   * @return { ContextCache }
   */
  add(key) {

    if (this.depth < MAX_CACHE_LAYERS) {
      return new ContextCache(this.__base, this, key);
    }

    const keys = this.__flattenKeys();

    keys.add(key, normalizeContextKey(key));

    return new ContextCache(keys);
  }

  /**
   * @return { Set<string> } normalized keys
   */
  get keys() {
    return this.__flattenKeys().keys;
  }

  /**
   * @return { Set<string> } all prefixes of all normalized keys
   */
  get prefixes() {

    const prefixes = new Set();

    for (const key of this.keys) {
      for (let i = 1; i <= key.length; i++) {
        prefixes.add(key.substring(0, i));
      }
    }

    return prefixes;
  }

  /**
   * @return { Map<string, string> } normalized key to original key
   */
  get originalMap() {
    return this.__flattenKeys().originalMap;
  }

  /**
   * @return { ContextKeys } a copy of the base keys with all layers added
   */
  __flattenKeys() {

    const layers = [];

    /**
     * @type { ContextCache }
     */
    let layer = this;

    for (; layer.parent; layer = layer.parent) {
      layers.push(layer);
    }

    const keys = this.__base.copy();

    for (let i = layers.length - 1; i >= 0; i--) {
      keys.add(layers[i].key, layers[i].normalizedKey);
    }

    return keys;
  }

  /**
   * Compute the cache for the keys of a context.
   *
   * @param { VariableContext } context
   *
   * @return { ContextCache }
   */
  static of(context) {

    const keys = new ContextKeys();

    for (const key of context.getKeys()) {
      keys.add(key, normalizeContextKey(key));
    }

    return new ContextCache(keys);
  }
}

/**
 * A context with variables defined on top of it, applied on demand.
 *
 * @typedef { ContextState | Definition } LazyContext
 */

/**
 * A context, with the cache for its keys computed on demand.
 */
class ContextState {

  /**
   * @param { VariableContext } context
   */
  constructor(context) {

    /**
     * @type { VariableContext }
     */
    this.context = context;

    /**
     * @type { ContextCache | undefined }
     */
    this.cache = undefined;
  }

  /**
   * @param { string } name
   * @param { any } value
   *
   * @return { Definition } context with the given variable defined
   */
  define(name, value) {
    return new Definition(this, name, value);
  }

  /**
   * @param { string } key
   *
   * @return { any }
   */
  get(key) {
    return this.context.get(key);
  }

  /**
   * @return { VariableContext }
   */
  materialize() {
    return this.context;
  }

  /**
   * @return { ContextCache }
   */
  getCache() {

    if (!this.cache) {
      this.cache = ContextCache.of(this.context);
    }

    return this.cache;
  }
}

/**
 * A variable defined on top of a context.
 *
 * Applying a definition via `VariableContext#set` usually copies the
 * whole context. We defer that until the full context is needed,
 * cf. `Definition#materialize`, and look up variables in pending
 * definitions first.
 *
 * Lookups assume that setting a key on a context does not change the
 * values of other keys.
 */
class Definition {

  /**
   * @param { LazyContext } parent context to apply the definition to
   * @param { string } name
   * @param { any } value
   */
  constructor(parent, name, value) {

    /**
     * @type { LazyContext }
     */
    this.parent = parent;

    /**
     * @type { string }
     */
    this.name = name;

    this.value = value;

    /**
     * The context with this definition applied, once needed.
     *
     * @type { VariableContext | undefined }
     */
    this.context = undefined;

    /**
     * @type { ContextCache | undefined }
     */
    this.cache = undefined;
  }

  /**
   * @param { string } name
   * @param { any } value
   *
   * @return { Definition } context with the given variable defined
   */
  define(name, value) {
    return new Definition(this, name, value);
  }

  /**
   * Return the value for the given key, as the full context would.
   *
   * @param { string } key
   *
   * @return { any }
   */
  get(key) {

    /**
     * @type { LazyContext }
     */
    let state = this;

    while (state instanceof Definition) {

      if (state.context) {
        return state.context.get(key);
      }

      if (state.name === key) {
        return state.materialize().get(key);
      }

      state = state.parent;
    }

    return state.get(key);
  }

  /**
   * Return the context with all definitions applied.
   *
   * @return { VariableContext }
   */
  materialize() {

    if (this.context) {
      return this.context;
    }

    const pending = [];

    /**
     * @type { LazyContext }
     */
    let state = this;

    while (state instanceof Definition && !state.context) {
      pending.push(state);
      state = state.parent;
    }

    let context = state.materialize();

    for (let i = pending.length - 1; i >= 0; i--) {
      const definition = pending[i];

      context = definition.context = context.set(definition.name, definition.value);
    }

    return context;
  }

  /**
   * Return the cache for the keys of the context.
   *
   * The cache of a definition is derived from the cache of its parent.
   *
   * @return { ContextCache }
   */
  getCache() {

    if (this.cache) {
      return this.cache;
    }

    const pending = [];

    /**
     * @type { LazyContext }
     */
    let state = this;

    while (state instanceof Definition && !state.cache) {
      pending.push(state);
      state = state.parent;
    }

    let cache = state.getCache();

    for (let i = pending.length - 1; i >= 0; i--) {
      const definition = pending[i];

      cache = definition.cache = cache.add(definition.name);
    }

    return cache;
  }
}

/**
 * A basic key-value store to hold context values.
 */
export class VariableContext {

  /**
   * Creates a new context from a JavaScript object.
   *
   * @param {any} [value]
   */
  constructor(value = {}) {

    /**
     * @protected
     */
    this.value = value;
  }

  /**
   * Return all defined keys of the context.
   *
   * @returns {string[] } the keys of the context
   */
  getKeys() {
    return Object.keys(this.value);
  }

  /**
   * Returns the value of the given key.
   *
   * If the value represents a context itself, it should be wrapped in a
   * context class.
   *
   * @param {string} key
   * @returns {VariableContext|ValueProducer|null}
   */
  get(key) {
    const result = this.value[key];

    const constructor = /** @type { typeof VariableContext } */ (this.constructor);

    if (constructor.isAtomic(result)) {
      return result;
    }

    return constructor.of(result);
  }

  /**
   * Creates a new context with the given key added.
   *
   * @param {string} key
   * @param {any} value
   *
   * @returns {VariableContext} new context with the given key added
   */
  set(key, value) {

    const constructor = /** @type { typeof VariableContext } */ (this.constructor);

    return new constructor({
      ...this.value,
      [key]: value
    });
  }

  /**
   * Non-destructively merge another context into this one,
   * and return the result.
   *
   * @param {ContextValue} other
   *
   * @return {VariableContext}
   */
  merge(other) {
    const constructor = /** @type { typeof VariableContext } */ (this.constructor);

    return new constructor(
      constructor.__merge(this.value, other)
    );
  }

  /**
   * Wether the given value is atomic. Non-atomic values need to be wrapped in a
   * context Class.
   *
   * @param {any} value
   * @returns {Boolean}
   */
  static isAtomic(value) {
    return value === null ||
          value === undefined ||
          value instanceof this ||
          value instanceof ValueProducer ||
          typeof value !== 'object';
  }

  /**
   * Takes any number of Contexts and merges them into a single context.
   *
   * @param { ...(VariableContext | undefined) } contexts
   * @returns { VariableContext }
   */
  static of(...contexts) {

    const merged = contexts.reduce((context, otherContext) => {
      return this.__merge(context, otherContext);
    }, {});

    return new this(merged);
  }

  /**
   * Returns the raw representation of the given context.
   *
   * @param {VariableContext | any} context
   *
   * @return {any}
   */
  static __unwrap(context) {
    if (!context) {
      return {};
    }

    if (context instanceof this) {
      return context.value;
    }

    if (this.isAtomic(context)) {
      return {};
    }

    return context;
  }

  /**
   * Non-destructively merges two contexts (or their values)
   * with each other, returning the result.
   *
   * @param {ContextValue} context
   * @param {ContextValue} other
   *
   * @return {ContextValue} merged context value
   */
  static __merge(context, other) {

    const merged = Object.assign({}, this.__unwrap(context));

    const otherValue = this.__unwrap(other);

    // keys of <other> are unique; if there are none to merge
    // with in the first place, there is nothing to deep merge
    const deep = hasOwnKeys(merged);

    for (const key of Object.keys(otherValue)) {

      const value = otherValue[key];

      if (value instanceof ValueProducer) {

        // keep value producers in tact
        merged[key] = value;
        continue;
      }

      if (deep && has(merged, key)) {

        // deep merge nested contexts
        merged[key] = this.__merge(merged[key], value);
        continue;
      }

      merged[key] = value;
    }

    return merged;
  }

}

class Variables {

  /**
   * @param { {
   *   name?: string,
   *   tokens?: string[],
   *   children?: Variables[],
   *   parent: Variables | null
   *   context?: VariableContext,
   *   value?: any,
   *   raw?: any,
   *   __state?: LazyContext
   * } } options
   */
  constructor({
    name = 'Expressions',
    tokens = [],
    children = [],
    parent = null,
    context,
    value,
    raw,
    __state
  }) {
    this.name = name;
    this.tokens = tokens;
    this.children = children;
    this.parent = parent;

    const state = context ? new ContextState(context) : __state;

    if (!state) {
      throw new Error('must provide <context>');
    }

    /**
     * @type { LazyContext }
     */
    this.__state = state;

    this.value = value;
    this.raw = raw;
  }

  /**
   * The context of this scope, with all definitions applied.
   *
   * @type { VariableContext }
   */
  get context() {
    return this.__state.materialize();
  }

  set context(context) {
    this.__state = new ContextState(context);
  }

  /**
   * Get the root Variables instance by traversing up the parent chain.
   *
   * @returns {Variables}
   */
  get root() {
    let current = /** @type {Variables} */ (this);
    while (current.parent) {
      current = current.parent;
    }
    return current;
  }

  enterScope(name) {

    const childScope = this.of({
      name,
      parent: this
    });

    LOG_VARS && console.log('[%s] enter', childScope.path, childScope.context);

    return childScope;
  }

  exitScope(str) {

    if (!this.parent) {
      LOG_VARS && console.log('[%s] NO exit %o\n%s', this.path, this.context, indent(str, '  '));

      return this;
    }

    LOG_VARS && console.log('[%s] exit %o\n%s', this.path, this.context, indent(str, '  '));

    return this.parent.pushChild(this);
  }

  token(part) {

    LOG_VARS && console.log('[%s] token <%s> + <%s>', this.path, this.tokens.join(' '), part);

    return this.assign({
      tokens: [ ...this.tokens, part ]
    });
  }

  literal(value) {

    LOG_VARS && console.log('[%s] literal %o', this.path, value);

    return this.pushChild(this.of({
      name: 'Literal',
      value
    }));
  }

  /**
   * Return computed scope value
   *
   * @return {any}
   */
  computedValue() {
    for (let scope = /** @type {Variables} */ (this);;scope = last(scope.children)) {

      if (!scope) {
        return null;
      }

      if (!isNil(scope.value)) {
        return scope.value;
      }
    }
  }

  /**
   * Get or compute the context cache for fast retrieval
   * of keys, prefixes and original mappings.
   *
   * @returns {ContextCache}
   */
  contextCache() {
    return this.__state.getCache();
  }

  get path() {
    return this.parent?.path?.concat(' > ', this.name) || this.name;
  }

  /**
   * Return value of variable.
   *
   * @param { string } variable
   * @return { any } value
   */
  get(variable) {
    const normalizedVariable = variable && normalizeContextKey(variable);

    const contextKey = this.contextCache().getOriginalKey(normalizedVariable);

    if (typeof contextKey === 'undefined') {
      return undefined;
    }

    const val = this.__state.get(contextKey);

    if (val instanceof ValueProducer) {
      return val.get(this);
    } else {
      return val;
    }
  }

  resolveName(name) {

    const variable = this.tokens.join(' ');
    const tokens = [];

    const parentScope = this.assign({
      tokens
    });

    const variableScope = this.of({
      name,
      parent: parentScope,
      value: this.get(variable),
      raw: variable
    });

    LOG_VARS && console.log('[%s] resolve %s <%s=%s>', name, variableScope.path, variable, variableScope.value);

    return parentScope.pushChild(variableScope);
  }

  pushChild(child) {

    if (!child) {
      return this;
    }

    const parent = this.assign({
      children: [ ...this.children, child ]
    });

    child.parent = parent;

    return parent;
  }

  pushChildren(children) {

    /**
     * @type {Variables}
     */
    let parent = this;

    for (const child of children) {
      parent = parent.pushChild(child);
    }

    return parent;
  }

  declareName() {

    if (this.tokens.length === 0) {
      throw Error('no tokens to declare name');
    }

    const variableName = this.tokens.join(' ');

    LOG_VARS && console.log('[%s] declareName <%s>', this.path, variableName);

    return this.assign({
      tokens: []
    }).pushChild(
      this.of({
        name: 'Name',
        value: variableName
      })
    );
  }

  define(name, value) {

    if (typeof name !== 'string') {
      LOG_VARS && console.log('[%s] no define <%s=%s>', this.path, name, value);

      return this;
    }

    LOG_VARS && console.log('[%s] define <%s=%s>', this.path, name, value);

    return this.assign({
      __state: this.__state.define(name, value)
    });
  }

  /**
   * @param { Record<string, any> } [options]
   *
   * @return { Variables }
   */
  assign(options = {}) {

    return Variables.of({
      name: this.name,
      tokens: this.tokens,
      children: this.children,
      parent: this.parent,
      value: this.value,
      raw: this.raw,
      __state: this.__state,
      ...options
    });
  }

  /**
   * @param { Record<string, any> } [options]
   *
   * @return { Variables }
   */
  of(options = {}) {

    const defaultOptions = {
      parent: this.parent,
      __state: this.__state
    };

    return Variables.of({
      ...defaultOptions,
      ...options
    });
  }

  /**
   * @param { {
   *   name?: string,
   *   tokens?: string[],
   *   children?: Variables[],
   *   parent?: Variables | null
   *   context?: VariableContext,
   *   value?: any,
   *   raw?: any,
   *   __state?: LazyContext
   * } } options
   *
   * @return {Variables}
   */
  static of(options) {

    const {
      name,
      tokens = [],
      children = [],
      parent = null,
      context,
      value,
      raw,
      __state
    } = options;

    // <tokens> and <children> are never modified in place,
    // so we share them instead of copying them
    return new Variables({
      name,
      tokens,
      children,
      context,
      parent,
      value,
      raw,
      __state
    });
  }

}

/**
 * Characters that normalization may change.
 */
const NORMALIZE_CHARS = /[\s./\-'+*]/;

/**
 * @param { string } name
 *
 * @return { string } normalizedName
 */
export function normalizeContextKey(name) {

  // nothing to normalize
  if (typeof name === 'string' && !NORMALIZE_CHARS.test(name)) {
    return name;
  }

  return name.replace(/\s*([./\-'+]|\*\*?)\s*/g, ' $1 ').replace(/\s{2,}/g, ' ').trim();
}

/**
 * Wrap children of variables under the given named child.
 *
 * @param { Variables } variables
 * @param { string } scopeName
 * @param { string } code
 * @return { Variables }
 */
function wrap(variables, scopeName, code) {

  const parts = variables.children.filter(c => c.name !== scopeName);
  const children = variables.children.filter(c => c.name === scopeName);

  const namePart = parts[0];
  const valuePart = parts[Math.max(1, parts.length - 1)];

  const name = namePart?.computedValue();
  const value = valuePart?.computedValue() ?? null;

  return variables
    .assign({
      children
    })
    .enterScope(scopeName)
    .pushChildren(parts)
    .exitScope(code)
    .define(name, value);
}

/**
 * @param { ContextValue } [context]
 * @param { typeof VariableContext } [Context]
 *
 * @return { ContextTracker<Variables> }
 */
export function trackVariables(context = {}, Context = VariableContext) {

  const start = Variables.of({
    context: Context.of(context)
  });

  return new ContextTracker({
    start,
    reduce(variables, term, stack, input) {

      if (term === IfExpression) {
        const [ thenPart, elsePart ] = variables.children.slice(-2);

        variables = variables.assign({
          value: Context.of(
            thenPart?.computedValue(),
            elsePart?.computedValue()
          )
        });
      }

      if (term === List) {
        variables = variables.assign({
          value: Context.of(
            ...variables.children.map(
              c => c?.computedValue()
            )
          )
        });
      }

      if (term === FilterExpression) {
        const [ sourcePart, _ ] = variables.children.slice(-2);

        variables = variables.assign({
          value: sourcePart?.computedValue()
        });
      }

      if (term === FunctionInvocation) {

        const [
          name,
          ...args
        ] = variables.children;

        // preserve type information through `get value(context, key)` utility
        if (name?.raw === 'get value') {
          variables = getContextValue(variables, args);
        } else {
          variables = variables.assign({
            value: name?.computedValue() || Context.of(undefined)
          });
        }
      }

      const start = contextStarts[term];

      if (start) {
        return variables.enterScope(start);
      }

      const prefixedStart = prefixedContextStarts[term];

      // pull <expression> into new <prefixedStart> context
      if (prefixedStart) {

        const {
          children: currentChildren
        } = variables;

        const children = currentChildren.slice(0, -1);
        const lastChild = last(currentChildren);

        let newContext = null;

        if (term === pathExpressionStart) {
          newContext = Context.of(lastChild?.computedValue());
        }

        if (term === filterExpressionStart) {
          newContext = Context.of(
            variables.context,
            lastChild?.computedValue()
          ).set('item', lastChild?.computedValue());
        }

        return variables
          .assign({ children })
          .enterScope(prefixedStart)
          .pushChild(lastChild)
          .assign(newContext ? { context: newContext } : {});
      }

      // @ts-expect-error internal method
      const code = input.read(input.pos, stack.pos);

      const end = contextEnds[term];

      if (end) {
        return variables.exitScope(code);
      }

      if (term === ContextEntry) {
        const parts = variables.children.filter(c => c.name !== 'ContextEntry');

        const name = parts[0];
        const value = last(parts);

        return wrap(variables, 'ContextEntry', code).assign(
          {
            value: Context
              .of(variables.value)
              .set(name?.computedValue(), value?.computedValue())
          }
        );
      }

      if (
        term === ForInExpression ||
        term === QuantifiedInExpression
      ) {
        return wrap(variables, 'InExpression', code);
      }

      // define <partial> within ForExpression body
      if (term === forExpressionBodyStart) {

        return variables.define(
          'partial',
          ValueProducer.of(variables => {
            return last(variables.children)?.computedValue();
          })
        );
      }

      if (
        term === ParameterName
      ) {
        const name = last(variables.children).computedValue();

        // TODO: attach type information
        return variables.define(name, 1);
      }

      // pull <expression> into ArithmeticExpression child
      if (
        term === arithmeticPlusStart ||
        term === arithmeticTimesStart ||
        term === arithmeticExpStart
      ) {
        const children = variables.children.slice(0, -1);
        const lastChild = last(variables.children);

        return variables.assign({
          children
        }).enterScope('ArithmeticExpression').pushChild(lastChild);
      }

      if (term === arithmeticUnaryStart) {
        return variables.enterScope('ArithmeticExpression');
      }

      if (
        term === Identifier ||
        term === AdditionalIdentifier ||
        term === PropertyIdentifier
      ) {
        return variables.token(code);
      }

      if (
        term === StringLiteral
      ) {
        return variables.literal(code.replace(/^"|"$/g, '').replace(/\\(["\\])/g, '$1'));
      }

      if (term === BooleanLiteral) {
        return variables.literal(code === 'true' ? true : false);
      }

      if (term === NumericLiteral) {
        return variables.literal(parseFloat(code));
      }

      if (term === nil) {
        return variables.literal(null);
      }

      if (
        term === VariableName
      ) {
        return variables.resolveName('VariableName');
      }

      if (
        term === PathName
      ) {
        return variables.resolveName('PathName');
      }

      if (
        term === Name ||
        term === PropertyName
      ) {
        return variables.declareName();
      }

      if (
        term === expression0 ||
        term === PositiveUnaryTest
      ) {
        if (variables.tokens.length > 0) {
          throw new Error('uncleared name');
        }
      }

      if (term === expression0) {

        let parent = variables;

        while (parent.parent) {
          parent = parent.exitScope(code);
        }

        return parent;
      }

      return variables;
    }
  });
}

export const variableTracker = trackVariables({});


// helpers //////////////

function getContextValue(variables, args) {

  if (!args.length) {
    return variables.assign({
      value: null
    });
  }

  if (args[0].name === 'Name') {
    args = extractNamedArgs(args, [ 'm', 'key' ]);
  }

  if (args.length !== 2) {
    return variables.assign({
      value: null
    });
  }

  const [
    context,
    key
  ] = args;

  const keyValue = key?.computedValue();
  const contextValue = context?.computedValue();

  if (
    (!contextValue || typeof contextValue !== 'object') || typeof keyValue !== 'string'
  ) {
    return variables.assign({
      value: null
    });
  }

  return variables.assign({
    value: [ normalizeContextKey(keyValue), keyValue ].reduce((value, keyValue) => {
      return contextValue.get(keyValue) || value;
    }, null)
  });
}

/**
 * @param { object } obj
 *
 * @return { boolean } whether the object has own enumerable string keys
 */
function hasOwnKeys(obj) {

  for (const key in obj) {
    if (has(obj, key)) {
      return true;
    }
  }

  return false;
}

function extractNamedArgs(args, argNames) {

  const context = {};

  for (let i = 0; i < args.length; i += 2) {
    const [ name, value ] = args.slice(i, i + 2);

    context[name.value] = value;
  }

  return argNames.map(name => context[name]);
}

/**
 * @template T
 *
 * @param {T[]} arr
 *
 * @return {T}
 */
function last(arr) {
  return arr[arr.length - 1];
}