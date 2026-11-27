// Unit tests for the secure password generator.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { generatePassword, DEFAULT_OPTIONS } from '../src/lib/generator.js';

const O = o => ({ ...DEFAULT_OPTIONS, ...o });

describe('generatePassword', () => {
  test('respects the requested length', () => {
    for (const length of [8, 12, 20, 33, 64]) assert.equal(generatePassword(O({ length })).length, length);
  });
  test('includes at least one character from every selected group', () => {
    for (let i = 0; i < 300; i++) {
      const p = generatePassword(O({ length: 8 }));
      assert.match(p, /[a-z]/); assert.match(p, /[A-Z]/); assert.match(p, /[0-9]/); assert.match(p, /[^a-zA-Z0-9]/);
    }
  });
  test('only uses selected groups', () => {
    for (let i = 0; i < 100; i++) {
      assert.match(generatePassword(O({ upper: false, digits: false, symbols: false })), /^[a-z]+$/);
      assert.match(generatePassword(O({ lower: false, upper: false, symbols: false })), /^[0-9]+$/);
    }
  });
  test('excludes look-alike characters when asked', () => {
    const s = Array.from({ length: 200 }, () => generatePassword(O({ length: 64 }))).join('');
    assert.doesNotMatch(s, /[ilo01ILO]/);
  });
  test('can include look-alike characters when allowed', () => {
    const s = Array.from({ length: 200 }, () => generatePassword(O({ length: 64, excludeAmbiguous: false }))).join('');
    assert.match(s, /[ilo01ILO]/);
  });
  test('falls back to lowercase if every group is turned off', () => {
    assert.match(generatePassword({ length: 16, lower: false, upper: false, digits: false, symbols: false }), /^[a-z]{16}$/);
  });
  test('length is at least the number of selected groups', () => {
    assert.equal(generatePassword(O({ length: 2 })).length, 4);
  });
  test('passwords are unique', () => {
    const set = new Set(Array.from({ length: 2000 }, () => generatePassword(O({ length: 16 }))));
    assert.equal(set.size, 2000);
  });
  test('characters are uniformly distributed (chi-square test)', () => {
    // 400,000 lowercase characters from a 23-letter alphabet
    const opts = O({ length: 64, upper: false, digits: false, symbols: false });
    const counts = {};
    let total = 0;
    while (total < 400_000) for (const ch of generatePassword(opts)) { counts[ch] = (counts[ch] || 0) + 1; total++; }
    const k = Object.keys(counts).length;
    assert.equal(k, 23);
    const expected = total / k;
    const chi2 = Object.values(counts).reduce((s, c) => s + (c - expected) ** 2 / expected, 0);
    // critical value for 22 degrees of freedom at p = 0.001 is 48.27
    assert.ok(chi2 < 48.27, `chi-square ${chi2.toFixed(1)} suggests bias`);
  });
});
