import {
  getCorsHeaders,
  jsonResponse,
  requireSuperAdmin,
  recordUserSessionThrottled,
} from '../_shared/adminAuth.ts';
import {
  decryptVaultAccounts,
  encryptVaultAccounts,
  buildOtpauthUri,
  type StoredOTPAccount,
} from '../_shared/crypto.ts';

const BASE32_REGEX = /^[A-Z2-7]+=*$/;
const VALID_BACKGROUNDS = new Set([
  'none',
  'cursor-ring-field',
  'fireworks',
  'formula-stream',
  'frond-burst',
]);
const VALID_INTENSITIES = new Set(['subtle', 'balanced', 'vivid']);

interface IncomingAccount {
  name?: unknown;
  issuer?: unknown;
  secretBase32?: unknown;
  algorithm?: unknown;
  digits?: unknown;
  type?: unknown;
  counter?: unknown;
  period?: unknown;
}

function sanitizeIncomingAccount(raw: IncomingAccount): StoredOTPAccount | null {
  const secret =
    typeof raw.secretBase32 === 'string'
      ? raw.secretBase32.replace(/\s+/g, '').toUpperCase()
      : '';
  if (!secret || !BASE32_REGEX.test(secret)) return null;

  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 200) : 'Unknown Account';
  const issuer = typeof raw.issuer === 'string' ? raw.issuer.trim().slice(0, 200) : '';
  const algorithm =
    raw.algorithm === 'SHA256' || raw.algorithm === 'SHA512' ? raw.algorithm : 'SHA1';
  const digits = raw.digits === 8 ? 8 : 6;
  const type = raw.type === 'hotp' ? 'hotp' : 'totp';
  const counter = typeof raw.counter === 'number' && Number.isFinite(raw.counter) && raw.counter >= 0 ? Math.floor(raw.counter) : 0;
  const period =
    raw.period === 60 || raw.period === 90 ? raw.period : 30;

  return {
    id: crypto.randomUUID(),
    name,
    issuer,
    secretBase32: secret,
    algorithm,
    digits,
    type,
    counter,
    period,
  };
}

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

  const { profile, serviceClient, ip, userAgent } = context;
  void recordUserSessionThrottled(serviceClient, profile, ip, userAgent);

  let body: {
    action?: unknown;
    accounts?: unknown;
    accountId?: unknown;
    orderedIds?: unknown;
    themeSettings?: unknown;
  };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body' }, 400, corsHeaders);
  }

  const action = typeof body.action === 'string' ? body.action : '';

  // Handle global Vault UI theme settings (stored unencrypted as JSON metadata under id='app_theme_settings')
  if (action === 'update_theme_settings') {
    const raw = body.themeSettings as Record<string, unknown> | undefined;
    const background =
      raw && typeof raw.background === 'string' && VALID_BACKGROUNDS.has(raw.background)
        ? raw.background
        : null;
    const intensity =
      raw && typeof raw.intensity === 'string' && VALID_INTENSITIES.has(raw.intensity)
        ? raw.intensity
        : 'subtle';

    if (!background) {
      return jsonResponse({ error: 'Invalid background preset' }, 400, corsHeaders);
    }

    const sanitizedSettings = { background, intensity };
    const updatedAt = new Date().toISOString();
    const { error: upsertError } = await serviceClient
      .from('shared_accounts')
      .upsert(
        {
          id: 'app_theme_settings',
          accounts_data: JSON.stringify(sanitizedSettings),
          updated_at: updatedAt,
        },
        { onConflict: 'id' }
      );

    if (upsertError) {
      console.error('[vault-admin] Failed to save theme settings:', upsertError.message);
      return jsonResponse({ error: 'Failed to save theme settings' }, 500, corsHeaders);
    }

    return jsonResponse(
      { ok: true, themeSettings: sanitizedSettings, updatedAt },
      200,
      corsHeaders
    );
  }

  // Load existing stored accounts
  const { data: row, error: readError } = await serviceClient
    .from('shared_accounts')
    .select('accounts_data')
    .eq('id', 'global')
    .maybeSingle();

  if (readError) {
    console.error('[vault-admin] Failed to read shared_accounts:', readError.message);
    return jsonResponse({ error: 'Failed to load vault' }, 500, corsHeaders);
  }

  let currentAccounts: StoredOTPAccount[] = [];
  if (row?.accounts_data) {
    try {
      const decrypted = await decryptVaultAccounts(row.accounts_data);
      currentAccounts = decrypted.accounts;
    } catch (err) {
      console.error('[vault-admin] Decryption error:', err);
      return jsonResponse(
        { error: 'Failed to decrypt vault. Verify VAULT_ENCRYPTION_KEY secret.' },
        500,
        corsHeaders
      );
    }
  }

  async function saveAccounts(nextAccounts: StoredOTPAccount[]): Promise<Response | null> {
    try {
      const encrypted = await encryptVaultAccounts(nextAccounts);
      const { error: upsertError } = await serviceClient
        .from('shared_accounts')
        .upsert(
          {
            id: 'global',
            accounts_data: encrypted,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'id' }
        );
      if (upsertError) {
        console.error('[vault-admin] Save failed:', upsertError.message);
        return jsonResponse({ error: 'Failed to save vault changes' }, 500, corsHeaders);
      }
      return null;
    } catch (err) {
      console.error('[vault-admin] Encryption failed:', err);
      return jsonResponse(
        { error: err instanceof Error ? err.message : 'Encryption failed' },
        500,
        corsHeaders
      );
    }
  }

  if (action === 'add_accounts') {
    if (!Array.isArray(body.accounts) || body.accounts.length === 0) {
      return jsonResponse({ error: 'No accounts provided' }, 400, corsHeaders);
    }

    const sanitized = body.accounts
      .map((item) => sanitizeIncomingAccount(item as IncomingAccount))
      .filter((item): item is StoredOTPAccount => item !== null);

    if (sanitized.length === 0) {
      return jsonResponse({ error: 'No valid OTP accounts found' }, 400, corsHeaders);
    }

    const existingKeys = new Set(
      currentAccounts.map((a) => `${a.issuer}:${a.name}:${a.secretBase32}`)
    );
    const uniqueNew = sanitized.filter(
      (a) => !existingKeys.has(`${a.issuer}:${a.name}:${a.secretBase32}`)
    );

    if (uniqueNew.length === 0) {
      return jsonResponse({ addedCount: 0, totalCount: currentAccounts.length }, 200, corsHeaders);
    }

    const updated = [...currentAccounts, ...uniqueNew];
    const saveErr = await saveAccounts(updated);
    if (saveErr) return saveErr;

    return jsonResponse(
      { addedCount: uniqueNew.length, totalCount: updated.length },
      200,
      corsHeaders
    );
  }

  if (action === 'delete_account') {
    const accountId = typeof body.accountId === 'string' ? body.accountId.trim() : '';
    if (!accountId) {
      return jsonResponse({ error: 'Missing accountId' }, 400, corsHeaders);
    }

    const updated = currentAccounts.filter((a) => a.id !== accountId);
    if (updated.length === currentAccounts.length) {
      return jsonResponse({ error: 'Account not found' }, 404, corsHeaders);
    }

    const saveErr = await saveAccounts(updated);
    if (saveErr) return saveErr;

    return jsonResponse({ deleted: true, totalCount: updated.length }, 200, corsHeaders);
  }

  if (action === 'reorder_accounts') {
    if (!Array.isArray(body.orderedIds)) {
      return jsonResponse({ error: 'Invalid orderedIds' }, 400, corsHeaders);
    }

    const byId = new Map(currentAccounts.map((a) => [a.id, a]));
    const reordered: StoredOTPAccount[] = [];
    const seen = new Set<string>();

    for (const rawId of body.orderedIds) {
      if (typeof rawId === 'string' && byId.has(rawId) && !seen.has(rawId)) {
        reordered.push(byId.get(rawId)!);
        seen.add(rawId);
      }
    }
    // Preserve any accounts not included in orderedIds at the end
    for (const acc of currentAccounts) {
      if (!seen.has(acc.id)) {
        reordered.push(acc);
      }
    }

    const saveErr = await saveAccounts(reordered);
    if (saveErr) return saveErr;

    return jsonResponse({ reordered: true, totalCount: reordered.length }, 200, corsHeaders);
  }

  if (action === 'export_account') {
    const accountId = typeof body.accountId === 'string' ? body.accountId.trim() : '';
    if (!accountId) {
      return jsonResponse({ error: 'Missing accountId' }, 400, corsHeaders);
    }

    const target = currentAccounts.find((a) => a.id === accountId);
    if (!target) {
      return jsonResponse({ error: 'Account not found' }, 404, corsHeaders);
    }

    return jsonResponse(
      {
        account: {
          id: target.id,
          name: target.name,
          issuer: target.issuer,
        },
        uri: buildOtpauthUri(target),
      },
      200,
      corsHeaders
    );
  }

  return jsonResponse({ error: 'Unsupported action' }, 400, corsHeaders);
});
