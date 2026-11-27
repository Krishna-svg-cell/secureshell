import { useSession } from '../session.jsx';
import { Shield, Vault, Wand, Gauge, Report, Gear, Lock, Logout } from './Icons.jsx';

export const VIEWS = [
  { id: 'vault', label: 'Vault', Icon: Vault },
  { id: 'generator', label: 'Generator', Icon: Wand },
  { id: 'analyzer', label: 'Analyzer', Icon: Gauge },
  { id: 'report', label: 'Security Report', Icon: Report },
  { id: 'settings', label: 'Settings', Icon: Gear },
];

export default function Sidebar({ view, setView, open, onClose }) {
  const { profile, lock, logout, entries } = useSession();
  return (
    <>
      <aside className={`sidebar ${open ? 'open' : ''}`}>
        <div className="side-brand">
          <div className="brand-mark sm"><Shield size={18} /></div>
          <div><div className="brand-name">SecureSpace</div><div className="brand-sub">ENCRYPTED VAULT</div></div>
        </div>
        <nav className="side-nav">
          {VIEWS.map(({ id, label, Icon }) => (
            <button key={id} className={`nav-item ${view === id ? 'active' : ''}`} onClick={() => { setView(id); onClose(); }}>
              <Icon size={18} /> <span>{label}</span>
              {id === 'vault' && <span className="nav-count">{entries.length}</span>}
            </button>
          ))}
        </nav>
        <div className="side-foot">
          <div className="side-user"><span className="dot-online" /> <span className="mono">{profile.displayName} · @{profile.username}</span></div>
          <div className="row gap">
            <button className="btn sm grow" onClick={lock}><Lock size={15} /> Lock</button>
            <button className="btn sm grow" onClick={logout}><Logout size={15} /> Sign out</button>
          </div>
        </div>
      </aside>
      {open && <div className="side-scrim" onClick={onClose} />}
    </>
  );
}
