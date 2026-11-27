// Session state shared across the app (React context).
// The vault key and decrypted entries exist only in memory, inside this
// provider, and are wiped when the vault locks or the user signs out.
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { api } from './lib/api.js';
import * as C from './lib/crypto.js';
import { loadEntries } from './lib/vault.js';

const SessionContext = createContext(null);
export const useSession = () => useContext(SessionContext);

const CLIPBOARD_CLEAR_SECONDS = 20;

export function SessionProvider({ children }) {
  const [phase, setPhase] = useState('loading');      // loading | auth | locked | app
  const [profile, setProfile] = useState(null);
  const [entries, setEntries] = useState([]);
  const [toast, setToast] = useState(null);
  const vaultKey = useRef(null);
  const toastTimer = useRef();
  const clipTimer = useRef();

  const notify = useCallback((text, tone) => {
    setToast({ text, tone });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3200);
  }, []);

  // Apply theme
  const theme = profile?.settings?.theme || 'dark';
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);

  // On first load, check for an existing session cookie
  useEffect(() => {
    api.get('/api/auth/me')
      .then(p => { setProfile(p); setPhase('locked'); })
      .catch(() => setPhase('auth'));
  }, []);

  /** Store the vault key, decrypt the entries and open the app. */
  const openVault = useCallback(async (p, key) => {
    vaultKey.current = key;
    const { entries: list, failed } = await loadEntries(key);
    setProfile(p);
    setEntries(list);
    setPhase('app');
    if (failed) notify(`${failed} entr${failed > 1 ? 'ies' : 'y'} could not be decrypted`, 'warn');
  }, [notify]);

  const login = useCallback(async (username, password) => {
    const params = await api.get(`/api/auth/params?username=${encodeURIComponent(username)}`);
    const { encKey, authHash } = await C.deriveFromPassword(password, params.salt, params.iterations);
    const p = await api.post('/api/auth/login', { username, authHash });
    await openVault(p, await C.unwrapVaultKey(p.protectedKey, encKey));
  }, [openVault]);

  const register = useCallback(async ({ username, displayName, password }) => {
    const reg = await C.buildRegistration({ username, displayName, password });
    const p = await api.post('/api/auth/register', reg.body);
    return { profile: p, vaultKey: reg.vaultKey, recoveryKey: reg.recoveryKey };
  }, []);

  /** Unlock after a page reload or auto-lock: the check happens locally (AES-GCM fails on a wrong password). */
  const unlock = useCallback(async password => {
    const { encKey } = await C.deriveFromPassword(password, profile.kdf.salt, profile.kdf.iterations);
    let key;
    try { key = await C.unwrapVaultKey(profile.protectedKey, encKey); }
    catch { throw new Error('Incorrect master password'); }
    await openVault(profile, key);
  }, [profile, openVault]);

  const resetWithRecovery = useCallback(async (username, recoveryKey, newPassword) => {
    const rp = await api.post('/api/auth/recovery/params', { username });
    const rec = await C.deriveFromRecoveryKey(recoveryKey, rp.salt, rp.iterations);
    let key;
    try { key = await C.unwrapVaultKey(rp.blob, rec.encKey); }
    catch { throw new Error('That recovery key is not correct for this account'); }
    const next = await C.rewrapForNewPassword(key, newPassword);
    const p = await api.post('/api/auth/recovery/reset', { username, recoveryAuthHash: rec.authHash, ...next });
    await openVault(p, key);
  }, [openVault]);

  const lock = useCallback(() => {
    vaultKey.current = null;
    setEntries([]);
    setPhase(p => (p === 'app' ? 'locked' : p));
  }, []);

  const logout = useCallback(async () => {
    try { await api.post('/api/auth/logout'); } catch { /* ignore */ }
    vaultKey.current = null;
    setEntries([]);
    setProfile(null);
    setPhase('auth');
  }, []);

  const changePassword = useCallback(async (currentPassword, newPassword) => {
    const cur = await C.deriveFromPassword(currentPassword, profile.kdf.salt, profile.kdf.iterations);
    const next = await C.rewrapForNewPassword(vaultKey.current, newPassword);
    const r = await api.post('/api/auth/change-password', { currentAuthHash: cur.authHash, ...next });
    setProfile(p => ({ ...p, kdf: r.kdf, protectedKey: r.protectedKey }));
  }, [profile]);

  const updateSettings = useCallback(async changes => {
    const s = await api.put('/api/account/settings', changes);
    setProfile(p => ({ ...p, settings: s }));
  }, []);

  const copy = useCallback(async (text, label = 'Copied') => {
    try {
      await navigator.clipboard.writeText(text);
      notify(`${label} — clipboard clears in ${CLIPBOARD_CLEAR_SECONDS}s`, 'ok');
      clearTimeout(clipTimer.current);
      clipTimer.current = setTimeout(() => navigator.clipboard.writeText('').catch(() => {}), CLIPBOARD_CLEAR_SECONDS * 1000);
    } catch {
      notify('Could not access the clipboard', 'warn');
    }
  }, [notify]);

  // Session ended on the server: wipe keys and go back to sign-in
  useEffect(() => {
    const onEnded = () => {
      vaultKey.current = null;
      setEntries([]); setProfile(null); setPhase('auth');
      notify('Your session ended. Please sign in again.', 'warn');
    };
    window.addEventListener('ss:session-ended', onEnded);
    return () => window.removeEventListener('ss:session-ended', onEnded);
  }, [notify]);

  // Auto-lock after inactivity
  const minutes = profile?.settings?.autoLockMinutes || 5;
  useEffect(() => {
    if (phase !== 'app') return;
    let timer;
    const reset = () => { clearTimeout(timer); timer = setTimeout(() => { lock(); notify('Vault locked after inactivity'); }, minutes * 60_000); };
    const events = ['mousemove', 'keydown', 'mousedown', 'touchstart', 'scroll'];
    events.forEach(e => window.addEventListener(e, reset, { passive: true }));
    reset();
    return () => { clearTimeout(timer); events.forEach(e => window.removeEventListener(e, reset)); };
  }, [phase, minutes, lock, notify]);

  const value = {
    phase, profile, entries, setEntries, toast, notify, copy,
    getVaultKey: () => vaultKey.current,
    login, register, openVault, unlock, resetWithRecovery, lock, logout, changePassword, updateSettings,
  };
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}
