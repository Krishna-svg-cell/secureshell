import { useState } from 'react';
import { useSession } from '../session.jsx';
import { CATEGORIES, createEntry, updateEntry } from '../lib/vault.js';
import { generatePassword, DEFAULT_OPTIONS } from '../lib/generator.js';
import { Modal, Field, PasswordInput, StrengthMeter, Spinner } from './ui.jsx';
import { Key, Note, Refresh } from './Icons.jsx';

const EMPTY = { type: 'login', title: '', username: '', password: '', url: '', category: 'Personal', tags: [], notes: '', favorite: false };

export default function EntryModal({ entry, onClose }) {
  const { getVaultKey, setEntries, entries, notify } = useSession();
  const editing = Boolean(entry?.id);
  const [f, setF] = useState(() => ({ ...EMPTY, ...entry, tags: (entry?.tags || []).join(', ') }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = k => e => setF(s => ({ ...s, [k]: typeof e === 'string' ? e : e.target.value }));
  const duplicate = f.title.trim() && entries.some(e => e.id !== entry?.id && e.title.trim().toLowerCase() === f.title.trim().toLowerCase());
  let host = '';
  try { host = f.url ? new URL(f.url.includes('://') ? f.url : `https://${f.url}`).hostname.replace(/^www\./, '').split('.')[0] : ''; } catch { /* ignore */ }

  async function save(e) {
    e.preventDefault();
    if (!f.title.trim()) return setError('Give the entry a title.');
    setBusy(true); setError('');
    const data = {
      ...entry,
      type: f.type,
      title: f.title.trim(),
      username: f.type === 'login' ? f.username.trim() : '',
      password: f.type === 'login' ? f.password : '',
      url: f.type === 'login' ? f.url.trim() : '',
      category: f.category,
      tags: f.tags.split(',').map(t => t.trim()).filter(Boolean).slice(0, 10),
      notes: f.notes,
      favorite: Boolean(f.favorite),
      // password age only resets when the password actually changes
      passwordUpdatedAt: !editing || f.password !== entry.password ? Date.now() : (entry.passwordUpdatedAt || entry.createdAt),
    };
    try {
      const key = getVaultKey();
      if (editing) {
        const saved = await updateEntry(key, data);
        setEntries(list => list.map(x => (x.id === saved.id ? saved : x)));
      } else {
        const saved = await createEntry(key, data);
        setEntries(list => [...list, saved]);
      }
      notify(editing ? 'Changes encrypted and saved' : 'Entry encrypted and saved', 'ok');
      onClose();
    } catch (err) { setError(err.message); setBusy(false); }
  }

  return (
    <Modal title={editing ? 'Edit entry' : 'New entry'} onClose={onClose} wide>
      <form onSubmit={save} className="stack">
        <div className="segmented">
          <button type="button" className={f.type === 'login' ? 'on' : ''} onClick={() => setF(s => ({ ...s, type: 'login' }))}><Key size={15} /> Login</button>
          <button type="button" className={f.type === 'note' ? 'on' : ''} onClick={() => setF(s => ({ ...s, type: 'note' }))}><Note size={15} /> Secure note</button>
        </div>
        <div className="grid2">
          <Field label="Title" warn hint={duplicate ? 'Another entry already has this title.' : null}><input className="input" value={f.title} onChange={set('title')} autoFocus maxLength={100} placeholder="e.g. GitHub" /></Field>
          <Field label="Category"><select className="input" value={f.category} onChange={set('category')}>{CATEGORIES.map(c => <option key={c}>{c}</option>)}</select></Field>
        </div>
        {f.type === 'login' && (
          <>
            <div className="grid2">
              <Field label="Username / email"><input className="input" value={f.username} onChange={set('username')} autoComplete="off" /></Field>
              <Field label="Website"><input className="input" value={f.url} onChange={set('url')} placeholder="https://" autoComplete="off" /></Field>
            </div>
            <Field label="Password">
              <div className="row gap">
                <div className="grow"><PasswordInput value={f.password} onChange={set('password')} autoComplete="new-password" /></div>
                <button type="button" className="btn" onClick={() => setF(s => ({ ...s, password: generatePassword(DEFAULT_OPTIONS) }))}><Refresh size={15} /> Generate</button>
              </div>
            </Field>
            <StrengthMeter password={f.password} context={[f.username, host, f.title]} />
          </>
        )}
        <Field label="Tags" hint="Separate with commas"><input className="input" value={f.tags} onChange={set('tags')} placeholder="work, important" /></Field>
        <Field label="Notes"><textarea className="input" rows={f.type === 'note' ? 7 : 3} value={f.notes} onChange={set('notes')} maxLength={5000} /></Field>
        <label className="check"><input type="checkbox" checked={f.favorite} onChange={e => setF(s => ({ ...s, favorite: e.target.checked }))} /> Pin to favourites</label>
        {error && <div className="form-error" role="alert">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy}>{busy ? <><Spinner /> Encrypting…</> : 'Save entry'}</button>
        </div>
      </form>
    </Modal>
  );
}
