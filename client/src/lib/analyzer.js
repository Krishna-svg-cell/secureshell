// Password strength analysis – ported from the original SecureSpace analyzer.
// Estimates entropy from the character set, then subtracts for repeats,
// keyboard/alphabet sequences, common leaked passwords and reuse of the
// site name or username.

const COMMON_PASSWORDS = new Set([
  '123456', 'password', '123456789', '12345678', '12345', '1234567', '1234567890', 'qwerty', 'abc123',
  '111111', '123123', 'letmein', 'welcome', 'admin', 'iloveyou', 'monkey', 'dragon', 'football', 'master',
  'password1', '1q2w3e4r', 'sunshine', 'princess', 'login', 'solo', 'passw0rd', 'starwars', 'freedom',
  'whatever', 'trustno1', 'ninja', 'azerty', '000000', '666666', '121212', 'qazwsx', 'zaq12wsx', '987654321',
  '1qaz2wsx', 'password123', 'charlie', 'donald', 'hunter2', 'superman', 'batman', 'michael', 'jennifer',
  'jordan', 'hannah', 'maggie', 'summer', 'tigger', 'shadow', 'matrix', 'asdfgh', 'asdf1234', 'p@ssw0rd',
  'letmein1', 'changeme', 'default', 'secret', 'test123', 'welcome1', 'google', 'apple123', 'admin123',
  'administrator', 'root', 'toor', 'guest', 'user', '1234', '12345678910', 'qwertyuiop', '1q2w3e', 'zxcvbnm',
  'iloveyou1', 'cheese', 'football1', 'baseball', 'basketball', 'liverpool', 'chelsea', 'arsenal', 'abcd1234',
]);
const SEQ_SOURCES = ['abcdefghijklmnopqrstuvwxyz', '0123456789', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm'];

export const LEVELS = [
  { max: 28, label: 'Very Weak', tone: 'red' },
  { max: 40, label: 'Weak', tone: 'orange' },
  { max: 60, label: 'Fair', tone: 'amber' },
  { max: 80, label: 'Strong', tone: 'cyan' },
  { max: Infinity, label: 'Very Strong', tone: 'green' },
];

export function formatDuration(seconds) {
  if (seconds < 1) return 'instantly';
  const units = [['century', 3153600000], ['year', 31536000], ['month', 2592000], ['day', 86400], ['hour', 3600], ['minute', 60], ['second', 1]];
  for (const [name, secs] of units) {
    if (seconds >= secs) {
      const val = seconds / secs;
      if (name === 'century' && val > 1e6) return 'millions of centuries';
      const rounded = val >= 100 ? Math.round(val).toLocaleString('en-US') : val.toFixed(1);
      const singular = rounded === '1.0';
      return `${rounded} ${name === 'century' ? (singular ? 'century' : 'centuries') : name + (singular ? '' : 's')}`;
    }
  }
  return 'instantly';
}

export function analyzePassword(pw, context = []) {
  if (!pw) return { empty: true, length: 0, entropy: 0, score: 0, label: '—', tone: 'faint', feedback: [], variety: [] };

  const hasLower = /[a-z]/.test(pw);
  const hasUpper = /[A-Z]/.test(pw);
  const hasDigit = /[0-9]/.test(pw);
  const hasSymbol = /[^a-zA-Z0-9]/.test(pw);
  let charset = (hasLower ? 26 : 0) + (hasUpper ? 26 : 0) + (hasDigit ? 10 : 0) + (hasSymbol ? 33 : 0) || 1;

  let entropy = pw.length * Math.log2(charset);

  const repeats = pw.match(/(.)\1{2,}/g) || [];
  entropy -= repeats.length * 6;

  const lower = pw.toLowerCase();
  let sequences = 0;
  for (const src of SEQ_SOURCES) {
    for (let i = 0; i <= src.length - 3; i++) {
      const fwd = src.slice(i, i + 3);
      if (lower.includes(fwd)) sequences++;
      if (lower.includes([...fwd].reverse().join(''))) sequences++;
    }
  }
  entropy -= sequences * 5;

  let common = COMMON_PASSWORDS.has(lower);
  if (!common) for (const cp of COMMON_PASSWORDS) if (cp.length >= 5 && lower.includes(cp)) { common = true; break; }
  if (common) entropy = Math.min(entropy, 12);

  const contextMatch = context.some(c => c && c.length >= 3 && lower.includes(String(c).toLowerCase()));
  if (contextMatch) entropy -= 12;

  entropy = Math.max(0, entropy);
  const level = common ? LEVELS[0] : LEVELS.find(l => entropy < l.max);
  const score = Math.round(Math.min(100, (entropy / 85) * 100));

  const guesses = 2 ** entropy / 2;
  const crack = {
    online: formatDuration(guesses / (100 / 3600)),   // throttled online attack, 100 guesses/hour
    offlineSlow: formatDuration(guesses / 1e4),       // offline, slow hash (10k/s)
    offlineFast: formatDuration(guesses / 1e10),      // offline, GPU farm (10 billion/s)
  };

  const variety = [hasLower && 'Lowercase', hasUpper && 'Uppercase', hasDigit && 'Digits', hasSymbol && 'Symbols'].filter(Boolean);

  const feedback = [];
  feedback.push(pw.length < 12
    ? { ok: false, text: `Use at least 12 characters — currently ${pw.length}.` }
    : { ok: true, text: 'Meets the recommended 12-character minimum.' });
  if (!(hasLower && hasUpper)) feedback.push({ ok: false, text: 'Mix uppercase and lowercase letters.' });
  if (!hasDigit) feedback.push({ ok: false, text: 'Add at least one number.' });
  if (!hasSymbol) feedback.push({ ok: false, text: 'Add at least one symbol (e.g. ! # % @).' });
  if (repeats.length) feedback.push({ ok: false, text: 'Avoid repeating the same character three or more times.' });
  if (sequences) feedback.push({ ok: false, text: 'Avoid sequences like "abc", "123" or "qwerty".' });
  if (common) feedback.push({ ok: false, text: 'This password (or a close variant) is on common leaked-password lists.' });
  if (contextMatch) feedback.push({ ok: false, text: 'Avoid using the site name or username inside the password.' });
  if (feedback.every(f => f.ok)) feedback.push({ ok: true, text: 'No common weaknesses detected.' });

  return {
    empty: false, length: pw.length, entropy: Math.round(entropy), score, label: level.label, tone: level.tone,
    charset, variety, repeats: repeats.length, sequences, common, contextMatch, crack, feedback,
    weak: common || entropy < 40,
  };
}
