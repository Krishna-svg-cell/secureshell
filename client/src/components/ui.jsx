// Small shared UI pieces.
import { useEffect, useId, useState } from 'react';
import { analyzePassword } from '../lib/analyzer.js';
import { Eye, EyeOff, X } from './Icons.jsx';

export function StrengthMeter({ password, context }) {
  const a = analyzePassword(password, context);
  return (
    <div className="meter" aria-live="polite">
      <div className="meter-track"><div className={`meter-fill tone-${a.tone}`} style={{ width: `${a.empty ? 0 : Math.max(6, a.score)}%` }} /></div>
      <div className="meter-row"><span className={`tone-text-${a.tone}`}>{a.empty ? 'Enter a password' : a.label}</span><span className="mono faint">{a.empty ? '' : `${a.entropy} bits`}</span></div>
    </div>
  );
}

export function Field({ label, hint, warn, children }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className={`field-hint ${warn ? 'warn' : ''}`}>{hint}</span>}
    </label>
  );
}

export function PasswordInput({ value, onChange, autoFocus, placeholder, autoComplete = 'current-password', name }) {
  const [show, setShow] = useState(false);
  return (
    <div className="input-wrap">
      <input className="input mono" type={show ? 'text' : 'password'} value={value} onChange={e => onChange(e.target.value)}
        autoFocus={autoFocus} placeholder={placeholder} autoComplete={autoComplete} name={name} spellCheck="false" />
      <button type="button" className="icon-btn ghost" onClick={() => setShow(s => !s)} aria-label={show ? 'Hide password' : 'Show password'}>
        {show ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
    </div>
  );
}

export function Modal({ title, onClose, children, wide }) {
  const id = useId();
  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={id}>
        <div className="modal-head">
          <h2 id={id}>{title}</h2>
          <button className="icon-btn ghost" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Confirm({ title, message, confirmLabel = 'Confirm', danger, onConfirm, onCancel }) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={title} onClose={onCancel}>
      <p className="dim">{message}</p>
      <div className="modal-actions">
        <button className="btn" onClick={onCancel}>Cancel</button>
        <button className={`btn ${danger ? 'danger' : 'primary'}`} disabled={busy} onClick={async () => { setBusy(true); try { await onConfirm(); } finally { setBusy(false); } }}>
          {busy ? 'Working…' : confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

export function Toast({ toast }) {
  if (!toast) return null;
  return <div className={`toast ${toast.tone || ''}`} role="status">{toast.text}</div>;
}

export function Spinner() {
  return <span className="spinner" aria-hidden="true" />;
}

export function timeAgo(ts) {
  const s = Math.floor((Date.now() - ts) / 1000);
  if (s < 60) return 'just now';
  const m = Math.floor(s / 60); if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60); if (h < 24) return `${h} h ago`;
  const d = Math.floor(h / 24); if (d < 30) return `${d} day${d > 1 ? 's' : ''} ago`;
  return new Date(ts).toLocaleDateString();
}
