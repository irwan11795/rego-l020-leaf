// L020-base-virtual: base data and rules under one path, merged.

import assert from 'node:assert/strict';
import test from 'node:test';

import { rego } from '../src/index.js';

function run(modules, query, data) {
  const raw = JSON.parse(rego({ modules, query, data: JSON.stringify(data) }));
  return Array.isArray(raw) ? raw.map((r) => r.bindings) : raw;
}

test('a package extent merges base data at every depth', () => {
  const got = run(
    ['package a.b\n\np := 1\n\nq := 2\n'],
    'data.a = x',
    { a: { b: { r: 3, s: { t: 4 } }, c: 5 } },
  );
  assert.deepEqual(got, [{ x: { b: { p: 1, q: 2, r: 3, s: { t: 4 } }, c: 5 } }]);
});

test('a ground ref reaches base data under a package', () => {
  const got = run(
    ['package a.b\n\np := 1\n'],
    'x = data.a.b.r; y = data.a.b.p',
    { a: { b: { r: 3 } } },
  );
  assert.deepEqual(got, [{ x: 3, y: 1 }]);
});

test('an unbound segment ranges over base and virtual keys once', () => {
  const got = run(
    ['package a.b\n\nq := 1\n', 'package test\n\np contains k if { data.a[k].metadata }'],
    'data.test.p = x',
    { a: { b: { metadata: 'base-b' }, c: { metadata: 'base-c' } } },
  );
  assert.deepEqual(got, [{ x: ['b', 'c'] }]);
});

test('an undefined rule leaves the base document standing', () => {
  const got = run(
    ['package a\n\np if { false }\n'],
    'data.a = x',
    { a: { r: 3 } },
  );
  assert.deepEqual(got, [{ x: { r: 3 } }]);
});

test('an object rule merges over base keys at the same path', () => {
  const got = run(
    ['package a\n\np["x"] := 1\n'],
    'data.a.p = x; y = data.a.p.z',
    { a: { p: { z: 9 } } },
  );
  assert.deepEqual(got, [{ x: { x: 1, z: 9 }, y: 9 }]);
});

test('a set rule still holds its elements under a merged ref', () => {
  const got = run(
    ['package a\n\nq contains 1\n\nq contains 2\n'],
    'data.a.q[2] = x',
    { a: { r: 3 } },
  );
  assert.deepEqual(got, [{ x: 2 }]);
});
