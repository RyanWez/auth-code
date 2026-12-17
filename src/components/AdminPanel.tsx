import { useState, useEffect, useCallback, useMemo } from 'react';
import {
    Users, UserPlus, Trash2, X, Loader2, Mail, KeyRound,
    Shield, Eye, EyeOff, AlertCircle, Check, RefreshCw,
    Search, Globe, LogOut, Ban, Lock, Unlock, ChevronDown,
    ChevronUp, Monitor, Clock, Sparkles
} from 'lucide-react';
import {
    useAuth,
    type ManagedUser,
    type ManageUserAction,
    type UserSessionInfo,
} from '../lib/auth';

const MIN_PASSWORD_LENGTH = 12;

type StatusFilter = 'all' | 'online' | 'active' | 'disabled' | 'banned';

function generateStrongPassword(length = 16): string {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*_-';
    const bytes = crypto.getRandomValues(new Uint8Array(length));
    let out = '';
    for (let i = 0; i < length; i++) {
        out += chars[bytes[i] % chars.length];
    }
    return out;
}

function formatDate(dateStr: string | null): string {
    if (!dateStr) return 'Never';
    const date = new Date(dateStr);
    if (Number.isNaN(date.getTime())) return '—';
    return date.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
    });
}

function formatRelativeTime(dateStr: string | null): string {
    if (!dateStr) return 'Never active';
    const ts = Date.parse(dateStr);
    if (Number.isNaN(ts)) return '—';
    const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diffSec < 30) return 'Just now';
    if (diffSec < 60) return `${diffSec}s ago`;
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h ago`;
    const diffDays = Math.floor(diffHr / 24);
    return `${diffDays}d ago`;
}

function summarizeUserAgent(ua: string | null): string {
    if (!ua) return 'Unknown client';
    let browser = 'Browser';
    if (/Edg\//.test(ua)) browser = 'Edge';
    else if (/Chrome\//.test(ua)) browser = 'Chrome';
    else if (/Firefox\//.test(ua)) browser = 'Firefox';
    else if (/Safari\//.test(ua) && !/Chrome\//.test(ua)) browser = 'Safari';

    let os = '';
    if (/Windows/.test(ua)) os = 'Windows';
    else if (/Mac OS X|Macintosh/.test(ua)) os = 'macOS';
    else if (/Android/.test(ua)) os = 'Android';
    else if (/iPhone|iPad/.test(ua)) os = 'iOS';
    else if (/Linux/.test(ua)) os = 'Linux';

    return os ? `${browser} · ${os}` : browser;
}

export default function AdminPanel({ onClose }: { onClose: () => void }) {
    const {
        user: currentUser,
        role,
        createUser,
        deleteUser,
        listManagedUsers,
        manageUserStatus,
    } = useAuth();

    const [users, setUsers] = useState<ManagedUser[]>([]);
    const [loadingUsers, setLoadingUsers] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [panelError, setPanelError] = useState<string | null>(null);
    const [panelNotice, setPanelNotice] = useState<string | null>(null);

    // Search & filter
    const [searchQuery, setSearchQuery] = useState('');
    const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

    // Expandable IP history per user
    const [expandedUserIds, setExpandedUserIds] = useState<Set<string>>(() => new Set());

    // Collapsible Create User drawer
    const [showCreateDrawer, setShowCreateDrawer] = useState(false);
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [creating, setCreating] = useState(false);
    const [createError, setCreateError] = useState<string | null>(null);

    // Action dialog (Disable / Ban reason confirmation)
    const [pendingAction, setPendingAction] = useState<{
        user: ManagedUser;
        action: 'disable' | 'ban';
    } | null>(null);
    const [actionReason, setActionReason] = useState('');

    // Busy states
    const [busyUserKey, setBusyUserKey] = useState<string | null>(null);
    const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

    const fetchUsers = useCallback(
        async (silent = false) => {
            if (role !== 'super_admin') return;
            if (silent) setRefreshing(true);
            else setLoadingUsers(true);
            setPanelError(null);

            const { users: loadedUsers, error } = await listManagedUsers();
            if (error) {
                setPanelError(error);
            } else {
                setUsers(loadedUsers);
            }

            setLoadingUsers(false);
            setRefreshing(false);
        },
        [role, listManagedUsers]
    );

    useEffect(() => {
        if (role !== 'super_admin') return;
        void fetchUsers(false);

        // Auto-refresh online status & IPs every 60s while console is open
        // (paused while the tab is hidden to save Supabase quota)
        const interval = setInterval(() => {
            if (document.visibilityState === 'visible') {
                void fetchUsers(true);
            }
        }, 60_000);

        return () => clearInterval(interval);
    }, [role, fetchUsers]);

    // Close on Escape
    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                if (pendingAction) {
                    setPendingAction(null);
                    setActionReason('');
                } else {
                    onClose();
                }
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [onClose, pendingAction]);

    // Metrics
    const counts = useMemo(() => {
        let online = 0;
        let active = 0;
        let disabled = 0;
        let banned = 0;
        for (const u of users) {
            if (u.is_online) online += 1;
            if (u.status === 'active') active += 1;
            else if (u.status === 'disabled') disabled += 1;
            else if (u.status === 'banned') banned += 1;
        }
        return { total: users.length, online, active, disabled, banned };
    }, [users]);

    // Filtered list (matches email OR any known IP address)
    const filteredUsers = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        return users.filter((u) => {
            if (statusFilter === 'online' && !u.is_online) return false;
            if (statusFilter === 'active' && u.status !== 'active') return false;
            if (statusFilter === 'disabled' && u.status !== 'disabled') return false;
            if (statusFilter === 'banned' && u.status !== 'banned') return false;

            if (!q) return true;
            if (u.email.toLowerCase().includes(q)) return true;
            if (u.last_ip && u.last_ip.toLowerCase().includes(q)) return true;
            return u.sessions.some((s) => s.ip_address.toLowerCase().includes(q));
        });
    }, [users, searchQuery, statusFilter]);

    // Guard AFTER all hooks (React Rules of Hooks)
    if (role !== 'super_admin') return null;

    const showNotice = (msg: string) => {
        setPanelNotice(msg);
        setTimeout(() => {
            setPanelNotice((prev) => (prev === msg ? null : prev));
        }, 4000);
    };

    const toggleExpandIps = (userId: string) => {
        setExpandedUserIds((prev) => {
            const next = new Set(prev);
            if (next.has(userId)) next.delete(userId);
            else next.add(userId);
            return next;
        });
    };

    const handleCreateUser = async (e: React.FormEvent) => {
        e.preventDefault();
        setCreateError(null);

        const trimmedEmail = email.trim();
        if (!trimmedEmail || !password) {
            setCreateError('Please fill in both email and password.');
            return;
        }
        if (password.length < MIN_PASSWORD_LENGTH) {
            setCreateError(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
            return;
        }

        setCreating(true);
        const err = await createUser(trimmedEmail, password);
        setCreating(false);

        if (err) {
            setCreateError(err);
            return;
        }

        setEmail('');
        setPassword('');
        setShowPassword(false);
        setShowCreateDrawer(false);
        showNotice(`Created user ${trimmedEmail}`);
        await fetchUsers(true);
    };

    const executeStatusAction = async (
        target: ManagedUser,
        action: ManageUserAction,
        reason?: string
    ) => {
        setPanelError(null);
        setBusyUserKey(`${target.id}:${action}`);

        const err = await manageUserStatus(target.id, action, reason);
        setBusyUserKey(null);

        if (err) {
            setPanelError(err);
            return;
        }

        const verbMap: Record<ManageUserAction, string> = {
            kick: `Kicked ${target.email} — active sessions terminated immediately`,
            disable: `Disabled ${target.email} — signed out & login blocked`,
            ban: `Banned ${target.email} — signed out & access permanently revoked`,
            activate: `Restored active access for ${target.email}`,
        };
        showNotice(verbMap[action]);
        await fetchUsers(true);
    };

    const handleConfirmReasonAction = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!pendingAction) return;
        const { user, action } = pendingAction;
        const reason = actionReason.trim() || undefined;
        setPendingAction(null);
        setActionReason('');
        await executeStatusAction(user, action, reason);
    };

    const handleDeleteUser = async (target: ManagedUser) => {
        setPanelError(null);
        if (target.id === currentUser?.id || target.role === 'super_admin') {
            setPanelError('Super Admin accounts cannot be deleted from this console.');
            return;
        }

        if (confirmDeleteId !== target.id) {
            setConfirmDeleteId(target.id);
            setTimeout(() => {
                setConfirmDeleteId((prev) => (prev === target.id ? null : prev));
            }, 3500);
            return;
        }

        setBusyUserKey(`${target.id}:delete`);
        const err = await deleteUser(target.id);
        setBusyUserKey(null);
        setConfirmDeleteId(null);

        if (err) {
            setPanelError(err);
            return;
        }

        setUsers((prev) => prev.filter((u) => u.id !== target.id));
        showNotice(`Permanently deleted ${target.email}`);
    };

    const filterTabs: { id: StatusFilter; label: string; count: number }[] = [
        { id: 'all', label: 'All', count: counts.total },
        { id: 'online', label: 'Online', count: counts.online },
        { id: 'active', label: 'Active', count: counts.active },
        { id: 'disabled', label: 'Disabled', count: counts.disabled },
        { id: 'banned', label: 'Banned', count: counts.banned },
    ];

    return (
        <div
            className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-6 animate-fade-in"
            style={{ background: 'rgba(4, 6, 12, 0.84)', backdropFilter: 'blur(10px)' }}
            onClick={(e) => {
                if (e.target === e.currentTarget) onClose();
            }}
        >
            <div className="w-full max-w-5xl h-[92vh] sm:h-[86vh] bg-[#0b0e16] border border-slate-800/90 rounded-2xl shadow-2xl animate-slide-up overflow-hidden flex flex-col">
                {/* ── Top Console Header ───────────────────────────────────────── */}
                <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 bg-[#0f131f] border-b border-slate-800/80 shrink-0">
                    <div className="flex items-center gap-3 min-w-0">
                        <div className="w-9 h-9 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center shrink-0">
                            <Shield size={18} className="text-amber-400" />
                        </div>
                        <div className="min-w-0">
                            <h2 className="text-base sm:text-lg font-semibold text-white tracking-tight">
                                Admin Console
                            </h2>
                            <p className="text-xs text-slate-400">
                                {counts.total} {counts.total === 1 ? 'account' : 'accounts'} ·{' '}
                                <span className="text-emerald-400">{counts.online} online</span>
                                {counts.disabled > 0 && (
                                    <>
                                        {' '}· <span className="text-amber-400">{counts.disabled} disabled</span>
                                    </>
                                )}
                                {counts.banned > 0 && (
                                    <>
                                        {' '}· <span className="text-red-400">{counts.banned} banned</span>
                                    </>
                                )}
                            </p>
                        </div>
                    </div>

                    <div className="flex items-center gap-2">
                        <button
                            onClick={() => {
                                setShowCreateDrawer((v) => !v);
                                setCreateError(null);
                            }}
                            className={`flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors ${
                                showCreateDrawer
                                    ? 'bg-slate-800 text-slate-200 border border-slate-700'
                                    : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                            }`}
                        >
                            <UserPlus size={14} />
                            <span>{showCreateDrawer ? 'Close Form' : 'New User'}</span>
                        </button>

                        <button
                            onClick={() => void fetchUsers(true)}
                            disabled={refreshing}
                            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/80 border border-slate-800 transition-colors disabled:opacity-50"
                            title="Refresh users & IPs"
                        >
                            <RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} />
                        </button>

                        <button
                            onClick={onClose}
                            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/80 transition-colors"
                            title="Close (Esc)"
                        >
                            <X size={18} />
                        </button>
                    </div>
                </div>

                {/* ── Collapsible Create User Bar ──────────────────────────────── */}
                {showCreateDrawer && (
                    <div className="px-6 py-4 bg-[#101524] border-b border-slate-800/80 shrink-0 animate-fade-in">
                        <form
                            onSubmit={handleCreateUser}
                            autoComplete="off"
                            className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
                        >
                            <div className="md:col-span-5">
                                <label className="text-xs font-medium text-slate-400 mb-1.5 block">
                                    New User Email
                                </label>
                                <div className="relative">
                                    <Mail
                                        size={15}
                                        className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500"
                                    />
                                    <input
                                        type="email"
                                        name="create-vault-user-email"
                                        autoComplete="off"
                                        value={email}
                                        onChange={(e) => {
                                            setEmail(e.target.value);
                                            setCreateError(null);
                                        }}
                                        placeholder="member@company.com"
                                        className="w-full bg-[#090c14] border border-slate-700/80 rounded-lg pl-9 pr-3 py-2.5 text-sm text-white placeholder-slate-600 focus:outline-none focus:border-emerald-500/70 transition-colors"
                                    />
                                </div>
                            </div>

                            <div className="md:col-span-5">
                                <div className="flex items-center justify-between mb-1.5">
                                    <label className="text-xs font-medium text-slate-400">
                                        Temporary Password (min {MIN_PASSWORD_LENGTH} chars)
                                    </label>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setPassword(generateStrongPassword(16));
                                            setShowPassword(true);
                                            setCreateError(null);
                                        }}
                                        className="flex items-center gap-1 text-[11px] font-medium text-emerald-400 hover:text-emerald-300 transition-colors"
                                    >
                                        <Sparkles size={11} />
                                        Generate
                                    </button>
                                </div>
                                <div className="relative">
                                    <KeyRound
                                        size={15}
                                        className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500"
                                    />
                                    <input
                                        type={showPassword ? 'text' : 'password'}
                                        name="create-vault-user-password"
                                        autoComplete="new-password"
                                        value={password}
                                        onChange={(e) => {
                                            setPassword(e.target.value);
                                            setCreateError(null);
                                        }}
                                        placeholder={`At least ${MIN_PASSWORD_LENGTH} characters`}
                                        className="w-full bg-[#090c14] border border-slate-700/80 rounded-lg pl-9 pr-9 py-2.5 text-sm text-white placeholder-slate-600 font-mono focus:outline-none focus:border-emerald-500/70 transition-colors"
                                    />
                                    <button
                                        type="button"
                                        onClick={() => setShowPassword(!showPassword)}
                                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300"
                                    >
                                        {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                                    </button>
                                </div>
                            </div>

                            <div className="md:col-span-2">
                                <button
                                    type="submit"
                                    disabled={creating}
                                    className="w-full py-2.5 px-4 bg-emerald-600 hover:bg-emerald-500 disabled:bg-emerald-600/40 disabled:cursor-not-allowed text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2"
                                >
                                    {creating ? (
                                        <Loader2 size={16} className="animate-spin" />
                                    ) : (
                                        <>
                                            <UserPlus size={15} />
                                            Create
                                        </>
                                    )}
                                </button>
                            </div>
                        </form>

                        {createError && (
                            <div className="mt-3 flex items-center gap-2 bg-red-500/10 border border-red-500/25 rounded-lg px-3 py-2">
                                <AlertCircle size={14} className="text-red-400 shrink-0" />
                                <p className="text-xs text-red-300">{createError}</p>
                            </div>
                        )}
                    </div>
                )}

                {/* ── Search & Status Filter Toolbar ───────────────────────────── */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-6 py-3.5 border-b border-slate-800/70 bg-[#0d101a] shrink-0">
                    <div className="relative flex-1 max-w-md">
                        <Search
                            size={15}
                            className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500"
                        />
                        <input
                            type="text"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            placeholder="Search by email or IP address..."
                            className="w-full bg-[#090c14] border border-slate-800 rounded-lg pl-9 pr-3 py-2 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-slate-600 transition-colors"
                        />
                    </div>

                    <div className="flex items-center gap-1 overflow-x-auto pb-0.5 sm:pb-0">
                        {filterTabs.map((tab) => (
                            <button
                                key={tab.id}
                                onClick={() => setStatusFilter(tab.id)}
                                className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors flex items-center gap-1.5 ${
                                    statusFilter === tab.id
                                        ? 'bg-slate-800 text-white border border-slate-700'
                                        : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/40 border border-transparent'
                                }`}
                            >
                                <span>{tab.label}</span>
                                <span className="text-[11px] text-slate-500">{tab.count}</span>
                            </button>
                        ))}
                    </div>
                </div>

                {/* ── Inline Alerts ────────────────────────────────────────────── */}
                {(panelError || panelNotice) && (
                    <div className="px-6 pt-3 shrink-0">
                        {panelError && (
                            <div className="flex items-center justify-between gap-2 bg-red-500/10 border border-red-500/25 rounded-lg px-3.5 py-2.5">
                                <div className="flex items-center gap-2 min-w-0">
                                    <AlertCircle size={15} className="text-red-400 shrink-0" />
                                    <p className="text-xs text-red-300 truncate">{panelError}</p>
                                </div>
                                <button
                                    onClick={() => setPanelError(null)}
                                    className="text-red-400/70 hover:text-red-300"
                                >
                                    <X size={14} />
                                </button>
                            </div>
                        )}
                        {panelNotice && !panelError && (
                            <div className="flex items-center gap-2 bg-emerald-500/10 border border-emerald-500/25 rounded-lg px-3.5 py-2.5">
                                <Check size={15} className="text-emerald-400 shrink-0" />
                                <p className="text-xs text-emerald-300">{panelNotice}</p>
                            </div>
                        )}
                    </div>
                )}

                {/* ── User Directory & Controls ────────────────────────────────── */}
                <div className="flex-1 overflow-y-auto px-6 py-4">
                    {loadingUsers ? (
                        <div className="flex flex-col items-center justify-center py-20 gap-3">
                            <Loader2 size={26} className="text-emerald-400 animate-spin" />
                            <p className="text-xs text-slate-500">Loading accounts & live sessions...</p>
                        </div>
                    ) : filteredUsers.length === 0 ? (
                        <div className="text-center py-20">
                            <Users size={34} className="text-slate-700 mx-auto mb-3" />
                            <p className="text-sm text-slate-400">
                                {users.length === 0
                                    ? 'No accounts yet'
                                    : 'No accounts match the current filter'}
                            </p>
                            {searchQuery && (
                                <button
                                    onClick={() => {
                                        setSearchQuery('');
                                        setStatusFilter('all');
                                    }}
                                    className="mt-3 text-xs text-emerald-400 hover:text-emerald-300"
                                >
                                    Clear filters
                                </button>
                            )}
                        </div>
                    ) : (
                        <div className="space-y-2.5">
                            {/* Desktop Column Labels */}
                            <div className="hidden lg:grid lg:grid-cols-12 gap-4 px-4 pb-1 text-[11px] font-medium uppercase tracking-wider text-slate-500">
                                <div className="col-span-4">Account</div>
                                <div className="col-span-2">Status</div>
                                <div className="col-span-3">Active / Known IPs</div>
                                <div className="col-span-3 text-right">Controls</div>
                            </div>

                            {filteredUsers.map((u) => {
                                const isSelf = u.id === currentUser?.id;
                                const isAdminAccount = u.role === 'super_admin';
                                const canManage = !isSelf && !isAdminAccount;
                                const isExpanded = expandedUserIds.has(u.id);
                                const isBusy = busyUserKey?.startsWith(`${u.id}:`) ?? false;

                                return (
                                    <div
                                        key={u.id}
                                        className="bg-[#0f131f] border border-slate-800/80 hover:border-slate-700/80 rounded-xl transition-colors overflow-hidden"
                                    >
                                        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center px-4 py-3.5">
                                            {/* Col 1: Account Identity */}
                                            <div className="lg:col-span-4 flex items-center gap-3 min-w-0">
                                                <div className="relative shrink-0">
                                                    <div className="w-9 h-9 rounded-lg bg-slate-800/90 border border-slate-700/60 flex items-center justify-center text-xs font-bold text-slate-200 uppercase">
                                                        {u.email[0] || '?'}
                                                    </div>
                                                    <span
                                                        className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-[#0f131f] ${
                                                            u.is_online ? 'bg-emerald-400' : 'bg-slate-600'
                                                        }`}
                                                        title={u.is_online ? 'Online (active in last 7 min)' : 'Offline'}
                                                    />
                                                </div>

                                                <div className="min-w-0">
                                                    <div className="flex items-center gap-1.5 flex-wrap">
                                                        <p className="text-sm font-medium text-white truncate">
                                                            {u.email}
                                                        </p>
                                                        {isSelf && (
                                                            <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700">
                                                                You
                                                            </span>
                                                        )}
                                                        <span
                                                            className={`text-[10px] font-medium px-1.5 py-0.5 rounded border ${
                                                                isAdminAccount
                                                                    ? 'bg-amber-500/10 text-amber-300 border-amber-500/25'
                                                                    : 'bg-slate-800/70 text-slate-400 border-slate-700/60'
                                                            }`}
                                                        >
                                                            {isAdminAccount ? 'Super Admin' : 'User'}
                                                        </span>
                                                    </div>
                                                    <p className="text-xs text-slate-500 mt-0.5">
                                                        Joined {formatDate(u.created_at)}
                                                    </p>
                                                </div>
                                            </div>

                                            {/* Col 2: Status & Presence */}
                                            <div className="lg:col-span-2 flex flex-col items-start gap-1">
                                                <div className="flex items-center gap-2">
                                                    <span
                                                        className={`inline-flex items-center gap-1.5 text-xs font-medium px-2 py-0.5 rounded-md border ${
                                                            u.status === 'banned'
                                                                ? 'bg-red-500/10 text-red-300 border-red-500/25'
                                                                : u.status === 'disabled'
                                                                ? 'bg-amber-500/10 text-amber-300 border-amber-500/25'
                                                                : 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25'
                                                        }`}
                                                    >
                                                        {u.status === 'banned'
                                                            ? 'Banned'
                                                            : u.status === 'disabled'
                                                            ? 'Disabled'
                                                            : 'Active'}
                                                    </span>
                                                    {u.is_online && (
                                                        <span className="text-[11px] font-medium text-emerald-400">
                                                            Live
                                                        </span>
                                                    )}
                                                </div>
                                                <p className="text-[11px] text-slate-500 flex items-center gap-1">
                                                    <Clock size={11} />
                                                    {formatRelativeTime(u.last_seen_at)}
                                                </p>
                                                {u.status_reason && (
                                                    <p
                                                        className="text-[11px] text-slate-400 truncate max-w-full"
                                                        title={u.status_reason}
                                                    >
                                                        “{u.status_reason}”
                                                    </p>
                                                )}
                                            </div>

                                            {/* Col 3: IP Addresses */}
                                            <div className="lg:col-span-3 flex items-center justify-between lg:justify-start gap-2 min-w-0">
                                                <div className="min-w-0">
                                                    <div className="flex items-center gap-1.5">
                                                        <Globe size={13} className="text-slate-500 shrink-0" />
                                                        <span className="font-mono text-xs text-slate-200 truncate">
                                                            {u.last_ip || 'No IP recorded'}
                                                        </span>
                                                    </div>
                                                    <p className="text-[11px] text-slate-500 mt-0.5">
                                                        {u.sessions.length}{' '}
                                                        {u.sessions.length === 1 ? 'IP tracked' : 'IPs tracked'}
                                                    </p>
                                                </div>

                                                {u.sessions.length > 0 && (
                                                    <button
                                                        onClick={() => toggleExpandIps(u.id)}
                                                        className="shrink-0 flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium text-slate-300 bg-slate-800/80 hover:bg-slate-700/80 border border-slate-700/70 transition-colors"
                                                    >
                                                        <span>IPs</span>
                                                        {isExpanded ? (
                                                            <ChevronUp size={12} />
                                                        ) : (
                                                            <ChevronDown size={12} />
                                                        )}
                                                    </button>
                                                )}
                                            </div>

                                            {/* Col 4: Account Controls */}
                                            <div className="lg:col-span-3 flex items-center justify-start lg:justify-end gap-1.5 flex-wrap">
                                                {canManage ? (
                                                    <>
                                                        {/* Kick (force sign out active SSE sessions) */}
                                                        <button
                                                            onClick={() => void executeStatusAction(u, 'kick')}
                                                            disabled={isBusy}
                                                            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-200 bg-slate-800/80 hover:bg-slate-700 border border-slate-700/70 transition-colors disabled:opacity-40"
                                                            title="Kick active sessions immediately via SSE"
                                                        >
                                                            {busyUserKey === `${u.id}:kick` ? (
                                                                <Loader2 size={13} className="animate-spin" />
                                                            ) : (
                                                                <LogOut size={13} className="text-amber-400" />
                                                            )}
                                                            <span>Kick</span>
                                                        </button>

                                                        {/* Disable / Enable */}
                                                        {u.status === 'active' ? (
                                                            <button
                                                                onClick={() => {
                                                                    setPendingAction({ user: u, action: 'disable' });
                                                                    setActionReason('');
                                                                }}
                                                                disabled={isBusy}
                                                                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-amber-300 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/25 transition-colors disabled:opacity-40"
                                                                title="Temporarily disable account & disconnect"
                                                            >
                                                                <Lock size={13} />
                                                                <span>Disable</span>
                                                            </button>
                                                        ) : (
                                                            <button
                                                                onClick={() => void executeStatusAction(u, 'activate')}
                                                                disabled={isBusy}
                                                                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-emerald-300 bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/25 transition-colors disabled:opacity-40"
                                                                title={
                                                                    u.status === 'banned'
                                                                        ? 'Unban account'
                                                                        : 'Re-enable account'
                                                                }
                                                            >
                                                                {busyUserKey === `${u.id}:activate` ? (
                                                                    <Loader2 size={13} className="animate-spin" />
                                                                ) : (
                                                                    <Unlock size={13} />
                                                                )}
                                                                <span>
                                                                    {u.status === 'banned' ? 'Unban' : 'Enable'}
                                                                </span>
                                                            </button>
                                                        )}

                                                        {/* Ban */}
                                                        {u.status !== 'banned' && (
                                                            <button
                                                                onClick={() => {
                                                                    setPendingAction({ user: u, action: 'ban' });
                                                                    setActionReason('');
                                                                }}
                                                                disabled={isBusy}
                                                                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-red-300 bg-red-500/10 hover:bg-red-500/20 border border-red-500/25 transition-colors disabled:opacity-40"
                                                                title="Ban account & immediately terminate access"
                                                            >
                                                                <Ban size={13} />
                                                                <span>Ban</span>
                                                            </button>
                                                        )}

                                                        {/* Permanent Delete */}
                                                        <button
                                                            onClick={() => void handleDeleteUser(u)}
                                                            disabled={isBusy}
                                                            className={`p-1.5 rounded-lg border transition-colors disabled:opacity-40 ${
                                                                confirmDeleteId === u.id
                                                                    ? 'text-white bg-red-600 hover:bg-red-500 border-red-500'
                                                                    : 'text-slate-400 hover:text-red-400 bg-slate-800/50 hover:bg-red-500/10 border-slate-800 hover:border-red-500/25'
                                                            }`}
                                                            title={
                                                                confirmDeleteId === u.id
                                                                    ? 'Click again to permanently delete'
                                                                    : 'Permanently delete user'
                                                            }
                                                        >
                                                            {busyUserKey === `${u.id}:delete` ? (
                                                                <Loader2 size={14} className="animate-spin" />
                                                            ) : (
                                                                <Trash2 size={14} />
                                                            )}
                                                        </button>
                                                    </>
                                                ) : (
                                                    <span
                                                        className="inline-flex items-center gap-1.5 text-xs text-amber-400/70 px-2.5 py-1.5 rounded-lg bg-amber-500/5 border border-amber-500/15"
                                                        title="Protected Super Admin account"
                                                    >
                                                        <Shield size={13} />
                                                        Protected
                                                    </span>
                                                )}
                                            </div>
                                        </div>

                                        {/* Expandable IP & Session History Table */}
                                        {isExpanded && (
                                            <div className="px-4 py-3 bg-[#090c14] border-t border-slate-800/80 animate-fade-in">
                                                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
                                                    IP &amp; Session Activity ({u.sessions.length})
                                                </p>
                                                <div className="overflow-x-auto">
                                                    <table className="w-full text-left border-collapse">
                                                        <thead>
                                                            <tr className="text-[11px] text-slate-500 border-b border-slate-800/70">
                                                                <th className="py-1.5 pr-4 font-medium">IP Address</th>
                                                                <th className="py-1.5 pr-4 font-medium">Device / Client</th>
                                                                <th className="py-1.5 pr-4 font-medium">State</th>
                                                                <th className="py-1.5 pr-4 font-medium">First Seen</th>
                                                                <th className="py-1.5 font-medium">Last Active</th>
                                                            </tr>
                                                        </thead>
                                                        <tbody className="divide-y divide-slate-800/50 text-xs">
                                                            {u.sessions.map((s: UserSessionInfo) => (
                                                                <tr key={s.id} className="text-slate-300">
                                                                    <td className="py-2 pr-4 font-mono text-white whitespace-nowrap">
                                                                        {s.ip_address}
                                                                    </td>
                                                                    <td
                                                                        className="py-2 pr-4 text-slate-400 max-w-xs truncate"
                                                                        title={s.user_agent || undefined}
                                                                    >
                                                                        <span className="inline-flex items-center gap-1.5">
                                                                            <Monitor size={12} className="text-slate-500 shrink-0" />
                                                                            {summarizeUserAgent(s.user_agent)}
                                                                        </span>
                                                                    </td>
                                                                    <td className="py-2 pr-4 whitespace-nowrap">
                                                                        <span
                                                                            className={`inline-flex items-center gap-1.5 text-[11px] font-medium ${
                                                                                s.is_online
                                                                                    ? 'text-emerald-400'
                                                                                    : 'text-slate-500'
                                                                            }`}
                                                                        >
                                                                            <span
                                                                                className={`w-1.5 h-1.5 rounded-full ${
                                                                                    s.is_online
                                                                                        ? 'bg-emerald-400'
                                                                                        : 'bg-slate-600'
                                                                                }`}
                                                                            />
                                                                            {s.is_online ? 'Online' : 'Offline'}
                                                                        </span>
                                                                    </td>
                                                                    <td className="py-2 pr-4 text-slate-500 whitespace-nowrap">
                                                                        {formatDate(s.first_seen_at)}
                                                                    </td>
                                                                    <td className="py-2 text-slate-400 whitespace-nowrap">
                                                                        {formatRelativeTime(s.last_seen_at)}
                                                                    </td>
                                                                </tr>
                                                            ))}
                                                        </tbody>
                                                    </table>
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>

                {/* ── Reason Confirmation Overlay (Disable / Ban) ──────────────── */}
                {pendingAction && (
                    <div
                        className="fixed inset-0 z-[60] flex items-center justify-center p-4"
                        style={{ background: 'rgba(0,0,0,0.75)' }}
                        onClick={(e) => {
                            if (e.target === e.currentTarget) {
                                setPendingAction(null);
                                setActionReason('');
                            }
                        }}
                    >
                        <form
                            onSubmit={handleConfirmReasonAction}
                            className="w-full max-w-md bg-[#0f131f] border border-slate-700/80 rounded-2xl shadow-2xl p-5 space-y-4 animate-slide-up"
                        >
                            <div className="flex items-start justify-between gap-3">
                                <div className="flex items-center gap-2.5">
                                    {pendingAction.action === 'ban' ? (
                                        <Ban size={18} className="text-red-400" />
                                    ) : (
                                        <Lock size={18} className="text-amber-400" />
                                    )}
                                    <h3 className="text-base font-semibold text-white">
                                        {pendingAction.action === 'ban'
                                            ? 'Ban Account'
                                            : 'Disable Account'}
                                    </h3>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setPendingAction(null);
                                        setActionReason('');
                                    }}
                                    className="text-slate-400 hover:text-white"
                                >
                                    <X size={18} />
                                </button>
                            </div>

                            <p className="text-xs text-slate-300 leading-relaxed">
                                <span className="font-semibold text-white">
                                    {pendingAction.user.email}
                                </span>{' '}
                                will be immediately disconnected via live SSE stream and blocked from
                                signing in
                                {pendingAction.action === 'ban'
                                    ? ' until explicitly unbanned.'
                                    : ' until re-enabled.'}
                            </p>

                            <div>
                                <label className="text-xs font-medium text-slate-400 mb-1.5 block">
                                    Reason (optional — shown to user on disconnect)
                                </label>
                                <input
                                    type="text"
                                    value={actionReason}
                                    onChange={(e) => setActionReason(e.target.value)}
                                    maxLength={200}
                                    placeholder={
                                        pendingAction.action === 'ban'
                                            ? 'e.g., Suspicious IP activity / policy violation'
                                            : 'e.g., Temporary access pause'
                                    }
                                    autoFocus
                                    className="w-full bg-[#090c14] border border-slate-700/80 rounded-lg px-3 py-2.5 text-sm text-white placeholder-slate-600 focus:outline-none focus:border-slate-500"
                                />
                            </div>

                            <div className="flex items-center justify-end gap-2 pt-1">
                                <button
                                    type="button"
                                    onClick={() => {
                                        setPendingAction(null);
                                        setActionReason('');
                                    }}
                                    className="px-3.5 py-2 rounded-lg text-xs font-medium text-slate-300 hover:bg-slate-800 transition-colors"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    className={`px-4 py-2 rounded-lg text-xs font-semibold text-white transition-colors ${
                                        pendingAction.action === 'ban'
                                            ? 'bg-red-600 hover:bg-red-500'
                                            : 'bg-amber-600 hover:bg-amber-500'
                                    }`}
                                >
                                    {pendingAction.action === 'ban'
                                        ? 'Confirm Ban & Kick Now'
                                        : 'Confirm Disable & Kick Now'}
                                </button>
                            </div>
                        </form>
                    </div>
                )}
            </div>
        </div>
    );
}
