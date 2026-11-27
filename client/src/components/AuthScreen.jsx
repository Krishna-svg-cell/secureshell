import { useState } from 'react';
import { useSession } from '../session.jsx';
import { analyzePassword } from '../lib/analyzer.js';
import { Field, PasswordInput, StrengthMeter, Spinner } from './ui.jsx';
import { Shield, Copy, Download, Alert, Lock } from './Icons.jsx';

function Brand() {
  return (
    <div className="auth-brand">
      <div className="brand-mark"><Shield size={22} /></div>
      <div>
        <div className="brand-name">SecureSpace</div>
        <div className="brand-sub">ENCRYPTED VAULT</div>
      </div>
    </div>
  );
}

function ErrorLine({ error }) {
  return error ? <div className="form-error" role="alert"><Alert size={15} /> {error}</div> : null;
}

function LoginForm({ go }) {
  const { login } = useSession();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(e) {
    e.preventDefault();
    setError(''); setBusy(true);
    try { await login(username.trim(), password); }
    catch (err) { setError(err.name === 'OperationError' ? 'Could not decrypt the vault with this password' : err.message); setBusy(false); }
  }
  return (
    <form onSubmit={submit} className="auth-form">
      <h1>Welcome back</h1>
      <p className="dim">Your master password is turned into a key in this browser. The server never sees it.</p>
      <Field label="Username"><input className="input" value={username} onChange={e => setUsername(e.target.value)} autoFocus autoComplete="username" required /></Field>
      <Field label="Master password"><PasswordInput value={password} onChange={setPassword} /></Field>
      <ErrorLine error={error} />
      <button className="btn primary block" disabled={busy || !username || !password}>{busy ? <><Spinner /> Deriving key…</> : <><Lock size={16} /> Unlock vault</>}</button>
      <div className="auth-links">
        <button type="button" className="link" onClick={() => go('register')}>Create an account</button>
        <button type="button" className="link" onClick={() => go('recover')}>Forgot master password?</button>
      </div>
    </form>
  );
}

function RegisterForm({ go, onCreated }) {
  const { register } = useSession();
  const [form, setForm] = useState({ displayName: '', username: '', password: '', confirm: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = k => e => setForm(f => ({ ...f, [k]: typeof e === 'string' ? e : e.target.value }));
  const strength = analyzePassword(form.password, [form.username, form.displayName]);

  async function submit(e) {
    e.preventDefault();
    if (form.password.length < 10) return setError('Use at least 10 characters for your master password.');
    if (strength.weak) return setError('That master password is too weak. It protects everything, so make it strong.');
    if (form.password !== form.confirm) return setError('The two passwords do not match.');
    setError(''); setBusy(true);
    try { onCreated(await register({ username: form.username.trim(), displayName: form.displayName.trim(), password: form.password })); }
    catch (err) { setError(err.message); setBusy(false); }
  }
  return (
    <form onSubmit={submit} className="auth-form">
      <h1>Create your vault</h1>
      <p className="dim">Choose a strong master password. Nobody, including the server, can reset it for you without your recovery key.</p>
      <Field label="Your name"><input className="input" value={form.displayName} onChange={set('displayName')} autoFocus required maxLength={60} /></Field>
      <Field label="Username" hint="3–32 letters, numbers, dots, dashes or underscores"><input className="input" value={form.username} onChange={set('username')} autoComplete="username" required pattern="[a-zA-Z0-9_.\-]{3,32}" /></Field>
      <Field label="Master password"><PasswordInput value={form.password} onChange={set('password')} autoComplete="new-password" /></Field>
      <StrengthMeter password={form.password} context={[form.username, form.displayName]} />
      <Field label="Confirm master password"><PasswordInput value={form.confirm} onChange={set('confirm')} autoComplete="new-password" /></Field>
      <ErrorLine error={error} />
      <button className="btn primary block" disabled={busy}>{busy ? <><Spinner /> Creating encrypted vault…</> : 'Create account'}</button>
      <div className="auth-links"><span className="dim">Already have an account?</span><button type="button" className="link" onClick={() => go('login')}>Sign in</button></div>
    </form>
  );
}

function RecoveryKeyPanel({ created, onDone }) {
  const { copy, openVault } = useSession();
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  function download() {
    const text = `SecureSpace recovery key\nUsername: ${created.profile.username}\nCreated: ${new Date().toLocaleString()}\n\n${created.recoveryKey}\n\nKeep this somewhere safe and offline. It can reset your master password.\n`;
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: `securespace-recovery-${created.profile.username}.txt` });
    a.click(); URL.revokeObjectURL(url);
  }
  return (
    <div className="auth-form">
      <h1>Save your recovery key</h1>
      <p className="dim">This is the only way back in if you forget your master password. It is shown <b>once</b> and is not stored anywhere in readable form.</p>
      <div className="recovery-key mono">{created.recoveryKey}</div>
      <div className="row gap">
        <button type="button" className="btn" onClick={() => copy(created.recoveryKey, 'Recovery key copied')}><Copy size={16} /> Copy</button>
        <button type="button" className="btn" onClick={download}><Download size={16} /> Download .txt</button>
      </div>
      <label className="check"><input type="checkbox" checked={saved} onChange={e => setSaved(e.target.checked)} /> I have saved my recovery key somewhere safe</label>
      <button className="btn primary block" disabled={!saved || busy} onClick={async () => { setBusy(true); await openVault(created.profile, created.vaultKey); onDone?.(); }}>Continue to my vault</button>
    </div>
  );
}

function RecoverForm({ go }) {
  const { resetWithRecovery, notify } = useSession();
  const [f, setF] = useState({ username: '', recoveryKey: '', password: '', confirm: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = k => e => setF(s => ({ ...s, [k]: typeof e === 'string' ? e : e.target.value }));
  async function submit(e) {
    e.preventDefault();
    if (analyzePassword(f.password, [f.username]).weak || f.password.length < 10) return setError('Choose a stronger new master password (10+ characters).');
    if (f.password !== f.confirm) return setError('The two passwords do not match.');
    setError(''); setBusy(true);
    try { await resetWithRecovery(f.username.trim(), f.recoveryKey, f.password); notify('Master password reset', 'ok'); }
    catch (err) { setError(err.message); setBusy(false); }
  }
  return (
    <form onSubmit={submit} className="auth-form">
      <h1>Reset master password</h1>
      <p className="dim">Enter the recovery key you saved when you created the account. Your entries stay intact.</p>
      <Field label="Username"><input className="input" value={f.username} onChange={set('username')} autoFocus required autoComplete="username" /></Field>
      <Field label="Recovery key"><input className="input mono" value={f.recoveryKey} onChange={set('recoveryKey')} placeholder="XXXXX-XXXXX-XXXXX-XXXXX-XXXXX" required spellCheck="false" /></Field>
      <Field label="New master password"><PasswordInput value={f.password} onChange={set('password')} autoComplete="new-password" /></Field>
      <StrengthMeter password={f.password} context={[f.username]} />
      <Field label="Confirm new master password"><PasswordInput value={f.confirm} onChange={set('confirm')} autoComplete="new-password" /></Field>
      <ErrorLine error={error} />
      <button className="btn primary block" disabled={busy}>{busy ? <><Spinner /> Resetting…</> : 'Reset and unlock'}</button>
      <div className="auth-links"><button type="button" className="link" onClick={() => go('login')}>Back to sign in</button></div>
    </form>
  );
}

export default function AuthScreen() {
  const [mode, setMode] = useState('login');
  const [created, setCreated] = useState(null);
  return (
    <div className="auth-page">
      <div className="auth-card">
        <Brand />
        {created ? <RecoveryKeyPanel created={created} />
          : mode === 'register' ? <RegisterForm go={setMode} onCreated={setCreated} />
          : mode === 'recover' ? <RecoverForm go={setMode} />
          : <LoginForm go={setMode} />}
        <div className="auth-foot mono">AES-256-GCM · PBKDF2-SHA256 · zero-knowledge</div>
      </div>
    </div>
  );
}

export function UnlockScreen() {
  const { profile, unlock, logout } = useSession();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(e) {
    e.preventDefault();
    setError(''); setBusy(true);
    try { await unlock(password); } catch (err) { setError(err.message); setBusy(false); setPassword(''); }
  }
  return (
    <div className="auth-page">
      <form className="auth-card" onSubmit={submit}>
        <Brand />
        <div className="auth-form">
          <div className="lock-badge"><Lock size={26} /></div>
          <h1>Vault locked</h1>
          <p className="dim">Signed in as <b>{profile.displayName}</b> (@{profile.username}). Enter your master password to decrypt your vault.</p>
          <Field label="Master password"><PasswordInput value={password} onChange={setPassword} autoFocus /></Field>
          <ErrorLine error={error} />
          <button className="btn primary block" disabled={busy || !password}>{busy ? <><Spinner /> Unlocking…</> : 'Unlock'}</button>
          <div className="auth-links"><button type="button" className="link" onClick={logout}>Sign out</button></div>
        </div>
      </form>
    </div>
  );
}
