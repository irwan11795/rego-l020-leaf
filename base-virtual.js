// L020-base-virtual: base data and rules sharing one path read as a single merged document (DESIGN.md
// "Leaves"). Two objects at the same path combine key by key, all the way down; where the sides cannot
// both stand the store's value is the one that stands, matching OPA's baseandvirtualdocs reading
// (data.topdown.conflicts holds the base "foo", never the rule's "bar"). Walking a ref therefore carries
// the rule-tree node and the base value side by side: a ground segment steps into both children at once,
// a free variable binds each key either side holds exactly once, and stopping at a node yields the
// merged document there. An undefined rule leaves the base standing, an empty package over base data is
// that data, and a `with` mock of data keeps this walk out of its subtree entirely (L029 owns mocks).

import { writtenKey } from '../compiler/modules.js';
import { evaluate, intercept } from '../core/eval.js';
import { num } from '../core/number.js';
import { defineHook, hookOf, ruleOf } from '../core/registry.js';
import { isArray, isObject, keyOf, objectOf } from '../core/value.js';
import { baseStep, valueStep, walkWithStep } from './eval/lookup.js';
import { objectRuleLookup, ruleSetValue } from './eval/rules.js';

/**
 * The merged value of a base document over a virtual one. Objects merge recursively through a keyed map
 * (virtual keys keep their places, base keys overwrite in place or append); any other pairing resolves
 * to the base side, and an absent side leaves the present one untouched.
 */
const combine = (base, virtual) => {
  if (base === undefined) return virtual;
  if (virtual === undefined) return base;
  if (!isObject(base) || !isObject(virtual)) return base;
  const merged = new Map(virtual.entries().map(([key, value]) => [keyOf(key), [key, value]]));
  for (const [key, value] of base.entries()) {
    merged.set(keyOf(key), [key, combine(value, virtual.get(key))]);
  }
  return objectOf([...merged.values()]);
};

/** A rule set's value via its own evaluator when one is registered, so conflicts raise unmerged-style. */
const valueOfRules = (rules, ctx) => {
  if (ctx.cache.has(rules)) return ctx.cache.get(rules);
  const evaluator = ruleOf(rules.kind);
  return evaluator?.value ? evaluator.value(rules, ctx) : ruleSetValue(rules, ctx);
};

/**
 * The `merge` hook: the document at `node` laid over the base document `base`. Packages contribute the
 * extent L019 registered; rule sets contribute their value; functions contribute nothing of their own.
 */
const mergedDocument = (base, node, ctx) => {
  if (node.rules?.kind === 'function') return base;
  const virtual = node.rules ? valueOfRules(node.rules, ctx) : hookOf('extent')(node, ctx);
  return combine(base, virtual);
};

defineHook('merge', mergedDocument);

/** Every key a free segment may bind at `node`: package keys first, then base-only keys, each once. */
const bindableKeys = (node, base, ctx) => {
  const byKey = new Map();
  const remember = (key) => { if (!byKey.has(keyOf(key))) byKey.set(keyOf(key), key); };
  for (const [key] of hookOf('extent')(node, ctx).entries()) remember(key);
  const basePairs = isArray(base) ? base.map((_, i) => [num(i)]) : isObject(base) ? base.entries() : [];
  for (const [key] of basePairs) remember(key);
  return [...byKey.values()];
};

/** Stepping inside a merged value: rule values read as values (sets hold elements), base as the store. */
const stepMerged = (value, key) => {
  const hit = valueStep(value, key);
  return hit === undefined ? baseStep(value, key) : hit;
};

/**
 * A ref through a rule-bearing node. Object rule sets answer a single ground key on its own — a
 * conflict elsewhere raises nothing — with that key's value merged over the base child and any child
 * node's document; every other shape merges whole, then the ref walks on inside the merged value.
 */
function* throughRules(path, idx, node, base, env) {
  const rules = node.rules;
  const seg = path[idx];
  const freeVar = seg.kind === 'Var' && !env.isBound(seg.name);
  if (rules.kind === 'object' && !freeVar) {
    const lookup = ruleOf('object')?.lookup ?? objectRuleLookup;
    for (const [key, bound] of evaluate(seg, env)) {
      const child = node.children.get(writtenKey(key));
      const baseChild = base === undefined ? undefined : baseStep(base, key);
      const below = child === undefined ? undefined : mergedDocument(baseChild, child, bound.ctx);
      const doc = combine(below, lookup(rules, key, bound.ctx));
      if (doc !== undefined) yield* walkWithStep(doc, path, idx + 1, bound, stepMerged);
    }
    return;
  }
  const doc = mergedDocument(base, node, env.ctx);
  if (doc !== undefined) yield* walkWithStep(doc, path, idx, env, stepMerged);
}

/**
 * The merged walk itself, carrying node and base together. Where neither rules nor children remain the
 * base document walks alone; otherwise the next segment produces candidates — bound keys from either
 * side for a free variable, evaluated values otherwise — and each candidate descends into the child
 * node and the base child at the same time.
 */
function* descend(path, idx, node, base, env) {
  if (idx === path.length) {
    const doc = node === undefined ? base : mergedDocument(base, node, env.ctx);
    if (doc !== undefined) yield [doc, env];
    return;
  }
  if (node === undefined || (node.rules === null && node.children.size === 0)) {
    yield* walkWithStep(base, path, idx, env, baseStep);
    return;
  }
  if (node.rules !== null) {
    yield* throughRules(path, idx, node, base, env);
    return;
  }
  const seg = path[idx];
  const candidates = seg.kind === 'Var' && !env.isBound(seg.name)
    ? bindableKeys(node, base, env.ctx).map((key) => [key, env.bind(seg.name, key)])
    : evaluate(seg, env);
  for (const [key, bound] of candidates) {
    const child = node.children.get(writtenKey(key));
    const baseChild = base === undefined ? undefined : baseStep(base, key);
    yield* descend(path, idx + 1, child, baseChild, bound);
  }
}

// While a `with` literal mocks a data document, the mock replaces its subtree whole and the merged
// walk must not leak real keys into it, so it stands aside for the mock's dynamic extent.
const mocking = { depth: 0 };

intercept('literal', 'With', (literal, env, next) => {
  if (!literal.with.some((mod) => mod.target.head.name === 'data')) return next();
  return (function* underMock() {
    mocking.depth += 1;
    try {
      yield* next();
    } finally {
      mocking.depth -= 1;
    }
  }());
});

// Only a data ref over a non-empty base document needs merging; everything else stays with the core
// walk and L019's variable walk, exactly as they were.
intercept('node', 'Ref', (ref, env, next) => {
  const dataRef = ref.head.kind === 'Var' && ref.head.name === 'data' && !env.isBound('data');
  const hasBase = isObject(env.ctx.data) && env.ctx.data.size > 0;
  return dataRef && hasBase && mocking.depth === 0
    ? descend(ref.path, 0, env.ctx.program.tree, env.ctx.data, env)
    : next();
});
