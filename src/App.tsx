import {
  lazy,
  Suspense,
  useState,
  useEffect,
  useCallback,
  useRef,
  useMemo,
} from 'react';
import { MotionConfig, AnimatePresence, motion } from 'motion/react';
import {
  Shield,
  Plus,
  ScanLine,
  KeyRound,
  X,
  Lock,
  Unlock,
  LogOut,
  Users,
  Loader2,
  Search,
  LayoutGrid,
  List,
  Sparkles,
  Pause,
  Play,
  Clock,
} from 'lucide-react';
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
  DragOverlay,
  defaultDropAnimationSideEffects,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  rectSortingStrategy,
  verticalListSortingStrategy,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  type NewAccount,
  parseMigrationUrl,
  parseOtpauthUrl,
} from './lib/migration';
import {
  type VaultAccountCode,
  fetchVaultCodes,
  addVaultAccounts,
  deleteVaultAccount,
  reorderVaultAccounts,
  exportVaultAccount,
  updateVaultThemeSettings,
} from './lib/storage';
import {
  loadCachedThemeSettings,
  saveCachedThemeSettings,
  loadBackgroundPaused,
  saveBackgroundPaused,
  loadViewMode,
  saveViewMode,
  type VaultThemeSettings,
  type VaultViewMode,
} from './lib/themeSettings';
import { useAuth } from './lib/auth';
import AccountCard from './components/AccountCard';
import BackgroundEngine from './components/backgrounds/BackgroundEngine';
import LoginPage from './components/LoginPage';

// Code-split heavy modals & tools so initial load stays ultra-fast
const Scanner = lazy(() => import('./components/Scanner'));
const ExportModal = lazy(() => import('./components/ExportModal'));
const AdminPanel = lazy(() => import('./components/AdminPanel'));
const BackgroundPickerModal = lazy(() => import('./components/BackgroundPickerModal'));

// ── AddAccountModal Component ──────────────────────────────────────────────

function AddAccountModal({
  onAdd,
  onClose,
}: {
  onAdd: (account: NewAccount) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState('');
  const [issuer, setIssuer] = useState('');
  const [secret, setSecret] = useState('');
  const [algorithm, setAlgorithm] = useState<'SHA1' | 'SHA256' | 'SHA512'>('SHA1');
  const [digits, setDigits] = useState(6);
  const [period, setPeriod] = useState(30);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanSecret = secret.replace(/\s+/g, '').toUpperCase();
    if (!cleanSecret) {
      setError('Secret key is required');
      return;
    }

    if (!/^[A-Z2-7]+=*$/.test(cleanSecret)) {
      setError('Invalid Base32 secret. Use only A-Z and 2-7.');
      return;
    }

    onAdd({
      name: name.trim() || 'Unknown Account',
      issuer: issuer.trim(),
      secretBase32: cleanSecret,
      algorithm,
      digits,
      type: 'totp',
      counter: 0,
      period,
    });
  };

  const inputClass =
    'w-full bg-black/45 border border-white/[0.1] rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-400/60 transition-all';
  const labelClass = 'text-xs font-medium text-slate-300 mb-1.5 block';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-md"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-account-title"
        initial={{ opacity: 0, scale: 0.96, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 12 }}
        transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
        className="w-full max-w-md bg-[#0a0f1c]/95 backdrop-blur-2xl border border-white/[0.09] rounded-2xl shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.07]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-500/12 border border-emerald-500/25 flex items-center justify-center">
              <KeyRound size={16} className="text-emerald-400" />
            </div>
            <h2 id="add-account-title" className="text-base font-semibold text-white">
              Add Account
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} autoComplete="off" className="p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className={labelClass}>Issuer (optional)</label>
              <input
                type="text"
                value={issuer}
                onChange={(e) => setIssuer(e.target.value)}
                placeholder="Google, GitHub, etc."
                className={inputClass}
                autoFocus
              />
            </div>

            <div>
              <label className={labelClass}>Account Name</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="user@example.com"
                className={inputClass}
              />
            </div>
          </div>

          <div>
            <label className={labelClass}>Secret Key (Base32) *</label>
            <input
              type="text"
              value={secret}
              onChange={(e) => {
                setSecret(e.target.value);
                setError(null);
              }}
              placeholder="JBSWY3DPEHPK3PXP"
              className={`${inputClass} font-mono tracking-wide`}
              required
            />
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className={labelClass}>Algorithm</label>
              <select
                value={algorithm}
                onChange={(e) => setAlgorithm(e.target.value as 'SHA1' | 'SHA256' | 'SHA512')}
                className={inputClass}
              >
                <option value="SHA1">SHA-1</option>
                <option value="SHA256">SHA-256</option>
                <option value="SHA512">SHA-512</option>
              </select>
            </div>

            <div>
              <label className={labelClass}>Digits</label>
              <select
                value={digits}
                onChange={(e) => setDigits(Number(e.target.value))}
                className={inputClass}
              >
                <option value={6}>6</option>
                <option value={8}>8</option>
              </select>
            </div>

            <div>
              <label className={labelClass}>Period</label>
              <select
                value={period}
                onChange={(e) => setPeriod(Number(e.target.value))}
                className={inputClass}
              >
                <option value={30}>30s</option>
                <option value={60}>60s</option>
                <option value={90}>90s</option>
              </select>
            </div>
          </div>

          {error && (
            <p className="text-sm text-red-300 bg-red-500/12 border border-red-500/25 rounded-xl px-3.5 py-2.5">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 text-xs font-medium text-slate-300 hover:text-white bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] rounded-xl transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-5 py-2.5 bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 text-xs font-semibold rounded-xl shadow-lg shadow-emerald-950/40 transition-all"
            >
              Add Account
            </button>
          </div>
        </form>
      </motion.div>
    </div>
  );
}

// ── Toast Component ────────────────────────────────────────────────────────

function Toast({
  message,
  type,
  onDismiss,
}: {
  message: string;
  type: 'success' | 'error' | 'info';
  onDismiss: () => void;
}) {
  useEffect(() => {
    const timer = setTimeout(onDismiss, 3200);
    return () => clearTimeout(timer);
  }, [message, onDismiss]);

  const colors = {
    success: 'bg-emerald-950/90 border-emerald-400/40 text-emerald-100',
    error: 'bg-red-950/90 border-red-400/40 text-red-100',
    info: 'bg-slate-900/90 border-white/15 text-slate-100',
  };

  return (
    <motion.div
      role="status"
      aria-live="polite"
      initial={{ opacity: 0, y: -16, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -12, scale: 0.96 }}
      transition={{ duration: 0.2 }}
      className={`fixed top-[max(1rem,env(safe-area-inset-top))] left-1/2 -translate-x-1/2 z-[100] max-w-[calc(100vw-2rem)] px-4 py-2.5 rounded-xl text-sm font-medium shadow-2xl backdrop-blur-xl border ${colors[type]}`}
    >
      {message}
    </motion.div>
  );
}

// ── SortableAccountWrapper ───────────────────────────────────────────────────

function SortableAccountWrapper({
  account,
  serverNowSec,
  viewMode,
  onDelete,
  onExport,
  readOnly,
}: {
  account: VaultAccountCode;
  serverNowSec: number;
  viewMode: VaultViewMode;
  onDelete: (id: string) => void;
  onExport: (account: VaultAccountCode) => void;
  readOnly: boolean;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: account.id });

  const style = {
    transform: CSS.Translate.toString(transform),
    transition,
  };

  if (isDragging) {
    return (
      <div
        ref={setNodeRef}
        style={style}
        className="opacity-35 scale-[0.98] border-2 border-dashed border-emerald-400/45 bg-emerald-500/5 rounded-2xl transition-all duration-200 pointer-events-none"
      >
        <div className="invisible">
          <AccountCard
            account={account}
            serverNowSec={serverNowSec}
            viewMode={viewMode}
            onDelete={onDelete}
            onExport={onExport}
            readOnly={readOnly}
          />
        </div>
      </div>
    );
  }

  return (
    <div ref={setNodeRef} style={style}>
      <AccountCard
        account={account}
        serverNowSec={serverNowSec}
        viewMode={viewMode}
        onDelete={onDelete}
        onExport={onExport}
        readOnly={readOnly}
        dragListeners={listeners as unknown as Record<string, unknown>}
        dragAttributes={attributes as unknown as Record<string, unknown>}
      />
    </div>
  );
}

// ── Main App ───────────────────────────────────────────────────────────────

export default function App() {
  const {
    user,
    role,
    loading: authLoading,
    sseConnected,
    vaultRefreshTick,
    liveThemeSettings,
    handleSessionRevoked,
    logout,
  } = useAuth();

  const [accounts, setAccounts] = useState<VaultAccountCode[]>([]);
  const [showScanner, setShowScanner] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showAdminPanel, setShowAdminPanel] = useState(false);
  const [showBgPicker, setShowBgPicker] = useState(false);
  const [exportPayload, setExportPayload] = useState<{
    account: { issuer: string; name: string };
    uri: string;
  } | null>(null);
  const [serverNowSec, setServerNowSec] = useState(() => Date.now() / 1000);
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' | 'info' } | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeDragId, setActiveDragId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<VaultViewMode>(() => loadViewMode());

  // Global background settings (saved globally by Super Admin + live-preview draft + local WCAG pause)
  const [savedThemeSettings, setSavedThemeSettings] = useState<VaultThemeSettings>(() =>
    loadCachedThemeSettings()
  );
  const [previewThemeSettings, setPreviewThemeSettings] = useState<VaultThemeSettings | null>(null);
  const [bgPaused, setBgPaused] = useState<boolean>(() => loadBackgroundPaused());

  const activeThemeSettings = previewThemeSettings ?? savedThemeSettings;

  const serverOffsetMsRef = useRef(0);
  const lastBucketRef = useRef(Math.floor(Date.now() / 30_000));
  const refreshingRef = useRef(false);
  const desktopSearchRef = useRef<HTMLInputElement>(null);
  const mobileSearchRef = useRef<HTMLInputElement>(null);

  const isSuperAdmin = role === 'super_admin';
  const isReadOnly = role === 'user';

  // Apply live SSE theme updates pushed by Super Admin
  useEffect(() => {
    if (!liveThemeSettings) return;
    setSavedThemeSettings(liveThemeSettings);
    saveCachedThemeSettings(liveThemeSettings);
  }, [liveThemeSettings]);

  const toggleBgPaused = useCallback(() => {
    setBgPaused((prev) => {
      const next = !prev;
      saveBackgroundPaused(next);
      return next;
    });
  }, []);

  const handleChangeViewMode = useCallback((mode: VaultViewMode) => {
    setViewMode(mode);
    saveViewMode(mode);
  }, []);

  // Sortable sensors
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { delay: 140, tolerance: 5 },
    }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  // Show toast
  const showToast = useCallback((message: string, type: 'success' | 'error' | 'info' = 'info') => {
    setToast({ message, type });
  }, []);

  const dismissToast = useCallback(() => {
    setToast(null);
  }, []);

  // Fetch fresh server-generated OTP codes + synced global theme settings
  const refreshCodes = useCallback(
    async (silent = false) => {
      if (!user || !role || refreshingRef.current) return;
      refreshingRef.current = true;

      try {
        const res = await fetchVaultCodes();
        if (res.revoked) {
          await handleSessionRevoked(res.revoked.reason, res.revoked.message);
          return;
        }
        if (res.error) {
          if (!silent) {
            showToast(`Failed to load codes: ${res.error}`, 'error');
          }
        } else {
          serverOffsetMsRef.current = res.serverTime - Date.now();
          lastBucketRef.current = Math.floor(res.serverTime / 30_000);
          setAccounts(res.accounts);
          if (res.themeSettings) {
            setSavedThemeSettings(res.themeSettings);
            saveCachedThemeSettings(res.themeSettings);
          }
        }
      } finally {
        refreshingRef.current = false;
        setLoaded(true);
      }
    },
    [user, role, handleSessionRevoked, showToast]
  );

  // Load codes when authenticated; wipe all in-memory state immediately on sign-out
  useEffect(() => {
    if (!user || !role) {
      setAccounts([]);
      setLoaded(false);
      setSearchQuery('');
      setShowScanner(false);
      setShowAddModal(false);
      setShowAdminPanel(false);
      setShowBgPicker(false);
      setPreviewThemeSettings(null);
      setExportPayload(null);
      return;
    }

    void refreshCodes(false);
  }, [user, role, refreshCodes]);

  // Refresh codes immediately when SSE broadcasts `vault_updated`
  useEffect(() => {
    if (!user || !role || vaultRefreshTick === 0) return;
    void refreshCodes(true);
  }, [user, role, vaultRefreshTick, refreshCodes]);

  // Server-synchronized countdown timer & automatic period-rollover code refresh
  useEffect(() => {
    if (!user || !role) return;

    const tick = () => {
      const syncedNowMs = Date.now() + serverOffsetMsRef.current;
      setServerNowSec(syncedNowMs / 1000);

      const currentBucket = Math.floor(syncedNowMs / 30_000);
      if (currentBucket !== lastBucketRef.current) {
        lastBucketRef.current = currentBucket;
        void refreshCodes(true);
      }
    };

    tick();
    const interval = setInterval(tick, 200);
    return () => clearInterval(interval);
  }, [user, role, refreshCodes]);

  // Global keyboard shortcuts: Cmd/Ctrl+K or '/' focuses search, Escape clears
  useEffect(() => {
    if (!user || !role) return;

    const onKeyDown = (e: KeyboardEvent) => {
      const modalOpen =
        showScanner || showAddModal || showAdminPanel || showBgPicker || Boolean(exportPayload);
      if (modalOpen) return;

      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        const input = window.innerWidth >= 768 ? desktopSearchRef.current : mobileSearchRef.current;
        input?.focus();
        input?.select();
        return;
      }

      if (e.key === '/' && !isTyping) {
        e.preventDefault();
        const input = window.innerWidth >= 768 ? desktopSearchRef.current : mobileSearchRef.current;
        input?.focus();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [user, role, showScanner, showAddModal, showAdminPanel, showBgPicker, exportPayload]);

  // Save Super Admin global background settings
  const handleSaveThemeSettings = useCallback(
    async (next: VaultThemeSettings) => {
      setSavedThemeSettings(next);
      setPreviewThemeSettings(null);
      saveCachedThemeSettings(next);

      const res = await updateVaultThemeSettings(next);
      if (res.revoked) {
        await handleSessionRevoked(res.revoked.reason, res.revoked.message);
        return;
      }
      if (res.ok) {
        showToast('Backdrop updated for all users', 'success');
      } else if (res.unsupportedOnServer) {
        showToast('Applied locally — redeploy Edge Functions to sync globally', 'info');
      } else {
        showToast(res.error || 'Applied locally (server sync failed)', 'info');
      }
    },
    [handleSessionRevoked, showToast]
  );

  // Import accounts from scanner (Super Admin -> server-side vault-admin)
  const handleImport = useCallback(
    async (newAccounts: NewAccount[]) => {
      const res = await addVaultAccounts(newAccounts);
      setShowScanner(false);

      if (res.revoked) {
        await handleSessionRevoked(res.revoked.reason, res.revoked.message);
        return;
      }
      if (!res.ok) {
        showToast(res.error || 'Failed to import accounts', 'error');
        return;
      }

      if ((res.addedCount ?? 0) === 0) {
        showToast('All accounts already exist', 'info');
      } else {
        const count = res.addedCount!;
        showToast(`Imported ${count} account${count > 1 ? 's' : ''}`, 'success');
        await refreshCodes(true);
      }
    },
    [handleSessionRevoked, refreshCodes, showToast]
  );

  // Add manual account (Super Admin -> server-side vault-admin)
  const handleAddAccount = useCallback(
    async (account: NewAccount) => {
      const res = await addVaultAccounts([account]);
      if (res.revoked) {
        await handleSessionRevoked(res.revoked.reason, res.revoked.message);
        return;
      }
      if (!res.ok) {
        showToast(res.error || 'Failed to add account', 'error');
        return;
      }

      setShowAddModal(false);
      showToast(
        (res.addedCount ?? 0) > 0 ? 'Account added successfully' : 'Account already exists',
        (res.addedCount ?? 0) > 0 ? 'success' : 'info'
      );
      await refreshCodes(true);
    },
    [handleSessionRevoked, refreshCodes, showToast]
  );

  // Delete account (Super Admin -> server-side vault-admin)
  const handleDeleteAccount = useCallback(
    async (id: string) => {
      const res = await deleteVaultAccount(id);
      if (res.revoked) {
        await handleSessionRevoked(res.revoked.reason, res.revoked.message);
        return;
      }
      if (!res.ok) {
        showToast(res.error || 'Failed to delete account', 'error');
        return;
      }

      setAccounts((prev) => prev.filter((a) => a.id !== id));
      showToast('Account deleted', 'info');
    },
    [handleSessionRevoked, showToast]
  );

  // On-demand QR export (Super Admin -> fetches single otpauth URI from vault-admin)
  const handleExportAccount = useCallback(
    async (account: VaultAccountCode) => {
      const res = await exportVaultAccount(account.id);
      if (res.revoked) {
        await handleSessionRevoked(res.revoked.reason, res.revoked.message);
        return;
      }
      if (res.error || !res.uri || !res.account) {
        showToast(res.error || 'Failed to export account', 'error');
        return;
      }
      setExportPayload({ account: res.account, uri: res.uri });
    },
    [handleSessionRevoked, showToast]
  );

  // Handle paste event for quick import (only for super admin)
  useEffect(() => {
    if (isReadOnly) return;

    const handlePaste = (e: ClipboardEvent) => {
      if (showScanner || showAddModal || showAdminPanel || showBgPicker || exportPayload) return;
      const text = e.clipboardData?.getData('text')?.trim();
      if (!text) return;

      if (text.startsWith('otpauth-migration://')) {
        e.preventDefault();
        try {
          const decoded = parseMigrationUrl(text);
          void handleImport(decoded);
        } catch (err) {
          showToast(err instanceof Error ? err.message : 'Failed to import', 'error');
        }
      } else if (text.startsWith('otpauth://')) {
        e.preventDefault();
        const account = parseOtpauthUrl(text);
        if (account) {
          void handleImport([account]);
        } else {
          showToast('Failed to parse otpauth URL', 'error');
        }
      }
    };

    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [
    isReadOnly,
    showScanner,
    showAddModal,
    showAdminPanel,
    showBgPicker,
    exportPayload,
    handleImport,
    showToast,
  ]);

  // Filter accounts
  const filteredAccounts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return accounts;
    return accounts.filter(
      (a) => a.name.toLowerCase().includes(q) || a.issuer.toLowerCase().includes(q)
    );
  }, [accounts, searchQuery]);

  // Global synchronized 30s countdown state
  const globalElapsed = serverNowSec % 30;
  const globalTimeLeft = Math.max(1, Math.ceil(30 - globalElapsed));
  const globalRemainingPct = Math.max(0, Math.min(100, ((30 - globalElapsed) / 30) * 100));
  const globalIsLow = globalTimeLeft <= 5;

  // Handle Drag & Drop events
  const handleDragStart = useCallback((event: DragStartEvent) => {
    setActiveDragId(String(event.active.id));
  }, []);

  const handleDragEnd = useCallback(
    async (event: DragEndEvent) => {
      setActiveDragId(null);
      const { active, over } = event;
      if (over && active.id !== over.id) {
        const oldIndex = accounts.findIndex((i) => i.id === active.id);
        const newIndex = accounts.findIndex((i) => i.id === over.id);
        if (oldIndex === -1 || newIndex === -1) return;

        const previous = accounts;
        const newItems = arrayMove(accounts, oldIndex, newIndex);
        setAccounts(newItems);

        const res = await reorderVaultAccounts(newItems.map((item) => item.id));
        if (res.revoked) {
          await handleSessionRevoked(res.revoked.reason, res.revoked.message);
          return;
        }
        if (!res.ok) {
          setAccounts(previous);
          showToast(res.error || 'Failed to save new order', 'error');
        }
      }
    },
    [accounts, handleSessionRevoked, showToast]
  );

  const handleDragCancel = useCallback(() => {
    setActiveDragId(null);
  }, []);

  const dropAnimationConfig = {
    sideEffects: defaultDropAnimationSideEffects({
      styles: {
        active: {
          opacity: '0.4',
        },
      },
    }),
  };

  // ── Auth Loading State ───────────────────────────────────────────────────
  if (authLoading) {
    return (
      <MotionConfig reducedMotion="user">
        <div className="min-h-[100dvh] bg-[#05070e] flex items-center justify-center relative">
          <BackgroundEngine settings={activeThemeSettings} paused={bgPaused} />
          <div className="relative z-10 flex flex-col items-center gap-4 animate-fade-in">
            <div className="w-14 h-14 bg-[#0a0f1c]/80 backdrop-blur-xl border border-emerald-400/25 rounded-2xl flex items-center justify-center shadow-xl">
              <Shield size={28} className="text-emerald-400" />
            </div>
            <Loader2 size={22} className="text-emerald-400 animate-spin" />
          </div>
        </div>
      </MotionConfig>
    );
  }

  // ── Not Logged In ────────────────────────────────────────────────────────
  if (!user || !role) {
    return (
      <MotionConfig reducedMotion="user">
        <LoginPage
          themeSettings={activeThemeSettings}
          bgPaused={bgPaused}
          onTogglePause={toggleBgPaused}
        />
      </MotionConfig>
    );
  }

  const gridClass =
    viewMode === 'compact'
      ? 'grid grid-cols-1 lg:grid-cols-2 gap-2.5'
      : 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5 sm:gap-4';

  const draggedAccount = activeDragId ? accounts.find((a) => a.id === activeDragId) ?? null : null;

  // ── Main App (Authenticated Full-Width Workspace) ────────────────────────
  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-[100dvh] text-white relative">
        {/* Lazy-loaded Background Animation Layer */}
        <BackgroundEngine settings={activeThemeSettings} paused={bgPaused} />

        {/* Sticky Full-Width Glassmorphic Command Header */}
        <header className="sticky top-0 z-30 bg-[#060911]/75 backdrop-blur-2xl border-b border-white/[0.07] pt-[env(safe-area-inset-top)]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="min-h-16 py-2.5 flex items-center justify-between gap-3">
              {/* Brand & Identity */}
              <div className="flex items-center gap-3 min-w-0 shrink">
                <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-emerald-500/20 to-cyan-500/10 border border-emerald-400/30 flex items-center justify-center shrink-0 shadow-inner">
                  <Shield size={19} className="text-emerald-400" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h1 className="text-base sm:text-lg font-bold text-white tracking-tight truncate">
                      Auth Vault
                    </h1>
                    <span
                      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-semibold border shrink-0 ${
                        sseConnected
                          ? 'bg-emerald-500/10 border-emerald-400/30 text-emerald-300'
                          : 'bg-slate-800/70 border-white/10 text-slate-400'
                      }`}
                      title={sseConnected ? 'Connected to live session security stream' : 'Connecting...'}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          sseConnected ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'
                        }`}
                      />
                      {sseConnected ? 'Live' : 'Syncing'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 truncate leading-tight mt-0.5">
                    {isSuperAdmin ? (
                      <span className="text-amber-300/90">
                        Super Admin{user.email ? ` · ${user.email}` : ''}
                      </span>
                    ) : (
                      <span>{user.email}</span>
                    )}
                  </p>
                </div>
              </div>

              {/* Centered Desktop Command Search Bar */}
              <div className="hidden md:flex flex-1 max-w-md mx-2">
                <div className="relative w-full">
                  <Search
                    size={15}
                    className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
                  />
                  <input
                    ref={desktopSearchRef}
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        setSearchQuery('');
                        desktopSearchRef.current?.blur();
                      }
                    }}
                    placeholder="Search accounts or issuers..."
                    aria-label="Search accounts"
                    className="w-full bg-white/[0.04] hover:bg-white/[0.06] focus:bg-black/50 border border-white/[0.08] focus:border-emerald-400/50 rounded-xl pl-9 pr-20 py-2 text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 transition-all"
                  />
                  <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
                    {searchQuery ? (
                      <>
                        <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                          {filteredAccounts.length}/{accounts.length}
                        </span>
                        <button
                          type="button"
                          onClick={() => setSearchQuery('')}
                          aria-label="Clear search"
                          className="p-0.5 rounded text-slate-400 hover:text-white transition-colors"
                        >
                          <X size={13} />
                        </button>
                      </>
                    ) : (
                      <kbd className="px-1.5 py-0.5 text-[10px] font-mono text-slate-400 bg-white/[0.05] border border-white/[0.09] rounded-md">
                        ⌘K
                      </kbd>
                    )}
                  </div>
                </div>
              </div>

              {/* Right Action Toolbar */}
              <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                {/* Synchronized 30s Countdown Pill (Desktop) */}
                {accounts.length > 0 && (
                  <div
                    className={`hidden xl:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-mono tabular-nums ${
                      globalIsLow
                        ? 'bg-amber-500/12 border-amber-400/35 text-amber-300'
                        : 'bg-white/[0.03] border-white/[0.07] text-slate-300'
                    }`}
                    title="Global 30-second TOTP refresh cycle"
                  >
                    <Clock size={12} className={globalIsLow ? 'text-amber-400' : 'text-emerald-400'} />
                    <span>{String(globalTimeLeft).padStart(2, '0')}s</span>
                  </div>
                )}

                {/* Grid / Compact View Toggle */}
                {accounts.length > 0 && (
                  <div className="hidden sm:inline-flex items-center p-0.5 rounded-xl bg-white/[0.04] border border-white/[0.08]">
                    <button
                      type="button"
                      onClick={() => handleChangeViewMode('grid')}
                      aria-label="Grid view"
                      title="Bento grid view"
                      className={`p-1.5 rounded-lg transition-colors ${
                        viewMode === 'grid'
                          ? 'bg-white/[0.12] text-white shadow-sm'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <LayoutGrid size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleChangeViewMode('compact')}
                      aria-label="Compact list view"
                      title="Compact list view"
                      className={`p-1.5 rounded-lg transition-colors ${
                        viewMode === 'compact'
                          ? 'bg-white/[0.12] text-white shadow-sm'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <List size={14} />
                    </button>
                  </div>
                )}

                {/* WCAG 2.2.2 Pause/Play control whenever a background animation is active */}
                {activeThemeSettings.background !== 'none' && (
                  <button
                    type="button"
                    onClick={toggleBgPaused}
                    aria-label={bgPaused ? 'Play background animation' : 'Pause background animation'}
                    title={bgPaused ? 'Play background animation' : 'Pause background animation'}
                    className="p-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-slate-300 hover:text-white transition-colors"
                  >
                    {bgPaused ? <Play size={15} /> : <Pause size={15} />}
                  </button>
                )}

                {/* Super Admin Controls */}
                {isSuperAdmin && (
                  <>
                    <button
                      type="button"
                      onClick={() => setShowBgPicker(true)}
                      aria-label="Backdrop Studio"
                      title="Choose global background animation"
                      className="flex items-center gap-1.5 px-2.5 sm:px-3 py-2 bg-cyan-500/10 hover:bg-cyan-500/20 border border-cyan-400/25 text-cyan-200 text-xs font-medium rounded-xl transition-colors"
                    >
                      <Sparkles size={14} />
                      <span className="hidden lg:inline">Backdrop</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowAdminPanel(true)}
                      aria-label="Admin Console"
                      title="Open Admin Console"
                      className="flex items-center gap-1.5 px-2.5 sm:px-3 py-2 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-400/25 text-amber-200 text-xs font-medium rounded-xl transition-colors"
                    >
                      <Users size={14} />
                      <span className="hidden lg:inline">Admin</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowScanner(true)}
                      aria-label="Import QR Code"
                      title="Import from QR code"
                      className="flex items-center gap-1.5 px-2.5 sm:px-3 py-2 bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.1] text-slate-200 text-xs font-medium rounded-xl transition-colors"
                    >
                      <ScanLine size={14} />
                      <span className="hidden sm:inline">Import</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowAddModal(true)}
                      aria-label="Add Account"
                      title="Add account manually"
                      className="flex items-center gap-1.5 px-2.5 sm:px-3.5 py-2 bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 text-xs font-semibold rounded-xl shadow-md shadow-emerald-950/30 transition-all"
                    >
                      <Plus size={15} strokeWidth={2.5} />
                      <span className="hidden sm:inline">Add</span>
                    </button>
                  </>
                )}

                {/* Sign out */}
                <button
                  type="button"
                  onClick={logout}
                  aria-label="Sign out"
                  title="Sign out"
                  className="p-2 bg-white/[0.04] hover:bg-red-500/15 border border-white/[0.08] hover:border-red-500/30 text-slate-400 hover:text-red-300 rounded-xl transition-colors"
                >
                  <LogOut size={15} />
                </button>
              </div>
            </div>

            {/* Mobile Search Row */}
            {accounts.length > 0 && (
              <div className="md:hidden pb-3">
                <div className="relative">
                  <Search
                    size={15}
                    className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
                  />
                  <input
                    ref={mobileSearchRef}
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search accounts..."
                    aria-label="Search accounts"
                    className="w-full bg-white/[0.05] border border-white/[0.09] focus:border-emerald-400/50 rounded-xl pl-9 pr-10 py-2.5 text-base text-white placeholder-slate-500 focus:outline-none transition-colors"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="Clear search"
                      className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-white"
                    >
                      <X size={15} />
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Global Synchronized 30s Progress Bar */}
          <div className="h-[2px] w-full bg-white/[0.04] overflow-hidden">
            <div
              className={`h-full transition-[width,background-color] duration-200 ease-linear ${
                globalIsLow
                  ? 'bg-gradient-to-r from-amber-500 to-orange-400 shadow-[0_0_12px_rgba(245,158,11,0.7)]'
                  : 'bg-gradient-to-r from-emerald-500 via-teal-400 to-cyan-400 shadow-[0_0_12px_rgba(16,185,129,0.55)]'
              }`}
              style={{ width: `${globalRemainingPct.toFixed(2)}%` }}
            />
          </div>
        </header>

        {/* Main Full-Width Vault Workspace */}
        <main className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 pb-14">
          {/* Sub-header Vault Status Strip */}
          {loaded && accounts.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 mb-5">
              <div className="flex items-center gap-2 text-xs text-slate-400">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#0a0f1c]/70 backdrop-blur-md border border-white/[0.07] text-slate-300">
                  <Lock size={11} className="text-emerald-400 shrink-0" />
                  <span>
                    {isSuperAdmin
                      ? `Server-encrypted vault · ${accounts.length} account${accounts.length !== 1 ? 's' : ''}`
                      : `${accounts.length} account${accounts.length !== 1 ? 's' : ''} · View & Copy`}
                  </span>
                </span>
                {searchQuery && (
                  <span className="text-xs text-emerald-300">
                    Showing {filteredAccounts.length} match{filteredAccounts.length !== 1 ? 'es' : ''}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 text-[11px] text-slate-400">
                <span className="hidden sm:inline">Click any card to copy</span>
                <span className="sm:hidden font-mono tabular-nums text-slate-300">
                  Refreshes in {globalTimeLeft}s
                </span>
              </div>
            </div>
          )}

          {/* Loading Vault */}
          {!loaded && (
            <div className="flex flex-col items-center justify-center py-24 gap-3">
              <Loader2 size={26} className="text-emerald-400 animate-spin" />
              <p className="text-xs text-slate-400">Decrypting live codes on server...</p>
            </div>
          )}

          {/* Account Bento Grid / Compact List */}
          {loaded && accounts.length > 0 && (
            <>
              {searchQuery || isReadOnly ? (
                <div className={gridClass}>
                  {filteredAccounts.map((account) => (
                    <AccountCard
                      key={account.id}
                      account={account}
                      serverNowSec={serverNowSec}
                      viewMode={viewMode}
                      onDelete={handleDeleteAccount}
                      onExport={handleExportAccount}
                      readOnly={isReadOnly}
                    />
                  ))}
                </div>
              ) : (
                <DndContext
                  sensors={sensors}
                  collisionDetection={closestCenter}
                  onDragStart={handleDragStart}
                  onDragEnd={handleDragEnd}
                  onDragCancel={handleDragCancel}
                >
                  <SortableContext
                    items={accounts.map((a) => a.id)}
                    strategy={
                      viewMode === 'compact' ? verticalListSortingStrategy : rectSortingStrategy
                    }
                  >
                    <div className={gridClass}>
                      {accounts.map((account) => (
                        <SortableAccountWrapper
                          key={account.id}
                          account={account}
                          serverNowSec={serverNowSec}
                          viewMode={viewMode}
                          onDelete={handleDeleteAccount}
                          onExport={handleExportAccount}
                          readOnly={isReadOnly}
                        />
                      ))}
                    </div>
                  </SortableContext>

                  <DragOverlay dropAnimation={dropAnimationConfig}>
                    {draggedAccount ? (
                      <div className="shadow-2xl ring-2 ring-emerald-400/60 rounded-2xl scale-[1.02] cursor-grabbing">
                        <AccountCard
                          account={draggedAccount}
                          serverNowSec={serverNowSec}
                          viewMode={viewMode}
                          onDelete={handleDeleteAccount}
                          onExport={handleExportAccount}
                          readOnly={isReadOnly}
                          dragListeners={null}
                          dragAttributes={null}
                        />
                      </div>
                    ) : null}
                  </DragOverlay>
                </DndContext>
              )}

              {filteredAccounts.length === 0 && searchQuery && (
                <div className="text-center py-16 bg-[#0a0f1c]/65 backdrop-blur-xl border border-white/[0.07] rounded-2xl max-w-md mx-auto">
                  <p className="text-sm text-slate-300 font-medium">
                    No accounts match &ldquo;{searchQuery}&rdquo;
                  </p>
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="mt-3 text-xs font-medium text-emerald-400 hover:text-emerald-300"
                  >
                    Clear search
                  </button>
                </div>
              )}
            </>
          )}

          {/* Empty State */}
          {loaded && accounts.length === 0 && (
            <div className="text-center py-20 animate-fade-in-up max-w-md mx-auto">
              <div className="bg-[#0a0f1c]/80 backdrop-blur-2xl border border-white/[0.08] rounded-3xl p-8 shadow-2xl">
                <div className="w-16 h-16 bg-emerald-500/10 border border-emerald-400/25 rounded-2xl flex items-center justify-center mx-auto mb-5">
                  <Unlock size={30} className="text-emerald-400" />
                </div>
                <h2 className="text-lg font-semibold text-white mb-2">No accounts yet</h2>
                {isSuperAdmin ? (
                  <>
                    <p className="text-sm text-slate-400 mb-6 leading-relaxed">
                      Import accounts from Google Authenticator or add them manually to populate your encrypted vault.
                    </p>
                    <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
                      <button
                        type="button"
                        onClick={() => setShowScanner(true)}
                        className="w-full sm:w-auto flex items-center justify-center gap-2 px-5 py-2.5 bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 text-sm font-semibold rounded-xl transition-all"
                      >
                        <ScanLine size={17} />
                        Import QR Code
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowAddModal(true)}
                        className="w-full sm:w-auto flex items-center justify-center gap-2 px-5 py-2.5 bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.1] text-slate-100 text-sm font-medium rounded-xl transition-colors"
                      >
                        <Plus size={17} />
                        Add Manually
                      </button>
                    </div>
                    <div className="mt-6 pt-5 border-t border-white/[0.07]">
                      <p className="text-xs text-slate-400 leading-relaxed">
                        Tip: Paste an{' '}
                        <code className="text-emerald-300 bg-emerald-500/12 px-1.5 py-0.5 rounded">
                          otpauth-migration://
                        </code>{' '}
                        or{' '}
                        <code className="text-emerald-300 bg-emerald-500/12 px-1.5 py-0.5 rounded">
                          otpauth://
                        </code>{' '}
                        URL anywhere to quick-import.
                      </p>
                    </div>
                  </>
                ) : (
                  <p className="text-sm text-slate-400 leading-relaxed">
                    No accounts have been assigned to you yet. Contact your administrator.
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Footer */}
          {accounts.length > 0 && (
            <footer className="mt-10 text-center">
              <p className="text-xs text-slate-500">
                {isSuperAdmin
                  ? 'Codes generated server-side · Press ⌘K or / to search · Drag handle to reorder · Paste URLs to quick-import'
                  : 'Codes generated server-side · Press ⌘K or / to search · Click any card to copy'}
              </p>
            </footer>
          )}
        </main>

        {/* Code-split Modals */}
        <Suspense fallback={null}>
          {showScanner && isSuperAdmin && (
            <Scanner onImport={handleImport} onClose={() => setShowScanner(false)} />
          )}

          {exportPayload && isSuperAdmin && (
            <ExportModal
              account={exportPayload.account}
              uri={exportPayload.uri}
              onClose={() => setExportPayload(null)}
            />
          )}

          {showAdminPanel && isSuperAdmin && (
            <AdminPanel onClose={() => setShowAdminPanel(false)} />
          )}

          {showBgPicker && isSuperAdmin && (
            <BackgroundPickerModal
              savedSettings={savedThemeSettings}
              onPreview={setPreviewThemeSettings}
              onSave={handleSaveThemeSettings}
              onClose={() => {
                setPreviewThemeSettings(null);
                setShowBgPicker(false);
              }}
            />
          )}
        </Suspense>

        <AnimatePresence>
          {showAddModal && isSuperAdmin && (
            <AddAccountModal onAdd={handleAddAccount} onClose={() => setShowAddModal(false)} />
          )}
        </AnimatePresence>

        {/* Toast */}
        <AnimatePresence>
          {toast && (
            <Toast message={toast.message} type={toast.type} onDismiss={dismissToast} />
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}
