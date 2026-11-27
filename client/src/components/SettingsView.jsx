import { useEffect, useState } from 'react';
import { useSession } from '../session.jsx';
import { api } from '../lib/api.js';
import { analyzePassword } from '../lib/analyzer.js';
import { deriveFromPassword } from '../lib/crypto.js';
import { Field, PasswordInput, StrengthMeter, Confirm, Spinner, timeAgo } from './ui.jsx';
import { Download, Check } from './Icons.jsx';

const THEMES = [
  { id: 'dark', name: 'Dark', swatch: '#5eead4' },
  { id: 'amoled', name: 'AMOLED', swatch: '#000000' },
  { id: 'blue', name: 'Blue', swatch: '#38bdf8' },
  { id: 'purple', name: 'Purple', swatch: '#c084fc' },
  { id: 'emerald', name: 'Emerald', swatch: '#34d399' },
];

function deviceLabel(ua = '') {
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'Unknown OS';
  const br = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  return `${br} on ${os}`;
}

function ChangePassword() {
  const { changePassword, notify, profile } = useSession();
  const [f, setF] = useState({ current: '', next: '', confirm: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = k => v => setF(s => ({ ...s, [k]: v }));
  async function submit(e) {
    e.preventDefault();
    if (f.next.length < 10 || analyzePassword(f.next, [profile.username]).weak) return setError('Choose a stronger new master password (10+ characters).');
    if (f.next !== f.confirm) return setError('The new passwords do not match.');
    if (f.next === f.current) return setError('The new password must be different.');
    setBusy(true); setError('');
    try { await changePassword(f.current, f.next); setF({ current: '', next: '', confirm: '' }); notify('Master password changed', 'ok'); }
    catch (err) { setError(err.message); }
    setBusy(false);
  }
  return (
    <form onSubmit={submit} className="stack">
      <p className="dim small">Your entries are encrypted with a separate vault key, so changing the master password only re-wraps that key. Your recovery key keeps working.</p>
      <Field label="Current master password"><PasswordInput value={f.current} onChange={set('current')} /></Field>
      <div className="grid2">
        <Field label="New master password"><PasswordInput value={f.next} onChange={set('next')} autoComplete="new-password" /></Field>
        <Field label="Confirm new password"><PasswordInput value={f.confirm} onChange={set('confirm')} autoComplete="new-password" /></Field>
      </div>
      <StrengthMeter password={f.next} context={[profile.username]} />
      {error && <div className="form-error">{error}</div>}
      <div><button className="btn primary" disabled={busy || !f.current || !f.next}>{busy ? <><Spinner /> Re-encrypting key…</> : 'Change master password'}</button></div>
    </form>
  );
}

function DeleteAccount() {
  const { profile, logout } = useSession();
  const [pw, setPw] = useState('');
  const [ask, setAsk] = useState(false);
  const [error, setError] = useState('');
  return (
    <div className="stack">
      <p className="dim small">Permanently deletes your account and every entry from the server. This cannot be undone.</p>
      <Field label="Master password"><PasswordInput value={pw} onChange={setPw} /></Field>
      {error && <div className="form-error">{error}</div>}
      <div><button className="btn danger" disabled={!pw} onClick={() => setAsk(true)}>Delete my account</button></div>
      {ask && <Confirm title="Delete account permanently?" danger confirmLabel="Delete everything"
        message={`All entries for @${profile.username} will be erased from the database.`}
        onCancel={() => setAsk(false)}
        onConfirm={async () => {
          try {
            const { authHash } = await deriveFromPassword(pw, profile.kdf.salt, profile.kdf.iterations);
            await api.del('/api/account', { authHash });
            await logout();
          } catch (e) { setError(e.message); setAsk(false); }
        }} />}
    </div>
  );
}

export default function SettingsView() {
  const { profile, entries, updateSettings, notify } = useSession();
  const [activity, setActivity] = useState(null);
  const s = profile.settings || {};
  useEffect(() => { api.get('/api/account/activity').then(setActivity).catch(() => setActivity([])); }, []);

  async function save(changes) {
    try { await updateSettings(changes); notify('Settings saved', 'ok'); } catch (e) { notify(e.message, 'warn'); }
  }
  async function backup() {
    try {
      const data = await api.get('/api/account/backup');
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      const a = Object.assign(document.createElement('a'), { href: url, download: `securespace-backup-${profile.username}-${new Date().toISOString().slice(0, 10)}.json` });
      a.click(); URL.revokeObjectURL(url);
      notify('Encrypted backup downloaded', 'ok');
    } catch (e) { notify(e.message, 'warn'); }
  }

  return (
    <div className="view">
      <div className="view-head"><div><h1>Settings</h1><p className="dim">Account, security and appearance.</p></div></div>

      <section className="panel">
        <h3>Account</h3>
        <dl className="kv">
          <dt>Name</dt><dd>{profile.displayName}</dd>
          <dt>Username</dt><dd className="mono">@{profile.username}</dd>
          <dt>Member since</dt><dd>{new Date(profile.createdAt).toLocaleDateString()}</dd>
          <dt>Entries</dt><dd>{entries.length}</dd>
          <dt>Encryption</dt><dd className="small">AES-256-GCM · key from PBKDF2-SHA256 ({profile.kdf.iterations.toLocaleString()} rounds) + HKDF</dd>
        </dl>
      </section>

      <section className="panel">
        <h3>Appearance</h3>
        <div className="themes">
          {THEMES.map(t => (
            <button key={t.id} className={`theme-swatch ${s.theme === t.id ? 'on' : ''}`} onClick={() => save({ theme: t.id })} aria-label={t.name}>
              <span style={{ background: t.swatch }}>{s.theme === t.id && <Check size={14} />}</span>{t.name}
            </button>
          ))}
        </div>
      </section>

      <section className="panel">
        <h3>Auto-lock</h3>
        <div className="row gap wrap">
          <span className="dim">Lock the vault after</span>
          <select className="input narrow" value={s.autoLockMinutes || 5} onChange={e => save({ autoLockMinutes: Number(e.target.value) })}>
            {[1, 5, 15, 30, 60].map(m => <option key={m} value={m}>{m} minute{m > 1 ? 's' : ''}</option>)}
          </select>
          <span className="dim">of inactivity</span>
        </div>
      </section>

      <section className="panel"><h3>Change master password</h3><ChangePassword /></section>

      <section className="panel">
        <h3>Encrypted backup</h3>
        <p className="dim small">Downloads your vault exactly as the server stores it: encrypted. It can only be read with your master password.</p>
        <button className="btn" onClick={backup}><Download size={16} /> Download backup (.json)</button>
      </section>

      <section className="panel">
        <h3>Recent activity</h3>
        {!activity ? <Spinner /> : activity.length === 0 ? <p className="dim">No activity yet.</p> : (
          <ul className="activity">
            {activity.map((a, i) => (
              <li key={i}><span className={a.event.startsWith('Failed') ? 'red' : ''}>{a.event}</span><span className="faint small">{deviceLabel(a.userAgent)}</span><span className="faint small mono">{timeAgo(a.at)}</span></li>
            ))}
          </ul>
        )}
      </section>

      <section className="panel danger-zone"><h3>Danger zone</h3><DeleteAccount /></section>
    </div>
  );
}
