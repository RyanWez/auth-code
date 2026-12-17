import {
  getCorsHeaders,
  jsonResponse,
  requireActiveSession,
  recordUserSessionThrottled,
} from '../_shared/adminAuth.ts';
import {
  decryptVaultAccounts,
  encryptVaultAccounts,
  generateOtpCode,
  type SafeOTPCodeAccount,
} from '../_shared/crypto.ts';

Deno.serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req);

  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'GET' && req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405, corsHeaders);
  }

  const { context, errorResponse } = await requireActiveSession(req, corsHeaders);
  if (errorResponse || !context) {
    return errorResponse!;
  }

  const { profile, serviceClient, ip, userAgent } = context;

  // Record current IP & activity in background (non-blocking, throttled
  // to at most one write per 5 minutes — see adminAuth.ts)
  void recordUserSessionThrottled(serviceClient, profile, ip, userAgent);

  const { data: rows, error } = await serviceClient
    .from('shared_accounts')
    .select('id, accounts_data, updated_at')
    .in('id', ['global', 'app_theme_settings']);

  if (error) {
    console.error('[vault-codes] Failed to read shared_accounts:', error.message);
    return jsonResponse({ error: 'Failed to load vault data' }, 500, corsHeaders);
  }

  const data = rows?.find((r) => r.id === 'global') ?? null;
  const themeRow = rows?.find((r) => r.id === 'app_theme_settings') ?? null;
  let themeSettings: { background: string; intensity: string } | null = null;
  if (themeRow?.accounts_data) {
    try {
      const parsed = JSON.parse(themeRow.accounts_data);
      if (parsed && typeof parsed.background === 'string') {
        themeSettings = {
          background: parsed.background,
          intensity: typeof parsed.intensity === 'string' ? parsed.intensity : 'subtle',
        };
      }
    } catch {
      themeSettings = null;
    }
  }

  if (!data?.accounts_data) {
    return jsonResponse(
      {
        serverTime: Date.now(),
        updatedAt: null,
        accounts: [],
        themeSettings,
      },
      200,
      corsHeaders
    );
  }

  let decryptedAccounts;
  let isLegacyV1 = false;
  try {
    const result = await decryptVaultAccounts(data.accounts_data);
    decryptedAccounts = result.accounts;
    isLegacyV1 = result.isLegacyV1;
  } catch (err) {
    console.error('[vault-codes] Failed to decrypt vault:', err);
    return jsonResponse(
      { error: 'Vault decryption failed. Verify VAULT_ENCRYPTION_KEY secret.' },
      500,
      corsHeaders
    );
  }

  // Opportunistically upgrade legacy v1 payload to server-side v2 encryption
  if (isLegacyV1 && Deno.env.get('VAULT_ENCRYPTION_KEY')?.trim()) {
    try {
      const upgraded = await encryptVaultAccounts(decryptedAccounts);
      await serviceClient
        .from('shared_accounts')
        .update({ accounts_data: upgraded, updated_at: new Date().toISOString() })
        .eq('id', 'global');
    } catch (upgradeErr) {
      console.error('[vault-codes] Legacy v1 -> v2 upgrade skipped:', upgradeErr);
    }
  }

  const nowMs = Date.now();
  const safeAccounts: SafeOTPCodeAccount[] = await Promise.all(
    decryptedAccounts.map(async (account) => {
      const period = account.period > 0 ? account.period : 30;
      const { code, timeLeft } = await generateOtpCode(account, nowMs);
      // Prefetch the next period's code so clients can roll over locally
      // and only call this function every other period (60s, not 30s).
      const { code: nextCode } =
        account.type === 'hotp'
          ? { code }
          : await generateOtpCode(account, nowMs + period * 1000);
      // NEVER include secretBase32 in the response!
      return {
        id: account.id,
        name: account.name,
        issuer: account.issuer,
        algorithm: account.algorithm || 'SHA1',
        digits: account.digits === 8 ? 8 : 6,
        type: account.type === 'hotp' ? 'hotp' : 'totp',
        period,
        code,
        nextCode,
        timeLeft,
      };
    })
  );

  return jsonResponse(
    {
      serverTime: nowMs,
      updatedAt: data.updated_at,
      accounts: safeAccounts,
      themeSettings,
    },
    200,
    corsHeaders
  );
});
