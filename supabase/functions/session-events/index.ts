import {
  getCorsHeaders,
  jsonResponse,
  requireActiveSession,
  evaluateProfileAccess,
  recordUserSession,
  type ProfileRecord,
} from '../_shared/adminAuth.ts';

const CHECK_INTERVAL_MS = 1_500;
const PING_EVERY_TICKS = 10; // ~15s heartbeat
const MAX_STREAM_DURATION_MS = 50_000; // graceful reconnect before Edge Function wall-clock limit

function formatSseEvent(event: string, data: Record<string, unknown>): Uint8Array {
  return new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

Deno.serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req);

  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'GET') {
    return jsonResponse({ error: 'Method not allowed' }, 405, corsHeaders);
  }

  const { context, errorResponse } = await requireActiveSession(req, corsHeaders);
  if (errorResponse || !context) {
    return errorResponse!;
  }

  const { caller, serviceClient, tokenIssuedAtMs, ip, userAgent } = context;

  // Mark user online and record IP immediately on SSE connect
  await recordUserSession(serviceClient, caller.id, ip, userAgent, true);

  // Capture initial vault version timestamp so we can push `vault_updated` events
  const { data: initialVault } = await serviceClient
    .from('shared_accounts')
    .select('updated_at')
    .eq('id', 'global')
    .maybeSingle();

  let lastVaultUpdatedAt: string | null = initialVault?.updated_at ?? null;
  let closed = false;
  let timerId: ReturnType<typeof setInterval> | null = null;

  const markOffline = async () => {
    try {
      await serviceClient
        .from('user_sessions')
        .update({ is_online: false, last_seen_at: new Date().toISOString() })
        .eq('user_id', caller.id)
        .eq('ip_address', ip);
    } catch {
      // Ignore cleanup errors on disconnect
    }
  };

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const startedAt = Date.now();
      let tickCount = 0;

      const send = (event: string, payload: Record<string, unknown>) => {
        if (closed) return;
        try {
          controller.enqueue(formatSseEvent(event, payload));
        } catch {
          closed = true;
        }
      };

      const shutdown = (setOffline: boolean) => {
        if (closed) return;
        closed = true;
        if (timerId !== null) {
          clearInterval(timerId);
          timerId = null;
        }
        try {
          controller.close();
        } catch {
          // Already closed
        }
        if (setOffline) {
          void markOffline();
        }
      };

      // Handle client disconnect
      req.signal.addEventListener('abort', () => {
        shutdown(true);
      });

      // Send immediate connected handshake
      send('connected', {
        status: 'active',
        ip,
        serverTime: Date.now(),
      });

      timerId = setInterval(async () => {
        if (closed) return;
        tickCount += 1;

        try {
          // 1. Check account status & kick timestamp immediately
          const { data: latestProfile } = await serviceClient
            .from('profiles')
            .select('status, status_reason, force_logout_after')
            .eq('id', caller.id)
            .maybeSingle();

          const access = evaluateProfileAccess(
            latestProfile as Pick<ProfileRecord, 'status' | 'status_reason' | 'force_logout_after'> | null,
            tokenIssuedAtMs
          );

          if (!access.allowed) {
            send('revoked', {
              reason: access.code,
              message: access.message,
              serverTime: Date.now(),
            });
            shutdown(true);
            return;
          }

          // 2. Check if vault accounts changed (metadata timestamp only — zero secrets!)
          const { data: vaultMeta } = await serviceClient
            .from('shared_accounts')
            .select('updated_at')
            .eq('id', 'global')
            .maybeSingle();

          const nextUpdatedAt = vaultMeta?.updated_at ?? null;
          if (nextUpdatedAt && nextUpdatedAt !== lastVaultUpdatedAt) {
            lastVaultUpdatedAt = nextUpdatedAt;
            send('vault_updated', { updatedAt: nextUpdatedAt });
          }

          // 3. Periodic heartbeat + refresh `last_seen_at`
          if (tickCount % PING_EVERY_TICKS === 0) {
            send('ping', { serverTime: Date.now() });
            void recordUserSession(serviceClient, caller.id, ip, userAgent, true);
          }

          // 4. Graceful reconnect before wall-clock limit (keep is_online true during seamless handoff)
          if (Date.now() - startedAt >= MAX_STREAM_DURATION_MS) {
            send('reconnect', { serverTime: Date.now() });
            shutdown(false);
          }
        } catch (err) {
          console.error('[session-events] Tick error:', err);
        }
      }, CHECK_INTERVAL_MS);
    },
    cancel() {
      closed = true;
      if (timerId !== null) {
        clearInterval(timerId);
        timerId = null;
      }
      void markOffline();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      ...corsHeaders,
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
});
