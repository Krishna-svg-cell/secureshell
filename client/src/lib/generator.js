// Cryptographically secure password generator.
// Uses crypto.getRandomValues with rejection sampling, so every character
// in the alphabet is exactly equally likely (no modulo bias).

const SETS = {
  lower: ['abcdefghjkmnpqrstuvwxyz', 'ilo'],
  upper: ['ABCDEFGHJKMNPQRSTUVWXYZ', 'ILO'],
  digits: ['23456789', '01'],
  symbols: ['!@#$%^&*()-_=+[]{}<>?', ''],
};

export const DEFAULT_OPTIONS = { length: 20, lower: true, upper: true, digits: true, symbols: true, excludeAmbiguous: true };

function randomIndex(n) {
  const max = Math.floor(0x100000000 / n) * n;
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0] < max) return buf[0] % n;
  }
}

export function generatePassword(opts = DEFAULT_OPTIONS) {
  const groups = Object.keys(SETS).filter(k => opts[k]).map(k => SETS[k][0] + (opts.excludeAmbiguous ? '' : SETS[k][1]));
  if (!groups.length) groups.push(SETS.lower[0]);
  const all = groups.join('');
  const len = Math.max(groups.length, opts.length);

  // Guarantee at least one character from each chosen group, then fill the rest.
  const chars = groups.map(g => g[randomIndex(g.length)]);
  while (chars.length < len) chars.push(all[randomIndex(all.length)]);
  // Fisher–Yates shuffle so the guaranteed characters aren't always first
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomIndex(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}
