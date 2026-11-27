import { useEffect, useState } from 'react';
import { SessionProvider, useSession } from './session.jsx';
import AuthScreen, { UnlockScreen } from './components/AuthScreen.jsx';
import Sidebar from './components/Sidebar.jsx';
import VaultView from './components/VaultView.jsx';
import EntryModal from './components/EntryModal.jsx';
import SettingsView from './components/SettingsView.jsx';
import { GeneratorView, AnalyzerView, ReportView } from './components/ToolsViews.jsx';
import { Toast, Spinner } from './components/ui.jsx';
import { Menu, Shield } from './components/Icons.jsx';

function Shell() {
  const [view, setView] = useState('vault');
  const [editing, setEditing] = useState(null); // null | {} (new) | entry
  const [navOpen, setNavOpen] = useState(false);

  // Keyboard shortcuts: "/" focuses search, "n" adds an entry
  useEffect(() => {
    const onKey = e => {
      if (e.target.closest('input, textarea, select') || editing) return;
      if (e.key === '/') { e.preventDefault(); setView('vault'); setTimeout(() => document.querySelector('.search input')?.focus(), 0); }
      if (e.key.toLowerCase() === 'n') { e.preventDefault(); setEditing({}); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editing]);

  return (
    <div className="shell">
      <Sidebar view={view} setView={setView} open={navOpen} onClose={() => setNavOpen(false)} />
      <main className="main">
        <div className="mobile-bar">
          <button className="icon-btn" onClick={() => setNavOpen(true)} aria-label="Menu"><Menu size={20} /></button>
          <span className="brand-name"><Shield size={16} /> SecureSpace</span>
        </div>
        {view === 'vault' && <VaultView onAdd={() => setEditing({})} onEdit={setEditing} />}
        {view === 'generator' && <GeneratorView />}
        {view === 'analyzer' && <AnalyzerView />}
        {view === 'report' && <ReportView onEdit={setEditing} />}
        {view === 'settings' && <SettingsView />}
      </main>
      {editing && <EntryModal entry={editing.id ? editing : null} onClose={() => setEditing(null)} />}
    </div>
  );
}

function Root() {
  const { phase, toast } = useSession();
  return (
    <>
      {phase === 'loading' && <div className="auth-page"><Spinner /></div>}
      {phase === 'auth' && <AuthScreen />}
      {phase === 'locked' && <UnlockScreen />}
      {phase === 'app' && <Shell />}
      <Toast toast={toast} />
    </>
  );
}

export default function App() {
  return <SessionProvider><Root /></SessionProvider>;
}
