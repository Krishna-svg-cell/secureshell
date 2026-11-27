import { useMemo, useState } from 'react';
import { useSession } from '../session.jsx';
import { analyzePassword } from '../lib/analyzer.js';
import { CATEGORIES, deleteEntry, findReused, updateEntry, daysSince } from '../lib/vault.js';
import { Confirm } from './ui.jsx';
import { Plus, Search, Eye, EyeOff, Copy, Edit, Trash, Star, Link, Note, User } from './Icons.jsx';

const CAT_COLORS = { Personal: '#5eead4', Work: '#60a5fa', Social: '#9b8cff', Banking: '#4ade80', Shopping: '#f5b94d', Entertainment: '#fb7185', Other: '#94a3b8' };
const OLD_DAYS = 180;

function safeUrl(url) {
  if (!url) return null;
  try {
    const u = new URL(url.includes('://') ? url : `https://${url}`);
    return ['http:', 'https:'].includes(u.protocol) ? u.href : null;
  } catch { return null; }
}

function EntryCard({ entry, reused, onEdit, onDelete }) {
  const { copy, getVaultKey, setEntries, notify } = useSession();
  const [show, setShow] = useState(false);
  const isLogin = entry.type === 'login';
  const a = isLogin && entry.password ? analyzePassword(entry.password, [entry.username, entry.title]) : null;
  const age = daysSince(entry.passwordUpdatedAt || entry.createdAt);
  const href = safeUrl(entry.url);
  const color = CAT_COLORS[entry.category] || CAT_COLORS.Other;

  async function toggleFav() {
    try {
      const saved = await updateEntry(getVaultKey(), { ...entry, favorite: !entry.favorite });
      setEntries(l => l.map(x => (x.id === saved.id ? saved : x)));
    } catch (e) { notify(e.message, 'warn'); }
  }

  return (
    <article className="entry-card">
      <header className="entry-head">
        <div className="entry-avatar" style={{ '--c': color }}>{isLogin ? (entry.title[0] || '?').toUpperCase() : <Note size={18} />}</div>
        <div className="entry-title">
          <h3 title={entry.title}>{entry.title}</h3>
          <div className="entry-sub mono">{isLogin ? (entry.username || '—') : 'Secure note'}</div>
        </div>
        <div className="entry-actions">
          <button className={`icon-btn ${entry.favorite ? 'fav' : ''}`} onClick={toggleFav} aria-label={entry.favorite ? 'Unpin' : 'Pin'}><Star size={16} fill={entry.favorite ? 'currentColor' : 'none'} /></button>
          <button className="icon-btn" onClick={() => onEdit(entry)} aria-label="Edit"><Edit size={16} /></button>
          <button className="icon-btn" onClick={() => onDelete(entry)} aria-label="Delete"><Trash size={16} /></button>
        </div>
      </header>

      {isLogin ? (
        <>
          <div className="secret-row">
            <span className="mono secret">{entry.password ? (show ? entry.password : '•'.repeat(12)) : <span className="faint">no password</span>}</span>
            {entry.password && <>
              <button className="icon-btn ghost" onClick={() => setShow(s => !s)} aria-label={show ? 'Hide' : 'Reveal'}>{show ? <EyeOff size={15} /> : <Eye size={15} />}</button>
              <button className="icon-btn ghost" onClick={() => copy(entry.password, 'Password copied')} aria-label="Copy password"><Copy size={15} /></button>
            </>}
          </div>
          <div className="entry-quick">
            {entry.username && <button className="chip-btn" onClick={() => copy(entry.username, 'Username copied')}><User size={13} /> Copy username</button>}
            {href && <a className="chip-btn" href={href} target="_blank" rel="noopener noreferrer"><Link size={13} /> Open site</a>}
          </div>
        </>
      ) : (
        <p className="note-preview">{entry.notes ? entry.notes.slice(0, 140) + (entry.notes.length > 140 ? '…' : '') : <span className="faint">Empty note</span>}</p>
      )}

      <footer className="entry-foot">
        <span className="tag" style={{ '--c': color }}>{entry.category}</span>
        {(entry.tags || []).slice(0, 3).map(t => <span key={t} className="tag plain">{t}</span>)}
        <span className="grow" />
        {reused && <span className="badge red">Reused</span>}
        {isLogin && entry.password && age >= OLD_DAYS && <span className="badge amber">{age}d old</span>}
        {a && <span className={`badge tone-text-${a.tone}`}>{a.label}</span>}
      </footer>
    </article>
  );
}

export default function VaultView({ onAdd, onEdit }) {
  const { entries, setEntries, notify } = useSession();
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('All');
  const [sort, setSort] = useState('title');
  const [onlyWeak, setOnlyWeak] = useState(false);
  const [toDelete, setToDelete] = useState(null);

  const reusedIds = useMemo(() => new Set(findReused(entries).flat().map(e => e.id)), [entries]);
  const stats = useMemo(() => {
    const logins = entries.filter(e => e.type === 'login' && e.password);
    const scores = logins.map(e => analyzePassword(e.password, [e.username, e.title]));
    return {
      total: entries.length,
      weak: scores.filter(s => s.weak).length,
      reused: reusedIds.size,
      avg: scores.length ? Math.round(scores.reduce((t, s) => t + s.score, 0) / scores.length) : 0,
    };
  }, [entries, reusedIds]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    let list = entries.filter(e =>
      (cat === 'All' || e.category === cat) &&
      (!needle || [e.title, e.username, e.url, e.notes, ...(e.tags || [])].some(v => v && v.toLowerCase().includes(needle))) &&
      (!onlyWeak || (e.type === 'login' && e.password && analyzePassword(e.password, [e.username, e.title]).weak)));
    const by = {
      title: (a, b) => a.title.localeCompare(b.title),
      recent: (a, b) => b.updatedAt - a.updatedAt,
      oldest: (a, b) => (a.passwordUpdatedAt || a.createdAt) - (b.passwordUpdatedAt || b.createdAt),
    }[sort];
    list = [...list].sort((a, b) => (b.favorite - a.favorite) || by(a, b));
    return list;
  }, [entries, q, cat, sort, onlyWeak]);

  return (
    <div className="view">
      <div className="view-head">
        <div>
          <h1>Vault</h1>
          <p className="dim">{entries.length} entr{entries.length === 1 ? 'y' : 'ies'}, each encrypted with AES-256-GCM before it reaches the server.</p>
        </div>
        <button className="btn primary" onClick={onAdd}><Plus size={16} /> Add entry</button>
      </div>

      <div className="stats">
        <div className="stat"><div className="stat-num">{stats.total}</div><div className="stat-label">Total entries</div></div>
        <div className="stat"><div className={`stat-num ${stats.weak ? 'red' : 'green'}`}>{stats.weak}</div><div className="stat-label">Weak passwords</div></div>
        <div className="stat"><div className={`stat-num ${stats.reused ? 'amber' : 'green'}`}>{stats.reused}</div><div className="stat-label">Reused passwords</div></div>
        <div className="stat"><div className="stat-num cyan">{stats.avg}</div><div className="stat-label">Avg. strength score</div></div>
      </div>

      <div className="toolbar">
        <div className="search"><Search size={16} /><input className="input" placeholder="Search title, username, URL, tags…" value={q} onChange={e => setQ(e.target.value)} aria-label="Search entries" /></div>
        <select className="input" value={cat} onChange={e => setCat(e.target.value)} aria-label="Category"><option>All</option>{CATEGORIES.map(c => <option key={c}>{c}</option>)}</select>
        <select className="input" value={sort} onChange={e => setSort(e.target.value)} aria-label="Sort">
          <option value="title">Name A–Z</option><option value="recent">Recently updated</option><option value="oldest">Oldest password</option>
        </select>
        <button className={`btn ${onlyWeak ? 'active' : ''}`} onClick={() => setOnlyWeak(w => !w)}>Weak only</button>
      </div>

      {entries.length === 0 ? (
        <div className="empty">
          <h3>Your vault is empty</h3>
          <p className="dim">Add your first password. It is encrypted in this browser before it is sent to the server.</p>
          <button className="btn primary" onClick={onAdd}><Plus size={16} /> Add your first entry</button>
        </div>
      ) : shown.length === 0 ? (
        <div className="empty"><p className="dim">No entries match these filters.</p></div>
      ) : (
        <div className="entry-grid">
          {shown.map(e => <EntryCard key={e.id} entry={e} reused={reusedIds.has(e.id)} onEdit={onEdit} onDelete={setToDelete} />)}
        </div>
      )}

      {toDelete && (
        <Confirm title="Delete entry?" danger confirmLabel="Delete"
          message={`“${toDelete.title}” will be permanently deleted from the server.`}
          onCancel={() => setToDelete(null)}
          onConfirm={async () => {
            try { await deleteEntry(toDelete.id); setEntries(l => l.filter(x => x.id !== toDelete.id)); notify('Entry deleted'); }
            catch (e) { notify(e.message, 'warn'); }
            setToDelete(null);
          }} />
      )}
    </div>
  );
}
