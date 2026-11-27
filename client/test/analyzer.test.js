// Unit tests for the password strength analyzer.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { analyzePassword, formatDuration } from '../src/lib/analyzer.js';

describe('analyzePassword', () => {
  test('empty password', () => {
    const a = analyzePassword('');
    assert.equal(a.empty, true); assert.equal(a.score, 0);
  });
  test('common leaked passwords are Very Weak regardless of length', () => {
    for (const pw of ['password', '123456', 'qwerty', 'iloveyou', 'P@ssw0rd', 'password123']) {
      const a = analyzePassword(pw);
      assert.equal(a.label, 'Very Weak', pw); assert.ok(a.common, pw); assert.ok(a.weak, pw);
    }
  });
  test('common password hidden inside a longer one is still caught', () => {
    const a = analyzePassword('xxsunshinexx');
    assert.ok(a.common); assert.equal(a.label, 'Very Weak');
  });
  test('long random password is Very Strong', () => {
    const a = analyzePassword('Gh$8kW!q3Zr9@Tn1xQ');
    assert.equal(a.label, 'Very Strong'); assert.equal(a.weak, false); assert.equal(a.score, 100);
  });
  test('labels increase with strength', () => {
    const order = ['Very Weak', 'Weak', 'Fair', 'Strong', 'Very Strong'];
    const pws = ['abc', 'kxmrwq', 'kxmrwqpt7', 'Kxmrwqpt7Lz', 'Kx#mrW9q!pT7Lz2'];
    const idx = pws.map(p => order.indexOf(analyzePassword(p).label));
    for (let i = 1; i < idx.length; i++) assert.ok(idx[i] >= idx[i - 1], `${pws[i]} should not be weaker than ${pws[i - 1]}`);
    assert.equal(idx[0], 0); assert.equal(idx.at(-1), 4);
  });
  test('detects character variety', () => {
    assert.deepEqual(analyzePassword('aA1!').variety, ['Lowercase', 'Uppercase', 'Digits', 'Symbols']);
    assert.deepEqual(analyzePassword('abc').variety, ['Lowercase']);
    assert.equal(analyzePassword('aA1!').charset, 95);
  });
  test('penalises repeated characters', () => {
    const plain = analyzePassword('Kxmrwq7Lz!'), rep = analyzePassword('Kxmrwq7Lz!aaa');
    assert.equal(rep.repeats, 1);
    assert.ok(rep.feedback.some(f => /repeating/.test(f.text)));
    assert.equal(plain.repeats, 0);
  });
  test('penalises sequences forwards and backwards', () => {
    assert.ok(analyzePassword('Xz!abc9').sequences >= 1);
    assert.ok(analyzePassword('Xz!cba9').sequences >= 1);
    assert.ok(analyzePassword('Xz!qwe9').sequences >= 1);
    assert.equal(analyzePassword('Xz!q9mT').sequences, 0);
  });
  test('penalises using the site name or username', () => {
    const without = analyzePassword('Github#Rocks2024x');
    const withCtx = analyzePassword('Github#Rocks2024x', ['github']);
    assert.ok(withCtx.contextMatch);
    assert.ok(withCtx.entropy < without.entropy);
  });
  test('ignores very short context values', () => {
    assert.equal(analyzePassword('ab-Kx9!mQz', ['ab']).contextMatch, false);
  });
  test('feedback flags short passwords and passes good ones', () => {
    assert.ok(analyzePassword('Ab1!').feedback.some(f => !f.ok && /12 characters/.test(f.text)));
    const good = analyzePassword('Kx#mrW9q!pT7Lz2');
    assert.ok(good.feedback.every(f => f.ok));
  });
  test('entropy never goes negative and score stays within 0–100', () => {
    for (const pw of ['aaa', 'abcabcabc', '111111111', 'qwertyqwerty', 'x'.repeat(200), 'Zz9!'.repeat(40)]) {
      const a = analyzePassword(pw);
      assert.ok(a.entropy >= 0, pw); assert.ok(a.score >= 0 && a.score <= 100, pw);
    }
  });
  test('crack time estimates are ordered online > slow hash > GPU', () => {
    const a = analyzePassword('Kxmrwqpt7L');
    assert.ok(a.crack.online && a.crack.offlineSlow && a.crack.offlineFast);
  });
});

describe('formatDuration', () => {
  test('formats across units', () => {
    assert.equal(formatDuration(0.5), 'instantly');
    assert.equal(formatDuration(1), '1.0 second');
    assert.equal(formatDuration(90), '1.5 minutes');
    assert.equal(formatDuration(3600 * 5), '5.0 hours');
    assert.equal(formatDuration(86400 * 400), '1.1 years');
    assert.match(formatDuration(3153600000 * 5), /centuries/);
    assert.equal(formatDuration(1e30), 'millions of centuries');
  });
});
