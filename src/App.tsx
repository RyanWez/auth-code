import { useState, useEffect, useCallback, useRef } from 'react';
import {
  Shield, Plus, ScanLine, Trash2, QrCode, Copy, Check,
  KeyRound, X, ChevronDown, Lock, Unlock, LogOut, Users, Loader2, GripVertical, Radio
} from 'lucide-react';
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  DragEndEvent,
  DragOverlay,
  defaultDropAnimationSideEffects,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  type NewAccount,
  parseMigrationUrl, parseOtpauthUrl
} from './lib/migration';
import {
  type VaultAccountCode,
  fetchVaultCodes,
  addVaultAccounts,
  deleteVaultAccount,
  reorderVaultAccounts,
  exportVaultAccount,
} from './lib/storage';
import { useAuth } from './lib/auth';
import Scanner from './components/Scanner';
import ExportModal from './components/ExportModal';
import LoginPage from './components/LoginPage';
import AdminPanel from './components/AdminPanel';

// ── Helpers ────────────────────────────────────────────────────────────────

function getAvatarColor(str: string): string {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = str.charCodeAt(i) + ((hash << 5) - hash);
  }
  const colors = [
    '#ef4444', '#f97316', '#f59e0b', '#84cc16',
    '#22c55e', '#14b8a6', '#06b6d4', '#3b82f6',
    '#0ea5e9', '#10b981', '#e11d48', '#d97706',
  ];
  return colors[Math.abs(hash) % colors.length];
}

function formatCode(code: string): string {
  if (code.length === 8) return `${code.slice(0, 4)} ${code.slice(4)}`;
  if (code.length === 6) return `${code.slice(0, 3)} ${code.slice(3)}`;
  return code;
}

// ── AccountCard Component ──────────────────────────────────────────────────

function AccountCard({
  account,
  serverNowSec,
  onDelete,
  onExport,
  readOnly = false,
  dragListeners,
  dragAttributes,
}: {
  account: VaultAccountCode;
  serverNowSec: number;
  onDelete: (id: string) => void;
  onExport: (account: VaultAccountCode) => void;
  readOnly?: boolean;
  dragListeners?: any;
  dragAttributes?: any;
}) {
  const [copied, setCopied] = useState(false);
  const [showActions, setShowActions] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const period = account.period > 0 ? account.period : 30;
  const elapsed = serverNowSec % period;
  const timeLeft = Math.max(1, Math.ceil(period - elapsed));
  const progress = elapsed / period;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(account.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* ignore */ }
  };

  const handleDelete = () => {
    if (confirmDelete) {
      onDelete(account.id);
    } else {
      setConfirmDelete(true);
      setTimeout(() => setConfirmDelete(false), 3000);
    }
  };

  const circumference = 2 * Math.PI * 14;
  const isLow = timeLeft <= 5;
  const displayName = account.issuer || account.name || 'Unknown';

  return (
    <div className="group relative bg-[#0f131f]/80 hover:bg-[#131826] border border-slate-800/80 hover:border-slate-700/80 rounded-xl transition-all duration-200 animate-fade-in-up">
      <div className="px-4 py-3.5">
        <div className="flex items-start gap-3">
          {/* Drag Handle (if not readonly and no active search) */}
          {!readOnly && dragListeners && (
            <div
              {...dragAttributes}
              {...dragListeners}
              className="mt-2.5 cursor-grab active:cursor-grabbing text-slate-600 hover:text-white transition-colors touch-none"
            >
              <GripVertical size={16} />
            </div>
          )}

          {/* Avatar */}
          <div
            className="w-10 h-10 rounded-lg flex items-center justify-center text-sm font-bold shrink-0 mt-0.5"
            style={{ backgroundColor: getAvatarColor(displayName) + '22', color: getAvatarColor(displayName) }}
          >
            {displayName[0]?.toUpperCase() || '?'}
          </div>

          {/* Info */}
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-white truncate">
                  {account.issuer || 'No Issuer'}
                </p>
                <p className="text-xs text-slate-500 truncate">{account.name}</p>
              </div>

              {/* Actions toggle — only for non-readOnly */}
              {!readOnly && (
                <button
                  onClick={() => setShowActions(!showActions)}
                  className="p-1 rounded-md text-slate-500 hover:text-slate-300 hover:bg-slate-800/70 transition-colors opacity-70 group-hover:opacity-100"
                >
                  <ChevronDown size={16} className={`transition-transform ${showActions ? 'rotate-180' : ''}`} />
                </button>
              )}
            </div>

            {/* Code (Server-generated — secretBase32 never sent to browser) */}
            <div className="flex items-center gap-3 mt-2">
              <button
                onClick={handleCopy}
                className="flex items-center gap-2 group/code"
                title="Click to copy"
              >
                <span className={`font-mono text-2xl font-bold tracking-[0.15em] transition-colors ${isLow ? 'text-amber-400' : 'text-white'
                  }`}>
                  {formatCode(account.code)}
                </span>
                <span className="opacity-0 group-hover/code:opacity-100 transition-opacity">
                  {copied ? (
                    <Check size={16} className="text-emerald-400" />
                  ) : (
                    <Copy size={16} className="text-slate-500" />
                  )}
                </span>
              </button>

              <div className="ml-auto shrink-0">
                {/* Circular Timer */}
                <svg width="36" height="36" viewBox="0 0 36 36" className="block">
                  <circle
                    cx="18" cy="18" r="14"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    className="text-slate-800"
                  />
                  <circle
                    cx="18" cy="18" r="14"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeDasharray={circumference}
                    strokeDashoffset={circumference * progress}
                    className={isLow ? 'text-amber-500' : 'text-emerald-500'}
                    transform="rotate(-90 18 18)"
                  />
                  <text
                    x="18" y="18"
                    textAnchor="middle"
                    dominantBaseline="central"
                    className={`text-[10px] font-bold fill-current ${isLow ? 'text-amber-400' : 'text-slate-400'}`}
                    style={{ fontFamily: 'var(--font-mono)' }}
                  >
                    {timeLeft}
                  </text>
                </svg>
              </div>
            </div>
          </div>
        </div>

        {/* Action Buttons — only for non-readOnly */}
        {!readOnly && showActions && (
          <div className="flex items-center gap-2 mt-3 pt-3 border-t border-slate-800/70 animate-fade-in">
            <button
              onClick={() => { onExport(account); setShowActions(false); }}
              className="flex-1 flex items-center justify-center gap-1.5 py-1.5 text-xs font-medium text-slate-300 hover:text-white bg-slate-800/60 hover:bg-slate-800 rounded-lg transition-colors"
            >
              <QrCode size={13} />
              Export QR
            </button>
            <button
              onClick={handleCopy}
              className="flex-1 flex items-center justify-center gap-1.5 py-1.5 text-xs font-medium text-slate-300 hover:text-white bg-slate-800/60 hover:bg-slate-800 rounded-lg transition-colors"
            >
              {copied ? <Check size={13} className="text-emerald-400" /> : <Copy size={13} />}
              {copied ? 'Copied!' : 'Copy Code'}
            </button>
            <button
              onClick={handleDelete}
              className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 text-xs font-medium rounded-lg transition-colors ${confirmDelete
                ? 'text-white bg-red-600 hover:bg-red-500'
                : 'text-slate-300 hover:text-red-400 bg-slate-800/60 hover:bg-red-500/10'
                }`}
            >
              <Trash2 size={13} />
              {confirmDelete ? 'Confirm' : 'Delete'}
            </button>
          </div>
        )}

        {/* Copied Toast */}
        {copied && (
          <div className="absolute top-2 right-2 bg-emerald-600 text-white text-xs font-medium px-2.5 py-1 rounded-lg animate-toast">
            Copied!
          </div>
        )}
      </div>
    </div>
  );
}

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
    'w-full bg-[#090c14] border border-slate-700/80 rounded-lg px-3 py-2.5 text-sm text-white placeholder-slate-600 focus:outline-none focus:border-emerald-500/70 transition-colors';
  const labelClass = 'text-xs font-medium text-slate-400 mb-1 block';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 animate-fade-in"
      style={{ background: 'rgba(0,0,0,0.8)', backdropFilter: 'blur(8px)' }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="w-full max-w-sm bg-[#0f131f] border border-slate-800 rounded-2xl shadow-2xl animate-slide-up">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <KeyRound size={20} className="text-emerald-400" />
            <h2 className="text-lg font-semibold text-white">Add Account</h2>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} autoComplete="off" className="p-5 space-y-4">
          <div>
            <label className={labelClass}>Issuer (optional)</label>
            <input
              type="text"
              value={issuer}
              onChange={e => setIssuer(e.target.value)}
              placeholder="Google, GitHub, etc."
              className={inputClass}
            />
          </div>

          <div>
            <label className={labelClass}>Account Name</label>
            <input
              type="text"
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="user@example.com"
              className={inputClass}
            />
          </div>

          <div>
            <label className={labelClass}>Secret Key (Base32) *</label>
            <input
              type="text"
              value={secret}
              onChange={e => { setSecret(e.target.value); setError(null); }}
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
                onChange={e => setAlgorithm(e.target.value as 'SHA1' | 'SHA256' | 'SHA512')}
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
                onChange={e => setDigits(Number(e.target.value))}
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
                onChange={e => setPeriod(Number(e.target.value))}
                className={inputClass}
              >
                <option value={30}>30s</option>
                <option value={60}>60s</option>
                <option value={90}>90s</option>
              </select>
            </div>
          </div>

          {error && (
            <p className="text-sm text-red-400 bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2">
              {error}
            </p>
          )}

          <button
            type="submit"
            className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold rounded-xl transition-colors"
          >
            Add Account
          </button>
        </form>
      </div>
    </div>
  );
}

// ── Toast Component ────────────────────────────────────────────────────────

function Toast({ message, type, onDismiss }: { message: string; type: 'success' | 'error' | 'info'; onDismiss: () => void }) {
  useEffect(() => {
    const timer = setTimeout(onDismiss, 3000);
    return () => clearTimeout(timer);
  }, [message, onDismiss]);

  const colors = {
    success: 'bg-emerald-600 border-emerald-500/40',
    error: 'bg-red-600 border-red-500/40',
    info: 'bg-slate-800 border-slate-700',
  };

  return (
    <div className={`fixed top-4 left-1/2 -translate-x-1/2 z-[100] px-4 py-2.5 rounded-xl text-white text-sm font-medium shadow-xl border animate-toast ${colors[type]}`}>
      {message}
    </div>
  );
}

// ── SortableAccountWrapper ───────────────────────────────────────────────────

function SortableAccountWrapper({ account, serverNowSec, onDelete, onExport, readOnly }: any) {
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
      <div ref={setNodeRef} style={style} className="opacity-40 scale-95 border-2 border-dashed border-emerald-500/40 bg-emerald-500/5 rounded-xl transition-all duration-200 pointer-events-none">
        <div className="invisible">
          <AccountCard account={account} serverNowSec={serverNowSec} onDelete={onDelete} onExport={onExport} readOnly={readOnly} />
        </div>
      </div>
    );
  }

  return (
    <div ref={setNodeRef} style={style}>
      <AccountCard
        account={account}
        serverNowSec={serverNowSec}
        onDelete={onDelete}
        onExport={onExport}
        readOnly={readOnly}
        dragListeners={listeners}
        dragAttributes={attributes}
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
    handleSessionRevoked,
    logout,
  } = useAuth();

  const [accounts, setAccounts] = useState<VaultAccountCode[]>([]);
  const [showScanner, setShowScanner] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showAdminPanel, setShowAdminPanel] = useState(false);
  const [exportPayload, setExportPayload] = useState<{
    account: { issuer: string; name: string };
    uri: string;
  } | null>(null);
  const [serverNowSec, setServerNowSec] = useState(() => Date.now() / 1000);
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' | 'info' } | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeDragId, setActiveDragId] = useState<string | null>(null);

  const serverOffsetMsRef = useRef(0);
  const lastBucketRef = useRef(Math.floor(Date.now() / 30_000));
  const refreshingRef = useRef(false);

  const isSuperAdmin = role === 'super_admin';
  const isReadOnly = role === 'user';

  // Sortable sensors
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { delay: 150, tolerance: 5 },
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

  // Fetch fresh server-generated OTP codes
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
    const interval = setInterval(tick, 250);
    return () => clearInterval(interval);
  }, [user, role, refreshCodes]);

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
      if (showScanner || showAddModal || showAdminPanel || exportPayload) return;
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
  }, [isReadOnly, showScanner, showAddModal, showAdminPanel, exportPayload, handleImport, showToast]);

  // Filter accounts
  const filteredAccounts = searchQuery
    ? accounts.filter(a =>
      a.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      a.issuer.toLowerCase().includes(searchQuery.toLowerCase())
    )
    : accounts;

  // Handle Drag & Drop events
  const handleDragStart = useCallback((event: DragEndEvent) => {
    setActiveDragId(event.active.id as string);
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
      <div className="min-h-screen bg-[#06080f] flex items-center justify-center">
        <div className="flex flex-col items-center gap-4 animate-fade-in">
          <div className="w-14 h-14 bg-slate-800/80 border border-slate-700/60 rounded-2xl flex items-center justify-center">
            <Shield size={28} className="text-emerald-400" />
          </div>
          <Loader2 size={24} className="text-emerald-400 animate-spin" />
        </div>
      </div>
    );
  }

  // ── Not Logged In ────────────────────────────────────────────────────────
  if (!user || !role) {
    return <LoginPage />;
  }

  // ── Main App (Authenticated) ─────────────────────────────────────────────
  return (
    <div className="min-h-screen bg-[#06080f] text-white">
      <div className={`relative mx-auto px-4 pb-10 ${isSuperAdmin ? 'max-w-xl' : 'max-w-lg'}`}>
        {/* Sticky Header Section */}
        <div className="sticky top-0 z-20 bg-[#06080f] pt-[max(1.5rem,env(safe-area-inset-top))] pb-2">
          {/* Header */}
          <header className="mb-4">
            <div className="flex items-center justify-between gap-2 mb-1">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 bg-slate-800/80 border border-slate-700/60 rounded-xl flex items-center justify-center shrink-0">
                  <Shield size={21} className="text-emerald-400" />
                </div>
                <div className="min-w-0">
                  <h1 className="text-xl font-bold text-white tracking-tight">Auth Vault</h1>
                  <p className="text-xs text-slate-400 truncate">
                    {isSuperAdmin ? (
                      <span className="text-amber-400/90">Super Admin{user.email ? ` • ${user.email}` : ''}</span>
                    ) : (
                      <span>{user.email}</span>
                    )}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {/* Admin-only buttons */}
                {isSuperAdmin && (
                  <>
                    <button
                      onClick={() => setShowAdminPanel(true)}
                      className="flex items-center gap-1.5 px-3 py-2 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/25 text-amber-300 text-xs font-medium rounded-lg transition-colors"
                      title="Open Admin Console"
                    >
                      <Users size={15} />
                      <span className="hidden sm:inline">Admin</span>
                    </button>
                    <button
                      onClick={() => setShowScanner(true)}
                      className="flex items-center gap-1.5 px-3 py-2 bg-slate-800/80 hover:bg-slate-700/80 border border-slate-700/70 text-slate-200 text-xs font-medium rounded-lg transition-colors"
                      title="Import from QR code"
                    >
                      <ScanLine size={15} />
                      <span className="hidden sm:inline">Import</span>
                    </button>
                    <button
                      onClick={() => setShowAddModal(true)}
                      className="flex items-center gap-1.5 px-3 py-2 bg-emerald-600/90 hover:bg-emerald-500 text-white text-xs font-medium rounded-lg transition-colors"
                      title="Add account manually"
                    >
                      <Plus size={15} />
                      <span className="hidden sm:inline">Add</span>
                    </button>
                  </>
                )}

                {/* Logout button */}
                <button
                  onClick={logout}
                  className="flex items-center gap-1.5 px-3 py-2 bg-slate-900 hover:bg-red-500/15 border border-slate-800 hover:border-red-500/25 text-slate-400 hover:text-red-400 text-xs font-medium rounded-lg transition-colors"
                  title="Sign out"
                >
                  <LogOut size={15} />
                </button>
              </div>
            </div>
          </header>

          {/* Status Badge */}
          <div className="flex items-center justify-between gap-2 mb-3 px-3 py-2 bg-[#0f131f] border border-slate-800/80 rounded-lg">
            <div className="flex items-center gap-2 min-w-0">
              <Lock size={13} className="text-emerald-400 shrink-0" />
              <span className="text-xs text-slate-300 truncate">
                {isSuperAdmin
                  ? `Server-encrypted vault • ${accounts.length} account${accounts.length !== 1 ? 's' : ''}`
                  : `${accounts.length} account${accounts.length !== 1 ? 's' : ''} • View & Copy only`
                }
              </span>
            </div>
            <span
              className={`shrink-0 inline-flex items-center gap-1 text-[11px] font-medium ${
                sseConnected ? 'text-emerald-400' : 'text-slate-500'
              }`}
              title={sseConnected ? 'Connected to live session security stream' : 'Connecting...'}
            >
              <Radio size={11} />
              {sseConnected ? 'Live' : 'Syncing'}
            </span>
          </div>

          {/* Search */}
          {accounts.length > 3 && (
            <div className="mb-2">
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="Search accounts..."
                className="w-full bg-[#0f131f] border border-slate-800 rounded-xl px-4 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-slate-600 transition-colors"
              />
            </div>
          )}

          {/* Bottom fade edge */}
          <div className="h-2 bg-gradient-to-b from-[#06080f] to-transparent -mb-2" />
        </div>

        {/* Loading Vault */}
        {!loaded && (
          <div className="flex items-center justify-center py-16">
            <Loader2 size={24} className="text-emerald-400 animate-spin" />
          </div>
        )}

        {/* Account List */}
        {loaded && accounts.length > 0 && (
          <div className="space-y-2.5">
            {searchQuery || isReadOnly ? (
              filteredAccounts.map((account, index) => (
                <div key={account.id} style={{ animationDelay: `${index * 40}ms` }}>
                  <AccountCard
                    account={account}
                    serverNowSec={serverNowSec}
                    onDelete={handleDeleteAccount}
                    onExport={handleExportAccount}
                    readOnly={isReadOnly}
                  />
                </div>
              ))
            ) : (
              <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                onDragStart={handleDragStart}
                onDragEnd={handleDragEnd}
                onDragCancel={handleDragCancel}
              >
                <SortableContext items={accounts.map(a => a.id)} strategy={verticalListSortingStrategy}>
                  {accounts.map((account) => (
                    <SortableAccountWrapper
                      key={account.id}
                      account={account}
                      serverNowSec={serverNowSec}
                      onDelete={handleDeleteAccount}
                      onExport={handleExportAccount}
                      readOnly={isReadOnly}
                    />
                  ))}
                </SortableContext>

                <DragOverlay dropAnimation={dropAnimationConfig}>
                  {activeDragId ? (
                    <div className="shadow-2xl ring-2 ring-emerald-500/50 rounded-xl scale-[1.02] cursor-grabbing transition-transform">
                      <AccountCard
                        account={accounts.find(a => a.id === activeDragId)!}
                        serverNowSec={serverNowSec}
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
              <div className="text-center py-8">
                <p className="text-sm text-slate-500">No accounts match "{searchQuery}"</p>
              </div>
            )}
          </div>
        )}

        {/* Empty State */}
        {loaded && accounts.length === 0 && (
          <div className="text-center py-16 animate-fade-in-up">
            <div className="w-20 h-20 bg-[#0f131f] border border-slate-800 rounded-2xl flex items-center justify-center mx-auto mb-5">
              <Unlock size={36} className="text-slate-700" />
            </div>
            <h3 className="text-lg font-semibold text-slate-300 mb-2">No accounts yet</h3>
            {isSuperAdmin ? (
              <>
                <p className="text-sm text-slate-500 max-w-xs mx-auto mb-6 leading-relaxed">
                  Import accounts from Google Authenticator or add them manually to get started.
                </p>
                <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
                  <button
                    onClick={() => setShowScanner(true)}
                    className="flex items-center gap-2 px-5 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold rounded-xl transition-colors"
                  >
                    <ScanLine size={18} />
                    Import QR Code
                  </button>
                  <button
                    onClick={() => setShowAddModal(true)}
                    className="flex items-center gap-2 px-5 py-2.5 bg-slate-800/80 hover:bg-slate-800 border border-slate-700/60 text-slate-200 text-sm font-medium rounded-xl transition-colors"
                  >
                    <Plus size={18} />
                    Add Manually
                  </button>
                </div>
                <div className="mt-8 p-4 bg-[#0f131f] border border-slate-800/70 rounded-xl max-w-sm mx-auto">
                  <h4 className="text-xs font-semibold text-slate-300 mb-2">Quick Import</h4>
                  <p className="text-xs text-slate-500 leading-relaxed">
                    You can also paste an <code className="text-emerald-400 bg-emerald-500/10 px-1 py-0.5 rounded">otpauth-migration://</code> or{' '}
                    <code className="text-emerald-400 bg-emerald-500/10 px-1 py-0.5 rounded">otpauth://</code> URL anywhere on this page to import accounts instantly.
                  </p>
                </div>
              </>
            ) : (
              <p className="text-sm text-slate-500 max-w-xs mx-auto leading-relaxed">
                No accounts have been assigned to you yet. Contact your administrator.
              </p>
            )}
          </div>
        )}

        {/* Footer */}
        {accounts.length > 0 && (
          <div className="mt-6 text-center">
            <p className="text-xs text-slate-600">
              {isSuperAdmin
                ? 'Codes generated server-side • Click code to copy • Paste URLs to quick-import'
                : 'Codes generated server-side • Click code to copy'
              }
            </p>
          </div>
        )}
      </div>

      {/* Modals */}
      {showScanner && isSuperAdmin && (
        <Scanner onImport={handleImport} onClose={() => setShowScanner(false)} />
      )}

      {showAddModal && isSuperAdmin && (
        <AddAccountModal onAdd={handleAddAccount} onClose={() => setShowAddModal(false)} />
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

      {/* Toast */}
      {toast && (
        <Toast
          message={toast.message}
          type={toast.type}
          onDismiss={dismissToast}
        />
      )}
    </div>
  );
}
