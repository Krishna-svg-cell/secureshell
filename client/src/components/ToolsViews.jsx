// Generator, Analyzer and Security Report views.
import { useMemo, useState } from 'react';
import { useSession } from '../session.jsx';
import { analyzePassword } from '../lib/analyzer.js';
import { generatePassword, DEFAULT_OPTIONS } from '../lib/generator.js';
import { sha1Hex } from '../lib/crypto.js';
import { findReused, daysSince } from '../lib/vault.js';
import { PasswordInput, StrengthMeter, Spinner } from './ui.jsx';
import { Copy, Refresh, Check, X, Alert, Shield, Edit } from './Icons.jsx';

export function GeneratorView() {
  const { copy } = useSession();
  const [opts, setOpts] = useState(DEFAULT_OPTIONS);
  const [pw, setPw] = useState(() => generatePassword(DEFAULT_OPTIONS));
  const update = changes => { const next = { ...opts, ...changes }; setOpts(next); setPw(generatePassword(next)); };
  const toggles = [['lower', 'Lowercase (a–z)'], ['upper', 'Uppercase (A–Z)'], ['digits', 'Digits (0–9)'], ['symbols', 'Symbols (!@#…)'], ['excludeAmbiguous', 'Exclude look-alikes (l, 1, O, 0)']];
  return (
    <div className="view">
      <div className="view-head"><div><h1>Password Generator</h1><p className="dim">Generated in your browser with <span className="mono">crypto.getRandomValues</span>. Nothing is sent anywhere.</p></div></div>
      <div className="grid-tools">
        <section className="panel">
          <div className="gen-output mono" aria-live="polite">{pw}</div>
          <div className="row gap">
            <button className="btn primary" onClick={() => copy(pw, 'Password copied')}><Copy size={16} /> Copy</button>
            <button className="btn" onClick={() => setPw(generatePassword(opts))}><Refresh size={16} /> Regenerate</button>
          </div>
          <StrengthMeter password={pw} />
        </section>
        <section className="panel">
          <h3>Options</h3>
          <label className="field"><span className="field-label">Length: <b className="mono">{opts.length}</b></span>
            <input type="range" min="8" max="64" value={opts.length} onChange={e => update({ length: Number(e.target.value) })} />
          </label>
          {toggles.map(([k, label]) => (
            <label key={k} className="switch-row">
              <span>{label}</span>
              <input type="checkbox" className="switch" checked={opts[k]} onChange={e => update({ [k]: e.target.checked })} />
            </label>
          ))}
        </section>
      </div>
    </div>
  );
}

export function AnalyzerView() {
  const [pw, setPw] = useState('');
  const [breach, setBreach] = useState(null);
  const a = analyzePassword(pw);

  async function checkBreach() {
    setBreach({ loading: true });
    try {
      // k-anonymity: only the first 5 hex characters of the SHA-1 hash leave the browser
      const hash = await sha1Hex(pw);
      const res = await fetch(`https://api.pwnedpasswords.com/range/${hash.slice(0, 5)}`, { headers: { 'Add-Padding': 'true' } });
      if (!res.ok) throw new Error();
      const line = (await res.text()).split('\n').find(l => l.startsWith(hash.slice(5)));
      setBreach({ count: line ? parseInt(line.split(':')[1], 10) : 0 });
    } catch { setBreach({ error: 'Could not reach the breach database. Check your internet connection.' }); }
  }

  const cells = a.empty ? [] : [
    ['Strength', `${a.score}%`, a.label, a.tone],
    ['Entropy', `${a.entropy} bits`, `Character set of ${a.charset}`],
    ['Crack time (slow hash)', a.crack.offlineSlow, 'Offline attack, 10,000 guesses/s'],
    ['Crack time (GPU farm)', a.crack.offlineFast, '10 billion guesses/s'],
    ['Online attack', a.crack.online, 'Throttled, 100 guesses/hour'],
    ['Character variety', `${a.variety.length} of 4`, a.variety.join(', ') || '—'],
    ['Repeated runs', a.repeats ? `${a.repeats} found` : 'None', 'e.g. "aaa", "111"', a.repeats ? 'amber' : null],
    ['Sequences', a.sequences ? `${a.sequences} found` : 'None', 'e.g. "abc", "qwerty"', a.sequences ? 'amber' : null],
  ];

  return (
    <div className="view">
      <div className="view-head"><div><h1>Password Analyzer</h1><p className="dim">Analysed locally. The password you type here is never saved or sent.</p></div></div>
      <section className="panel">
        <label className="field"><span className="field-label">Password to test</span>
          <PasswordInput value={pw} onChange={v => { setPw(v); setBreach(null); }} autoComplete="off" autoFocus />
        </label>
        <StrengthMeter password={pw} />
      </section>
      {!a.empty && (
        <>
          <div className="metric-grid">
            {cells.map(([k, v, sub, tone]) => (
              <div key={k} className="metric"><div className="metric-k">{k}</div><div className={`metric-v ${tone ? `tone-text-${tone}` : ''}`}>{v}</div><div className="metric-sub">{sub}</div></div>
            ))}
          </div>
          <div className="grid-tools">
            <section className="panel">
              <h3>Checklist</h3>
              <ul className="checklist">{a.feedback.map(f => <li key={f.text} className={f.ok ? 'ok' : 'bad'}>{f.ok ? <Check size={15} /> : <X size={15} />} {f.text}</li>)}</ul>
            </section>
            <section className="panel">
              <h3>Breach check</h3>
              <p className="dim small">Checks the HaveIBeenPwned database using k-anonymity: only the first 5 characters of the password's SHA-1 hash are sent, never the password.</p>
              <button className="btn" onClick={checkBreach} disabled={breach?.loading}>{breach?.loading ? <><Spinner /> Checking…</> : <><Shield size={16} /> Check if leaked</>}</button>
              {breach && !breach.loading && (
                breach.error ? <div className="form-error">{breach.error}</div>
                  : breach.count ? <div className="callout red"><Alert size={16} /> Found in <b>{breach.count.toLocaleString()}</b> data breaches. Do not use it.</div>
                  : <div className="callout green"><Check size={16} /> Not found in any known breach.</div>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}

export function ReportView({ onEdit }) {
  const { entries } = useSession();
  const r = useMemo(() => {
    const logins = entries.filter(e => e.type === 'login' && e.password);
    const analysed = logins.map(e => ({ e, a: analyzePassword(e.password, [e.username, e.title]) }));
    const weak = analysed.filter(x => x.a.weak).sort((x, y) => x.a.score - y.a.score);
    const reused = findReused(entries);
    const old = logins.filter(e => daysSince(e.passwordUpdatedAt || e.createdAt) >= 180);
    const avg = analysed.length ? Math.round(analysed.reduce((t, x) => t + x.a.score, 0) / analysed.length) : 0;
    // health score: start from average strength, subtract for problems
    const problems = new Set([...weak.map(x => x.e.id), ...reused.flat().map(e => e.id), ...old.map(e => e.id)]).size;
    const health = logins.length ? Math.max(0, Math.round(avg - (problems / logins.length) * 40)) : 100;
    return { logins, weak, reused, old, avg, health };
  }, [entries]);

  const tone = r.health >= 75 ? 'green' : r.health >= 50 ? 'amber' : 'red';
  const Row = ({ e, right }) => (
    <li className="report-row">
      <div><b>{e.title}</b><div className="mono faint small">{e.username || '—'}</div></div>
      <div className="row gap">{right}<button className="btn sm" onClick={() => onEdit(e)}><Edit size={14} /> Fix</button></div>
    </li>
  );

  return (
    <div className="view">
      <div className="view-head"><div><h1>Security Report</h1><p className="dim">Calculated in your browser from {r.logins.length} saved login{r.logins.length === 1 ? '' : 's'}.</p></div></div>
      <div className="stats">
        <div className="stat"><div className={`stat-num tone-text-${tone}`}>{r.health}</div><div className="stat-label">Vault health</div></div>
        <div className="stat"><div className={`stat-num ${r.weak.length ? 'red' : 'green'}`}>{r.weak.length}</div><div className="stat-label">Weak</div></div>
        <div className="stat"><div className={`stat-num ${r.reused.length ? 'amber' : 'green'}`}>{r.reused.reduce((t, g) => t + g.length, 0)}</div><div className="stat-label">Reused</div></div>
        <div className="stat"><div className={`stat-num ${r.old.length ? 'amber' : 'green'}`}>{r.old.length}</div><div className="stat-label">Older than 180 days</div></div>
      </div>
      {r.logins.length === 0 && <div className="empty"><p className="dim">Add some logins to see your security report.</p></div>}
      {r.weak.length > 0 && <section className="panel"><h3>Weak passwords</h3><ul className="report-list">{r.weak.map(({ e, a }) => <Row key={e.id} e={e} right={<span className={`badge tone-text-${a.tone}`}>{a.label}</span>} />)}</ul></section>}
      {r.reused.length > 0 && <section className="panel"><h3>Reused passwords</h3><p className="dim small">If one of these sites is breached, attackers can get into the others.</p>
        {r.reused.map((g, i) => <div key={i} className="reuse-group"><div className="small faint">Shared by {g.length} entries</div><ul className="report-list">{g.map(e => <Row key={e.id} e={e} />)}</ul></div>)}</section>}
      {r.old.length > 0 && <section className="panel"><h3>Old passwords</h3><ul className="report-list">{r.old.map(e => <Row key={e.id} e={e} right={<span className="badge amber">{daysSince(e.passwordUpdatedAt || e.createdAt)} days</span>} />)}</ul></section>}
      {r.logins.length > 0 && !r.weak.length && !r.reused.length && !r.old.length && <div className="callout green"><Check size={16} /> No weak, reused or old passwords. Nice work.</div>}
    </div>
  );
}
