import {
  getCorsHeaders,
  jsonResponse,
  requireSuperAdmin,
  isValidUuid,
  recordUserSessionThrottled,
  type ProfileRecord,
} from '../_shared/adminAuth.ts';

type ManageAction = 'list' | 'kick' | 'disable' | 'ban' | 'activate';

// Session activity is recorded at most once per 5 minutes (quota
// optimization), so "online" means "active within the last 7 minutes".
const ONLINE_WINDOW_MS = 7 * 60_000;

Deno.serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req);

  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405, corsHeaders);
  }

  const { context, errorResponse } = await requireSuperAdmin(req, corsHeaders);
  if (errorResponse || !context) {
    return errorResponse!;
  }

  const { caller, profile, serviceClient, ip, userAgent } = context;
  void recordUserSessionThrottled(serviceClient, profile, ip, userAgent);

  let body: { action?: unknown; userId?: unknown; reason?: unknown };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body' }, 400, corsHeaders);
  }

  const action = typeof body.action === 'string' ? (body.action as ManageAction) : null;

  // ── Action: List all users + their IP session history ──────────────────────
  if (action === 'list') {
    const [{ data: profiles, error: profilesErr }, { data: sessions, error: sessionsErr }] =
      await Promise.all([
        serviceClient
          .from('profiles')
          .select(
            'id, email, role, status, status_reason, force_logout_after, banned_at, last_ip, last_seen_at, created_at, avatar_style'
          )
          .order('created_at', { ascending: false }),
        serviceClient
          .from('user_sessions')
          .select('id, user_id, ip_address, user_agent, first_seen_at, last_seen_at, is_online')
          .order('last_seen_at', { ascending: false })
          // Bound the payload: session history grows per-IP forever,
          // the panel only needs recent activity.
          .limit(500),
      ]);

    if (profilesErr) {
      console.error('[admin-manage-user] Failed to load profiles:', profilesErr.message);
      return jsonResponse({ error: 'Failed to load users' }, 500, corsHeaders);
    }

    if (sessionsErr) {
      console.error('[admin-manage-user] Failed to load sessions:', sessionsErr.message);
    }

    const nowMs = Date.now();
    const sessionsByUser = new Map<string, Array<Record<string, unknown>>>();

    for (const s of sessions || []) {
      const lastSeenMs = s.last_seen_at ? Date.parse(s.last_seen_at) : 0;
      const activelyOnline = Boolean(s.is_online) && nowMs - lastSeenMs <= ONLINE_WINDOW_MS;
      const list = sessionsByUser.get(s.user_id) || [];
      list.push({
        id: s.id,
        ip_address: s.ip_address,
        user_agent: s.user_agent,
        first_seen_at: s.first_seen_at,
        last_seen_at: s.last_seen_at,
        is_online: activelyOnline,
      });
      sessionsByUser.set(s.user_id, list);
    }

    const users = ((profiles as ProfileRecord[] | null) || []).map((p) => {
      const userSessions = sessionsByUser.get(p.id) || [];
      const isOnline = userSessions.some((s) => s.is_online === true);
      return {
        ...p,
        is_online: isOnline,
        sessions: userSessions,
      };
    });

    return jsonResponse({ users, serverTime: nowMs }, 200, corsHeaders);
  }

  // ── Actions targeting a specific user: kick | disable | ban | activate ─────
  if (action !== 'kick' && action !== 'disable' && action !== 'ban' && action !== 'activate') {
    return jsonResponse({ error: 'Unsupported action' }, 400, corsHeaders);
  }

  const userId = typeof body.userId === 'string' ? body.userId.trim() : '';
  if (!userId || !isValidUuid(userId)) {
    return jsonResponse({ error: 'Invalid userId' }, 400, corsHeaders);
  }

  if (userId === caller.id) {
    return jsonResponse({ error: 'Cannot perform this action on your own account' }, 400, corsHeaders);
  }

  const reason =
    typeof body.reason === 'string' && body.reason.trim()
      ? body.reason.trim().slice(0, 200)
      : null;

  const { data: target, error: lookupError } = await serviceClient
    .from('profiles')
    .select('id, email, role, status')
    .eq('id', userId)
    .maybeSingle();

  if (lookupError) {
    console.error('[admin-manage-user] Lookup error:', lookupError.message);
    return jsonResponse({ error: 'Failed to look up user' }, 500, corsHeaders);
  }

  if (!target) {
    return jsonResponse({ error: 'User not found' }, 404, corsHeaders);
  }

  if (target.role === 'super_admin') {
    return jsonResponse(
      { error: 'Protected Super Admin accounts cannot be kicked, disabled, or banned from this panel' },
      403,
      corsHeaders
    );
  }

  const nowIso = new Date().toISOString();

  // Helper to revoke GoTrue refresh tokens where available
  const revokeAuthSessions = async () => {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const adminAuth = serviceClient.auth.admin as any;
      if (typeof adminAuth.signOut === 'function') {
        await adminAuth.signOut(userId, 'global');
      }
    } catch (err) {
      console.warn('[admin-manage-user] admin.signOut warning:', err);
    }
  };

  if (action === 'kick') {
    const { error: updateErr } = await serviceClient
      .from('profiles')
      .update({ force_logout_after: nowIso })
      .eq('id', userId);

    if (updateErr) {
      return jsonResponse({ error: updateErr.message }, 500, corsHeaders);
    }

    await Promise.all([
      serviceClient
        .from('user_sessions')
        .update({ is_online: false })
        .eq('user_id', userId),
      revokeAuthSessions(),
    ]);

    return jsonResponse(
      { ok: true, action: 'kick', userId, force_logout_after: nowIso },
      200,
      corsHeaders
    );
  }

  if (action === 'disable') {
    const { error: updateErr } = await serviceClient
      .from('profiles')
      .update({
        status: 'disabled',
        status_reason: reason,
        force_logout_after: nowIso,
      })
      .eq('id', userId);

    if (updateErr) {
      return jsonResponse({ error: updateErr.message }, 500, corsHeaders);
    }

    const { error: banAuthErr } = await serviceClient.auth.admin.updateUserById(userId, {
      ban_duration: '876000h', // ~100 years in GoTrue until re-enabled
    });
    if (banAuthErr) {
      console.error('[admin-manage-user] GoTrue disable ban_duration error:', banAuthErr.message);
    }

    await Promise.all([
      serviceClient
        .from('user_sessions')
        .update({ is_online: false })
        .eq('user_id', userId),
      revokeAuthSessions(),
    ]);

    return jsonResponse(
      { ok: true, action: 'disable', userId, status: 'disabled' },
      200,
      corsHeaders
    );
  }

  if (action === 'ban') {
    const { error: updateErr } = await serviceClient
      .from('profiles')
      .update({
        status: 'banned',
        status_reason: reason,
        banned_at: nowIso,
        force_logout_after: nowIso,
      })
      .eq('id', userId);

    if (updateErr) {
      return jsonResponse({ error: updateErr.message }, 500, corsHeaders);
    }

    const { error: banAuthErr } = await serviceClient.auth.admin.updateUserById(userId, {
      ban_duration: '876000h',
    });
    if (banAuthErr) {
      console.error('[admin-manage-user] GoTrue ban_duration error:', banAuthErr.message);
    }

    await Promise.all([
      serviceClient
        .from('user_sessions')
        .update({ is_online: false })
        .eq('user_id', userId),
      revokeAuthSessions(),
    ]);

    return jsonResponse(
      { ok: true, action: 'ban', userId, status: 'banned', banned_at: nowIso },
      200,
      corsHeaders
    );
  }

  // action === 'activate' (Enable / Unban)
  const { error: updateErr } = await serviceClient
    .from('profiles')
    .update({
      status: 'active',
      status_reason: null,
      banned_at: null,
    })
    .eq('id', userId);

  if (updateErr) {
    return jsonResponse({ error: updateErr.message }, 500, corsHeaders);
  }

  const { error: unbanAuthErr } = await serviceClient.auth.admin.updateUserById(userId, {
    ban_duration: 'none',
  });
  if (unbanAuthErr) {
    console.error('[admin-manage-user] GoTrue unban error:', unbanAuthErr.message);
  }

  return jsonResponse(
    { ok: true, action: 'activate', userId, status: 'active' },
    200,
    corsHeaders
  );
});
