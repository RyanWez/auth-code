/**
 * Phase 4 Server-Side Vault Client.
 *
 * ZERO client-side encryption keys and ZERO raw `secretBase32` caching!
 * - Regular users and Super Admins receive short-lived server-computed OTP codes
 *   from `vault-codes` Edge Function (`secretBase32` never leaves the server).
 * - Super Admin mutations (add, delete, reorder, single-account export) execute
 *   through `vault-admin` Edge Function using server-side AES-256-GCM (`VAULT_ENCRYPTION_KEY`).
 */

import type { NewAccount } from './migration';
import { supabase } from './supabase';
import { sanitizeThemeSettings, type VaultThemeSettings } from './themeSettings';

export type RevocationReason = 'kicked' | 'disabled' | 'banned' | 'deleted' | 'unauthorized';

export interface VaultAccountCode {
  id: string;
  name: string;
  issuer: string;
  algorithm: 'SHA1' | 'SHA256' | 'SHA512';
  digits: number;
  type: 'totp' | 'hotp';
  period: number;
  code: string;
  /** Code for the next TOTP period, prefetched so the client only needs to
   *  call the server every other period (60s instead of 30s). */
  nextCode?: string;
  timeLeft: number;
}

export interface RevokedErrorInfo {
  reason: RevocationReason;
  message: string;
}

export interface FetchVaultCodesResult {
  accounts: VaultAccountCode[];
  serverTime: number;
  themeSettings?: VaultThemeSettings;
  error: string | null;
  revoked?: RevokedErrorInfo;
}

export interface UpdateThemeSettingsResult {
  ok: boolean;
  unsupportedOnServer?: boolean;
  error: string | null;
  revoked?: RevokedErrorInfo;
}

export interface VaultMutationResult {
  ok: boolean;
  addedCount?: number;
  error: string | null;
  revoked?: RevokedErrorInfo;
}

export interface ExportVaultAccountResult {
  account: { id: string; name: string; issuer: string } | null;
  uri: string | null;
  error: string | null;
  revoked?: RevokedErrorInfo;
}

const LEGACY_LOCAL_STORAGE_KEYS = [
  'auth_vault_shared_cache',
  'auth_vault_accounts',
  'auth_vault_role',
  'auth_vault_user',
  'auth_vault_user_role',
] as const;

const REVOCATION_CODES = new Set<string>(['kicked', 'disabled', 'banned', 'deleted', 'unauthorized']);

/**
 * Wipe all legacy auth cache keys and local OTP storage keys from localStorage.
 * Does NOT remove Supabase's own auth session storage key.
 */
export function clearAllLocalVaultData(): void {
  try {
    for (const key of LEGACY_LOCAL_STORAGE_KEYS) {
      localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage access errors in restricted browser contexts
  }
}

async function parseEdgeError(
  error: unknown,
  fallback: string
): Promise<{ message: string; revoked?: RevokedErrorInfo }> {
  if (error && typeof error === 'object') {
    const maybeContext = (error as { context?: unknown }).context;
    if (maybeContext instanceof Response) {
      const status = maybeContext.status;
      try {
        const body = await maybeContext.clone().json();
        const msg = typeof body?.error === 'string' && body.error.trim() ? body.error : fallback;
        const code = typeof body?.code === 'string' ? body.code : '';
        if ((status === 401 || status === 403) && REVOCATION_CODES.has(code)) {
          return {
            message: msg,
            revoked: { reason: code as RevocationReason, message: msg },
          };
        }
        return { message: msg };
      } catch {
        // Non-JSON response
      }
    }
    const maybeMessage = (error as { message?: unknown }).message;
    if (typeof maybeMessage === 'string' && maybeMessage.trim()) {
      return { message: maybeMessage };
    }
  }
  return { message: fallback };
}

/**
 * Fetch live server-generated OTP codes for the authenticated active session.
 * Never receives `secretBase32` seeds.
 */
export async function fetchVaultCodes(): Promise<FetchVaultCodesResult> {
  const { data, error } = await supabase.functions.invoke('vault-codes', {
    method: 'POST',
    body: {},
  });

  if (error) {
    const parsed = await parseEdgeError(error, 'Failed to load OTP codes');
    return {
      accounts: [],
      serverTime: Date.now(),
      error: parsed.message,
      revoked: parsed.revoked,
    };
  }

  return {
    accounts: Array.isArray(data?.accounts) ? (data.accounts as VaultAccountCode[]) : [],
    serverTime: typeof data?.serverTime === 'number' ? data.serverTime : Date.now(),
    themeSettings: data?.themeSettings ? sanitizeThemeSettings(data.themeSettings) : undefined,
    error: null,
  };
}

/**
 * Super Admin: Persist global background & theme settings server-side so all users sync live.
 */
export async function updateVaultThemeSettings(
  themeSettings: VaultThemeSettings
): Promise<UpdateThemeSettingsResult> {
  const { error } = await supabase.functions.invoke('vault-admin', {
    body: { action: 'update_theme_settings', themeSettings },
  });

  if (error) {
    const parsed = await parseEdgeError(error, 'Failed to save theme settings');
    const unsupportedOnServer = /unsupported action/i.test(parsed.message);
    return {
      ok: false,
      unsupportedOnServer,
      error: parsed.message,
      revoked: parsed.revoked,
    };
  }

  return { ok: true, error: null };
}

/**
 * Super Admin: Add or import one or more OTP accounts (encrypted server-side).
 */
export async function addVaultAccounts(accounts: NewAccount[]): Promise<VaultMutationResult> {
  const { data, error } = await supabase.functions.invoke('vault-admin', {
    body: { action: 'add_accounts', accounts },
  });

  if (error) {
    const parsed = await parseEdgeError(error, 'Failed to add accounts');
    return { ok: false, error: parsed.message, revoked: parsed.revoked };
  }

  return {
    ok: true,
    addedCount: typeof data?.addedCount === 'number' ? data.addedCount : 0,
    error: null,
  };
}

/**
 * Super Admin: Delete a single OTP account by ID.
 */
export async function deleteVaultAccount(accountId: string): Promise<VaultMutationResult> {
  const { error } = await supabase.functions.invoke('vault-admin', {
    body: { action: 'delete_account', accountId },
  });

  if (error) {
    const parsed = await parseEdgeError(error, 'Failed to delete account');
    return { ok: false, error: parsed.message, revoked: parsed.revoked };
  }

  return { ok: true, error: null };
}

/**
 * Super Admin: Reorder OTP accounts by ID list.
 */
export async function reorderVaultAccounts(orderedIds: string[]): Promise<VaultMutationResult> {
  const { error } = await supabase.functions.invoke('vault-admin', {
    body: { action: 'reorder_accounts', orderedIds },
  });

  if (error) {
    const parsed = await parseEdgeError(error, 'Failed to reorder accounts');
    return { ok: false, error: parsed.message, revoked: parsed.revoked };
  }

  return { ok: true, error: null };
}

/**
 * Super Admin: Fetch an `otpauth://` URI on-demand for a single account QR export.
 */
export async function exportVaultAccount(accountId: string): Promise<ExportVaultAccountResult> {
  const { data, error } = await supabase.functions.invoke('vault-admin', {
    body: { action: 'export_account', accountId },
  });

  if (error) {
    const parsed = await parseEdgeError(error, 'Failed to export account');
    return { account: null, uri: null, error: parsed.message, revoked: parsed.revoked };
  }

  return {
    account: data?.account ?? null,
    uri: typeof data?.uri === 'string' ? data.uri : null,
    error: null,
  };
}
