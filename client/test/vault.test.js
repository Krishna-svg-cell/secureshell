// Unit tests for vault helper functions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findReused, daysSince, CATEGORIES } from '../src/lib/vault.js';

test('findReused groups logins that share a password', () => {
  const e = (id, password, type = 'login') => ({ id, type, password });
  const groups = findReused([e(1, 'a'), e(2, 'b'), e(3, 'a'), e(4, 'a'), e(5, 'c'), e(6, 'b'), e(7, '')]);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups.map(g => g.map(x => x.id).sort()).sort(), [[1, 3, 4], [2, 6]]);
});
test('findReused ignores notes and empty passwords', () => {
  assert.deepEqual(findReused([{ id: 1, type: 'note', password: 'x' }, { id: 2, type: 'note', password: 'x' }, { id: 3, type: 'login', password: '' }, { id: 4, type: 'login', password: '' }]), []);
});
test('findReused is case-sensitive (Password ≠ password)', () => {
  assert.deepEqual(findReused([{ id: 1, type: 'login', password: 'Abc' }, { id: 2, type: 'login', password: 'abc' }]), []);
});
test('daysSince counts whole days', () => {
  assert.equal(daysSince(Date.now()), 0);
  assert.equal(daysSince(Date.now() - 3 * 86400000 - 1000), 3);
  assert.equal(daysSince(undefined), 0);
});
test('categories list is stable', () => {
  assert.ok(CATEGORIES.includes('Personal') && CATEGORIES.includes('Other'));
});
