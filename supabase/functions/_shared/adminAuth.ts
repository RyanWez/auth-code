import { createClient, type SupabaseClient, type User } from 'https://esm.sh/@supabase/supabase-js@2.49.4';

export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 128;

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type AccountStatus = 'active' | 'disabled' | 'banned';
export type UserRole = 'super_admin' | 'user';

export interface ProfileRecord {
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
}

export function getCorsHeaders(req: Request): Record<string, string> {
  const allowedOriginEnv = Deno.env.get('ALLOWED_ORIGIN');
  const requestOrigin = req.headers.get('Origin') ?? '';

  let originHeader = '*';
  if (allowedOriginEnv) {
    const allowedList = allowedOriginEnv
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean);

    if (allowedList.length > 0) {
      originHeader = allowedList.includes(requestOrigin)
        ? requestOrigin
        : allowedList[0];
    }
  }

  return {
    'Access-Control-Allow-Origin': originHeader,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Vary': 'Origin',
  };
}

export function jsonResponse(
  body: Record<string, unknown>,
  status: number,
  corsHeaders: Record<string, string>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    },
  });
}

export function isValidEmail(email: string): boolean {
  return email.length <= 254 && EMAIL_REGEX.test(email);
}

export function isValidUuid(value: string): boolean {
  return UUID_REGEX.test(value);
}

/**
 * Extract the best-effort client IP address from standard proxy/CDN headers.
 */
export function extractClientIp(req: Request): string {
  const cfIp = req.headers.get('cf-connecting-ip')?.trim();
  if (cfIp) return cfIp;

  const realIp = req.headers.get('x-real-ip')?.trim();
  if (realIp) return realIp;

  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }

  const flyIp = req.headers.get('fly-client-ip')?.trim();
  if (flyIp) return flyIp;

  return 'unknown';
}

export function extractUserAgent(req: Request): string {
  return (req.headers.get('user-agent') || '').slice(0, 300);
}

/**
 * Reads `iat` (Unix seconds) from an ALREADY server-verified Supabase JWT.
 * Must only be called after `userClient.auth.getUser()` succeeds!
 */
export function decodeVerifiedJwtIssuedAtMs(bearerToken: string): number | null {
  try {
    const parts = bearerToken.split('.');
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    const payload = JSON.parse(atob(padded));
    if (typeof payload.iat === 'number' && Number.isFinite(payload.iat)) {
      return payload.iat * 1000;
    }
    return null;
  } catch {
    return null;
  }
}

export function evaluateProfileAccess(
  profile: Pick<ProfileRecord, 'status' | 'status_reason' | 'force_logout_after'> | null,
  tokenIssuedAtMs: number | null
): { allowed: true } | { allowed: false; code: 'deleted' | 'banned' | 'disabled' | 'kicked'; status: number; message: string } {
  if (!profile) {
    return {
      allowed: false,
      code: 'deleted',
      status: 401,
      message: 'Your account no longer exists.',
    };
  }

  if (profile.status === 'banned') {
    const reason = profile.status_reason ? ` Reason: ${profile.status_reason}` : '';
    return {
      allowed: false,
      code: 'banned',
      status: 403,
      message: `Your account has been banned by an administrator.${reason}`,
    };
  }

  if (profile.status === 'disabled') {
    const reason = profile.status_reason ? ` Reason: ${profile.status_reason}` : '';
    return {
      allowed: false,
      code: 'disabled',
      status: 403,
      message: `Your account has been disabled by an administrator.${reason}`,
    };
  }

  if (profile.force_logout_after && tokenIssuedAtMs !== null) {
    const forceLogoutMs = Date.parse(profile.force_logout_after);
    if (!Number.isNaN(forceLogoutMs) && tokenIssuedAtMs < forceLogoutMs) {
      return {
        allowed: false,
        code: 'kicked',
        status: 401,
        message: 'You were signed out by an administrator. Please sign in again.',
      };
    }
  }

  return { allowed: true };
}

export async function recordUserSession(
  serviceClient: SupabaseClient,
  userId: string,
  ip: string,
  userAgent: string,
  isOnline: boolean
): Promise<void> {
  const nowIso = new Date().toISOString();
  try {
    await Promise.all([
      serviceClient
        .from('profiles')
        .update({ last_ip: ip, last_seen_at: nowIso })
        .eq('id', userId),
      serviceClient
        .from('user_sessions')
        .upsert(
          {
            user_id: userId,
            ip_address: ip,
            user_agent: userAgent || null,
            last_seen_at: nowIso,
            is_online: isOnline,
          },
          { onConflict: 'user_id,ip_address' }
        ),
    ]);
  } catch (err) {
    console.error('[adminAuth] Failed to record user session:', err);
  }
}

const SESSION_RECORD_THROTTLE_MS = 5 * 60_000;

/**
 * Records IP/session activity at most once per 5 minutes per user.
 * Uses the profile row already loaded by requireActiveSession, so the
 * throttle check costs no extra query. Previously every vault-codes call,
 * SSE reconnect and 15s heartbeat wrote two rows, which (together with the
 * Realtime publication on `profiles`) burned through the Free-plan quotas.
 */
export async function recordUserSessionThrottled(
  serviceClient: SupabaseClient,
  profile: Pick<ProfileRecord, 'id' | 'last_ip' | 'last_seen_at'>,
  ip: string,
  userAgent: string
): Promise<void> {
  const lastSeenMs = profile.last_seen_at ? Date.parse(profile.last_seen_at) : 0;
  if (profile.last_ip === ip && Date.now() - lastSeenMs < SESSION_RECORD_THROTTLE_MS) {
    return;
  }
  await recordUserSession(serviceClient, profile.id, ip, userAgent, true);
}

export interface ActiveSessionContext {
  caller: User;
  profile: ProfileRecord;
  serviceClient: SupabaseClient;
  tokenIssuedAtMs: number | null;
  ip: string;
  userAgent: string;
}

export interface SuperAdminContext extends ActiveSessionContext {}

/**
 * Verifies the incoming request has a valid Supabase JWT belonging to an
 * active, non-disabled, non-banned, non-kicked user in `public.profiles`.
 */
export async function requireActiveSession(
  req: Request,
  corsHeaders: Record<string, string>
): Promise<{ context?: ActiveSessionContext; errorResponse?: Response }> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

  if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
    console.error('[adminAuth] Missing required Supabase environment variables');
    return {
      errorResponse: jsonResponse({ error: 'Server configuration error' }, 500, corsHeaders),
    };
  }

  const authHeader = req.headers.get('Authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return {
      errorResponse: jsonResponse(
        { error: 'Missing or invalid Authorization header', code: 'unauthorized' },
        401,
        corsHeaders
      ),
    };
  }

  const bearerToken = authHeader.slice('Bearer '.length).trim();

  const userClient = createClient(supabaseUrl, supabaseAnonKey, {
    global: {
      headers: { Authorization: authHeader },
    },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });

  const { data: userData, error: userError } = await userClient.auth.getUser();
  if (userError || !userData.user) {
    return {
      errorResponse: jsonResponse(
        { error: 'Invalid or expired authentication token', code: 'unauthorized' },
        401,
        corsHeaders
      ),
    };
  }

  const tokenIssuedAtMs = decodeVerifiedJwtIssuedAtMs(bearerToken);

  const serviceClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });

  const { data: profile, error: profileError } = await serviceClient
    .from('profiles')
    .select('id, email, role, status, status_reason, force_logout_after, banned_at, last_ip, last_seen_at, created_at')
    .eq('id', userData.user.id)
    .maybeSingle();

  if (profileError) {
    console.error('[adminAuth] Profile lookup error:', profileError.message);
    return {
      errorResponse: jsonResponse({ error: 'Failed to verify account status' }, 500, corsHeaders),
    };
  }

  const access = evaluateProfileAccess(profile as ProfileRecord | null, tokenIssuedAtMs);
  if (!access.allowed) {
    return {
      errorResponse: jsonResponse(
        { error: access.message, code: access.code },
        access.status,
        corsHeaders
      ),
    };
  }

  return {
    context: {
      caller: userData.user,
      profile: profile as ProfileRecord,
      serviceClient,
      tokenIssuedAtMs,
      ip: extractClientIp(req),
      userAgent: extractUserAgent(req),
    },
  };
}

/**
 * Verifies the incoming request has an active `super_admin` session.
 */
export async function requireSuperAdmin(
  req: Request,
  corsHeaders: Record<string, string>
): Promise<{ context?: SuperAdminContext; errorResponse?: Response }> {
  const { context, errorResponse } = await requireActiveSession(req, corsHeaders);
  if (errorResponse || !context) {
    return { errorResponse };
  }

  if (context.profile.role !== 'super_admin') {
    return {
      errorResponse: jsonResponse(
        { error: 'Forbidden: super_admin privileges required', code: 'forbidden' },
        403,
        corsHeaders
      ),
    };
  }

  return { context };
}
