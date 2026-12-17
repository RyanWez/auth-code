import {
    createContext,
    useContext,
    useState,
    useEffect,
    useCallback,
    useRef,
    type ReactNode,
} from 'react';
import { supabase } from './supabase';
import { clearAllLocalVaultData, type RevocationReason } from './storage';
import { sanitizeThemeSettings, type VaultThemeSettings } from './themeSettings';
import type { User } from '@supabase/supabase-js';
import {
    isAvatarStyleId,
    DEFAULT_AVATAR_STYLE,
    type AvatarStyleId,
} from './avatar';

// ── Types ────────────────────────────────────────────────────────────────────

export type UserRole = 'super_admin' | 'user';
export type AccountStatus = 'active' | 'disabled' | 'banned';
export type ManageUserAction = 'kick' | 'disable' | 'ban' | 'activate';

export interface UserSessionInfo {
    id: string;
    ip_address: string;
    user_agent: string | null;
    first_seen_at: string;
    last_seen_at: string;
    is_online: boolean;
}

export interface ManagedUser {
    id: string;
    email: string;
    role: UserRole;
    status: AccountStatus;
    status_reason: string | null;
    force_logout_after: string | null;
    banned_at: string | null;
    last_ip: string | null;
    last_seen_at: string | null;
    created_at: string;
    avatar_style: string | null;
    is_online: boolean;
    sessions: UserSessionInfo[];
}

export interface RevocationNotice {
    reason: RevocationReason;
    message: string;
}

interface ProfileCheckResult {
    role: UserRole;
    avatar_style: AvatarStyleId;
    status: AccountStatus;
    status_reason: string | null;
    force_logout_after: string | null;
}

interface AuthState {
    user: User | null;
    role: UserRole | null;
    avatarStyle: AvatarStyleId;
    setAvatarStyle: (style: AvatarStyleId) => Promise<string | null>;
    loading: boolean;
    realtimeConnected: boolean;
    vaultRefreshTick: number;
    liveThemeSettings: VaultThemeSettings | null;
    revocationNotice: RevocationNotice | null;
    clearRevocationNotice: () => void;
    handleSessionRevoked: (reason: RevocationReason, message: string) => Promise<void>;
    login: (email: string, password: string) => Promise<string | null>;
    logout: () => Promise<void>;
    createUser: (email: string, password: string) => Promise<string | null>;
    deleteUser: (userId: string) => Promise<string | null>;
    listManagedUsers: () => Promise<{ users: ManagedUser[]; error: string | null }>;
    manageUserStatus: (
        userId: string,
        action: ManageUserAction,
        reason?: string
    ) => Promise<string | null>;
}

// ── Context ──────────────────────────────────────────────────────────────────

const AuthContext = createContext<AuthState | null>(null);

export function useAuth(): AuthState {
    const ctx = useContext(AuthContext);
    if (!ctx) throw new Error('useAuth must be used within AuthProvider');
    return ctx;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function isValidRole(value: unknown): value is UserRole {
    return value === 'super_admin' || value === 'user';
}

function decodeAccessTokenIssuedAtMs(token: string | undefined): number | null {
    if (!token) return null;
    try {
        const parts = token.split('.');
        if (parts.length !== 3) return null;
        const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
        const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
        const payload = JSON.parse(atob(padded));
        return typeof payload.iat === 'number' ? payload.iat * 1000 : null;
    } catch {
        return null;
    }
}

async function fetchProfileAccess(userId: string): Promise<{
    profile: ProfileCheckResult | null;
    queryError: string | null;
}> {
    try {
        const { data, error } = await supabase
            .from('profiles')
            .select('role, status, status_reason, force_logout_after, avatar_style')
            .eq('id', userId)
            .maybeSingle();

        if (error) {
            console.error('[Auth Vault] Profile query failed:', error.code, error.message, error.details);
            return { profile: null, queryError: error.message };
        }

        if (!data || !isValidRole(data.role)) {
            return { profile: null, queryError: null };
        }

        const status: AccountStatus =
            data.status === 'disabled' || data.status === 'banned' ? data.status : 'active';

        return {
            profile: {
                role: data.role,
                avatar_style: isAvatarStyleId(data.avatar_style)
                    ? data.avatar_style
                    : DEFAULT_AVATAR_STYLE,
                status,
                status_reason: typeof data.status_reason === 'string' ? data.status_reason : null,
                force_logout_after: typeof data.force_logout_after === 'string' ? data.force_logout_after : null,
            },
            queryError: null,
        };
    } catch (err) {
        console.error('[Auth Vault] Profile query exception:', err);
        return {
            profile: null,
            queryError: err instanceof Error ? err.message : 'Profile lookup failed',
        };
    }
}

function checkProfileRevocation(
    profile: ProfileCheckResult | null,
    tokenIssuedAtMs: number | null
): RevocationNotice | null {
    if (!profile) {
        return {
            reason: 'deleted',
            message: 'Your account is not authorized or has been removed.',
        };
    }
    if (profile.status === 'banned') {
        const suffix = profile.status_reason ? ` Reason: ${profile.status_reason}` : '';
        return {
            reason: 'banned',
            message: `Your account has been banned by an administrator.${suffix}`,
        };
    }
    if (profile.status === 'disabled') {
        const suffix = profile.status_reason ? ` Reason: ${profile.status_reason}` : '';
        return {
            reason: 'disabled',
            message: `Your account has been disabled by an administrator.${suffix}`,
        };
    }
    if (profile.force_logout_after && tokenIssuedAtMs !== null) {
        const forceMs = Date.parse(profile.force_logout_after);
        if (!Number.isNaN(forceMs) && tokenIssuedAtMs < forceMs) {
            return {
                reason: 'kicked',
                message: 'You were signed out by an administrator. Please sign in again.',
            };
        }
    }
    return null;
}

async function extractEdgeFunctionError(error: unknown, fallback: string): Promise<string> {
    if (error && typeof error === 'object') {
        const maybeContext = (error as { context?: unknown }).context;
        if (maybeContext instanceof Response) {
            try {
                const body = await maybeContext.clone().json();
                if (body && typeof body.error === 'string' && body.error.trim()) {
                    return body.error;
                }
            } catch {
                // Non-JSON response
            }
        }
        const maybeMessage = (error as { message?: unknown }).message;
        if (typeof maybeMessage === 'string' && maybeMessage.trim()) {
            return maybeMessage;
        }
    }
    return fallback;
}

// ── Provider ─────────────────────────────────────────────────────────────────

export function AuthProvider({ children }: { children: ReactNode }) {
    const [user, setUser] = useState<User | null>(null);
    const [role, setRole] = useState<UserRole | null>(null);
    const [avatarStyle, setAvatarStyleState] =
        useState<AvatarStyleId>(DEFAULT_AVATAR_STYLE);
    const [loading, setLoading] = useState(true);
    const [realtimeConnected, setRealtimeConnected] = useState(false);
    const [vaultRefreshTick, setVaultRefreshTick] = useState(0);
    const [liveThemeSettings, setLiveThemeSettings] = useState<VaultThemeSettings | null>(null);
    const [revocationNotice, setRevocationNotice] = useState<RevocationNotice | null>(null);
    const tokenIssuedAtRef = useRef<number | null>(null);
    const loginInProgressRef = useRef(false);

    const clearRevocationNotice = useCallback(() => {
        setRevocationNotice(null);
    }, []);

    const resetSessionState = useCallback(async (signOutSupabase: boolean) => {
        clearAllLocalVaultData();
        tokenIssuedAtRef.current = null;
        setRealtimeConnected(false);
        setUser(null);
        setRole(null);
        setAvatarStyleState(DEFAULT_AVATAR_STYLE);
        if (signOutSupabase) {
            try {
                await supabase.auth.signOut();
            } catch {
                // Ignore sign-out errors when session is already invalid
            }
        }
    }, []);

    const handleSessionRevoked = useCallback(
        async (reason: RevocationReason, message: string) => {
            setRevocationNotice({ reason, message });
            await resetSessionState(true);
        },
        [resetSessionState]
    );

    // 1. Server-verified session bootstrap + Supabase auth listener
    useEffect(() => {
        let mounted = true;

        clearAllLocalVaultData();

        const verifyAndSyncUser = async () => {
            try {
                // Sequential calls avoid lock contention across auth storage reads
                const { data: sessionData } = await supabase.auth.getSession();
                if (!mounted) return;

                if (!sessionData.session) {
                    setLoading(false);
                    return;
                }

                const { data: userData, error: userErr } = await supabase.auth.getUser();
                if (!mounted) return;

                if (userErr || !userData.user) {
                    await resetSessionState(Boolean(userErr && userErr.name !== 'AuthSessionMissingError'));
                    if (mounted) setLoading(false);
                    return;
                }

                const issuedAtMs = decodeAccessTokenIssuedAtMs(sessionData.session.access_token);
                tokenIssuedAtRef.current = issuedAtMs;

                const { profile, queryError } = await fetchProfileAccess(userData.user.id);
                if (!mounted) return;

                if (queryError) {
                    await handleSessionRevoked('unauthorized', `Profile check failed: ${queryError}`);
                    return;
                }

                const revoked = checkProfileRevocation(profile, issuedAtMs);
                if (revoked) {
                    await handleSessionRevoked(revoked.reason, revoked.message);
                } else if (profile) {
                    setUser(userData.user);
                    setRole(profile.role);
                    setAvatarStyleState(profile.avatar_style);
                }
            } catch {
                if (mounted) {
                    await resetSessionState(false);
                }
            } finally {
                if (mounted) setLoading(false);
            }
        };

        verifyAndSyncUser();

        const {
            data: { subscription },
        } = supabase.auth.onAuthStateChange((event, session) => {
            if (!mounted) return;

            if (event === 'INITIAL_SESSION') return;

            // Avoid duplicate profile fetch when login() is already validating the new session
            if (event === 'SIGNED_IN' && loginInProgressRef.current) return;

            if (event === 'SIGNED_OUT' || !session?.user) {
                clearAllLocalVaultData();
                tokenIssuedAtRef.current = null;
                setRealtimeConnected(false);
                setUser(null);
                setRole(null);
                setAvatarStyleState(DEFAULT_AVATAR_STYLE);
                return;
            }

            const nextUser = session.user;
            const nextIssuedAtMs = decodeAccessTokenIssuedAtMs(session.access_token);
            tokenIssuedAtRef.current = nextIssuedAtMs;

            setTimeout(async () => {
                if (!mounted || loginInProgressRef.current) return;
                const { profile, queryError } = await fetchProfileAccess(nextUser.id);
                if (!mounted || loginInProgressRef.current) return;

                if (queryError) {
                    await handleSessionRevoked('unauthorized', `Profile check failed: ${queryError}`);
                    return;
                }

                const revoked = checkProfileRevocation(profile, nextIssuedAtMs);
                if (revoked) {
                    await handleSessionRevoked(revoked.reason, revoked.message);
                } else if (profile) {
                    setUser(nextUser);
                    setRole(profile.role);
                    setAvatarStyleState(profile.avatar_style);
                }
            }, 0);
        });

        return () => {
            mounted = false;
            subscription.unsubscribe();
        };
    }, [resetSessionState, handleSessionRevoked]);

    // 2. Real-Time Enforcement while signed in (Supabase Realtime only):
    //    (a) `profiles` row for this user -> instant kick/ban/disable push
    //    (b) `app_meta` rows -> vault-changed signal + live theme settings
    //        (see migration 003; a DB trigger mirrors shared_accounts into
    //        app_meta, so no server-side polling is needed at all. The old
    //        SSE `session-events` function polled the DB every 1.5s per
    //        user and exhausted the Free-plan egress/log quotas.)
    useEffect(() => {
        if (!user || !role) {
            setRealtimeConnected(false);
            return;
        }

        const profileChannel = supabase
            .channel(`profile-guard-${user.id}-${crypto.randomUUID()}`)
            .on(
                'postgres_changes',
                {
                    event: '*',
                    schema: 'public',
                    table: 'profiles',
                    filter: `id=eq.${user.id}`,
                },
                (payload) => {
                    if (payload.eventType === 'DELETE') {
                        void handleSessionRevoked('deleted', 'Your account has been removed by an administrator.');
                        return;
                    }
                    const next = payload.new as Partial<ProfileCheckResult> | undefined;
                    if (!next) return;

                    const status: AccountStatus =
                        next.status === 'disabled' || next.status === 'banned' ? next.status : 'active';
                    if (isAvatarStyleId(next.avatar_style)) {
                        setAvatarStyleState(next.avatar_style);
                    }
                    const revoked = checkProfileRevocation(
                        {
                            role: isValidRole(next.role) ? next.role : role,
                            avatar_style: isAvatarStyleId(next.avatar_style)
                                ? next.avatar_style
                                : DEFAULT_AVATAR_STYLE,
                            status,
                            status_reason: typeof next.status_reason === 'string' ? next.status_reason : null,
                            force_logout_after:
                                typeof next.force_logout_after === 'string' ? next.force_logout_after : null,
                        },
                        tokenIssuedAtRef.current
                    );
                    if (revoked) {
                        void handleSessionRevoked(revoked.reason, revoked.message);
                    }
                }
            )
            .subscribe((status) => {
                setRealtimeConnected(status === 'SUBSCRIBED');
            });

        const metaChannel = supabase
            .channel(`app-meta-${crypto.randomUUID()}`)
            .on(
                'postgres_changes',
                {
                    event: '*',
                    schema: 'public',
                    table: 'app_meta',
                },
                (payload) => {
                    const next = payload.new as
                        | { id?: string; payload?: unknown }
                        | undefined;
                    if (!next?.id) return;
                    if (next.id === 'vault') {
                        setVaultRefreshTick((tick) => tick + 1);
                    } else if (next.id === 'theme' && next.payload) {
                        setLiveThemeSettings(sanitizeThemeSettings(next.payload));
                    }
                }
            )
            .subscribe();

        return () => {
            setRealtimeConnected(false);
            void supabase.removeChannel(profileChannel);
            void supabase.removeChannel(metaChannel);
        };
    }, [user, role, handleSessionRevoked]);

    // Login (Supabase Auth only — enforces active status & blocks banned/disabled accounts)
    const login = useCallback(
        async (email: string, password: string): Promise<string | null> => {
            clearAllLocalVaultData();
            setRevocationNotice(null);
            loginInProgressRef.current = true;

            try {
                const normalizedEmail = email.trim().toLowerCase();
                const { data, error } = await supabase.auth.signInWithPassword({
                    email: normalizedEmail,
                    password,
                });

                if (error) {
                    if (/banned/i.test(error.message)) {
                        return 'This account has been disabled or banned by an administrator.';
                    }
                    return error.message;
                }
                if (!data.user) return 'Authentication failed';

                const issuedAtMs = decodeAccessTokenIssuedAtMs(data.session?.access_token);
                tokenIssuedAtRef.current = issuedAtMs;

                const { profile, queryError } = await fetchProfileAccess(data.user.id);
                if (queryError) {
                    await resetSessionState(true);
                    return `Profile lookup failed: ${queryError}`;
                }

                const revoked = checkProfileRevocation(profile, issuedAtMs);
                if (revoked) {
                    await resetSessionState(true);
                    return revoked.message;
                }

                if (!profile) {
                    await resetSessionState(true);
                    return 'Your account is not authorized to access Auth Vault. Contact an administrator.';
                }

                setUser(data.user);
                setRole(profile.role);
                setAvatarStyleState(profile.avatar_style);
                return null;
            } finally {
                loginInProgressRef.current = false;
            }
        },
        [resetSessionState]
    );

    // Change own avatar style (RPC can only touch avatar_style)
    const setAvatarStyle = useCallback(
        async (style: AvatarStyleId): Promise<string | null> => {
            const previous = avatarStyle;
            setAvatarStyleState(style);
            const { error } = await supabase.rpc('set_avatar_style', {
                p_style: style,
            });
            if (error) {
                setAvatarStyleState(previous);
                return 'Failed to save avatar style. Please try again.';
            }
            return null;
        },
        [avatarStyle]
    );

    // Logout
    const logout = useCallback(async () => {
        setRevocationNotice(null);
        await resetSessionState(true);
    }, [resetSessionState]);

    // Create user (Super Admin only — Edge Function)
    const createUser = useCallback(
        async (email: string, password: string): Promise<string | null> => {
            if (role !== 'super_admin') return 'Unauthorized';

            const { data, error } = await supabase.functions.invoke('admin-create-user', {
                body: {
                    email: email.trim().toLowerCase(),
                    password,
                },
            });

            if (error) {
                return extractEdgeFunctionError(error, 'Failed to create user');
            }
            if (data && typeof data === 'object' && 'error' in data && typeof data.error === 'string') {
                return data.error;
            }
            return null;
        },
        [role]
    );

    // Delete user (Super Admin only — Edge Function)
    const deleteUser = useCallback(
        async (userId: string): Promise<string | null> => {
            if (role !== 'super_admin') return 'Unauthorized';
            if (user?.id === userId) return 'Cannot delete your own account';

            const { data, error } = await supabase.functions.invoke('admin-delete-user', {
                body: { userId },
            });

            if (error) {
                return extractEdgeFunctionError(error, 'Failed to delete user');
            }
            if (data && typeof data === 'object' && 'error' in data && typeof data.error === 'string') {
                return data.error;
            }
            return null;
        },
        [role, user?.id]
    );

    // List all managed users + per-account IP sessions (Super Admin only)
    const listManagedUsers = useCallback(async (): Promise<{
        users: ManagedUser[];
        error: string | null;
    }> => {
        if (role !== 'super_admin') return { users: [], error: 'Unauthorized' };

        const { data, error } = await supabase.functions.invoke('admin-manage-user', {
            body: { action: 'list' },
        });

        if (error) {
            return {
                users: [],
                error: await extractEdgeFunctionError(error, 'Failed to load users'),
            };
        }

        return {
            users: Array.isArray(data?.users) ? (data.users as ManagedUser[]) : [],
            error: null,
        };
    }, [role]);

    // Kick, Disable, Ban, or Activate a user (Super Admin only)
    const manageUserStatus = useCallback(
        async (
            userId: string,
            action: ManageUserAction,
            reason?: string
        ): Promise<string | null> => {
            if (role !== 'super_admin') return 'Unauthorized';
            if (user?.id === userId) return 'Cannot perform this action on your own account';

            const { data, error } = await supabase.functions.invoke('admin-manage-user', {
                body: { action, userId, reason: reason?.trim() || undefined },
            });

            if (error) {
                return extractEdgeFunctionError(error, `Failed to ${action} user`);
            }
            if (data && typeof data === 'object' && 'error' in data && typeof data.error === 'string') {
                return data.error;
            }
            return null;
        },
        [role, user?.id]
    );

    return (
        <AuthContext.Provider
            value={{
                user,
                role,
                avatarStyle,
                setAvatarStyle,
                loading,
                realtimeConnected,
                vaultRefreshTick,
                liveThemeSettings,
                revocationNotice,
                clearRevocationNotice,
                handleSessionRevoked,
                login,
                logout,
                createUser,
                deleteUser,
                listManagedUsers,
                manageUserStatus,
            }}
        >
            {children}
        </AuthContext.Provider>
    );
}
