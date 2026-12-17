/**
 * Server-side AES-256-GCM encryption & RFC 6238/4226 OTP generator for Supabase Edge Functions.
 *
 * Ciphertext format (v2):
 *   "v2:" + base64( salt[16 bytes] || iv[12 bytes] || aesGcmCiphertext )
 *
 * Key source:
 *   Deno.env.get('VAULT_ENCRYPTION_KEY') — MUST be set via `supabase secrets set`.
 *
 * Backward compatibility:
 *   Reads legacy v1 payloads (without "v2:" prefix) using the legacy format ONLY
 *   during decryption so existing rows continue working without data loss. All
 *   subsequent writes always save in v2 format with VAULT_ENCRYPTION_KEY.
 */

export interface StoredOTPAccount {
  id: string;
  name: string;
  issuer: string;
  secretBase32: string;
  algorithm: 'SHA1' | 'SHA256' | 'SHA512';
  digits: number;
  type: 'totp' | 'hotp';
  counter: number;
  period: number;
}

export interface SafeOTPCodeAccount {
  id: string;
  name: string;
  issuer: string;
  algorithm: 'SHA1' | 'SHA256' | 'SHA512';
  digits: number;
  type: 'totp' | 'hotp';
  period: number;
  code: string;
  nextCode?: string;
  timeLeft: number;
}

const V2_PREFIX = 'v2:';
const PBKDF2_ITERATIONS = 100_000;

// Legacy v1 constants used strictly for one-way server-side migration of pre-Phase-4 rows
const LEGACY_V1_SALT = 'auth-vault-pbkdf2-salt-v1';
const LEGACY_V1_PASSPHRASE = 'auth-vault-encryption-key-2024';

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToUint8(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function getMasterKeySecret(): string {
  const secret = Deno.env.get('VAULT_ENCRYPTION_KEY')?.trim();
  if (!secret || secret.length < 32) {
    throw new Error(
      'Server misconfiguration: VAULT_ENCRYPTION_KEY secret must be set (at least 32 characters)'
    );
  }
  return secret;
}

// PBKDF2 (100k iterations) is the expensive part of every vault read.
// The vault blob's salt only changes when the vault is rewritten, so cache
// derived keys in isolate memory keyed by a hash of passphrase+salt.
// Bounded to a few entries; a cold isolate simply derives once again.
const derivedKeyCache = new Map<string, Promise<CryptoKey>>();
const DERIVED_KEY_CACHE_MAX = 4;

async function deriveAesKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const encoder = new TextEncoder();
  const fingerprint = new Uint8Array(
    await crypto.subtle.digest(
      'SHA-256',
      encoder.encode(`${passphrase}:${uint8ToBase64(salt)}`)
    )
  );
  const cacheKey = uint8ToBase64(fingerprint);

  const cached = derivedKeyCache.get(cacheKey);
  if (cached) return cached;

  const pending = (async () => {
    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      encoder.encode(passphrase),
      'PBKDF2',
      false,
      ['deriveKey']
    );
    return crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: salt as BufferSource,
        iterations: PBKDF2_ITERATIONS,
        hash: 'SHA-256',
      },
      keyMaterial,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  })();

  if (derivedKeyCache.size >= DERIVED_KEY_CACHE_MAX) {
    const oldest = derivedKeyCache.keys().next().value;
    if (oldest) derivedKeyCache.delete(oldest);
  }
  derivedKeyCache.set(cacheKey, pending);
  pending.catch(() => derivedKeyCache.delete(cacheKey));
  return pending;
}

export async function encryptVaultAccounts(accounts: StoredOTPAccount[]): Promise<string> {
  const masterKey = getMasterKeySecret();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(masterKey, salt);

  const plaintext = new TextEncoder().encode(JSON.stringify(accounts));
  const encryptedBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    plaintext
  );
  const ciphertext = new Uint8Array(encryptedBuf);

  const combined = new Uint8Array(salt.length + iv.length + ciphertext.length);
  combined.set(salt, 0);
  combined.set(iv, salt.length);
  combined.set(ciphertext, salt.length + iv.length);

  return V2_PREFIX + uint8ToBase64(combined);
}

export async function decryptVaultAccounts(
  payload: string
): Promise<{ accounts: StoredOTPAccount[]; isLegacyV1: boolean }> {
  if (payload.startsWith(V2_PREFIX)) {
    const masterKey = getMasterKeySecret();
    const combined = base64ToUint8(payload.slice(V2_PREFIX.length));
    if (combined.length < 29) {
      throw new Error('Corrupted v2 vault payload');
    }

    const salt = combined.slice(0, 16);
    const iv = combined.slice(16, 28);
    const ciphertext = combined.slice(28);
    const key = await deriveAesKey(masterKey, salt);

    const decryptedBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      key,
      ciphertext
    );
    const parsed = JSON.parse(new TextDecoder().decode(decryptedBuf));
    return {
      accounts: Array.isArray(parsed) ? (parsed as StoredOTPAccount[]) : [],
      isLegacyV1: false,
    };
  }

  // Legacy v1 decryption path for seamless server-side upgrade of existing records
  const combined = base64ToUint8(payload);
  if (combined.length < 13) {
    throw new Error('Corrupted legacy vault payload');
  }
  const iv = combined.slice(0, 12);
  const ciphertext = combined.slice(12);
  const legacyKey = await deriveAesKey(
    LEGACY_V1_PASSPHRASE,
    new TextEncoder().encode(LEGACY_V1_SALT)
  );
  const decryptedBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv },
    legacyKey,
    ciphertext
  );
  const parsed = JSON.parse(new TextDecoder().decode(decryptedBuf));
  return {
    accounts: Array.isArray(parsed) ? (parsed as StoredOTPAccount[]) : [],
    isLegacyV1: true,
  };
}

// ── RFC 4226 / RFC 6238 Server-Side OTP Generation (Web Crypto) ──────────────

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32ToBytes(input: string): Uint8Array {
  const clean = input.toUpperCase().replace(/[\s=-]+/g, '');
  let bits = 0;
  let value = 0;
  const output: number[] = [];

  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx === -1) {
      throw new Error('Invalid Base32 character');
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      output.push((value >>> bits) & 0xff);
    }
  }

  return new Uint8Array(output);
}

function mapHashAlgorithm(alg: 'SHA1' | 'SHA256' | 'SHA512'): 'SHA-1' | 'SHA-256' | 'SHA-512' {
  switch (alg) {
    case 'SHA256':
      return 'SHA-256';
    case 'SHA512':
      return 'SHA-512';
    default:
      return 'SHA-1';
  }
}

export async function generateOtpCode(
  account: StoredOTPAccount,
  nowMs: number = Date.now()
): Promise<{ code: string; timeLeft: number }> {
  const digits = account.digits === 8 ? 8 : 6;
  const period = account.period > 0 ? account.period : 30;
  const nowSec = Math.floor(nowMs / 1000);
  const timeLeft = period - (nowSec % period);

  try {
    const keyBytes = base32ToBytes(account.secretBase32);
    if (keyBytes.length === 0) {
      return { code: '—'.repeat(digits), timeLeft };
    }

    const counterValue =
      account.type === 'hotp'
        ? BigInt(Math.max(0, Math.floor(account.counter || 0)))
        : BigInt(Math.floor(nowSec / period));

    const counterBuf = new ArrayBuffer(8);
    const view = new DataView(counterBuf);
    view.setBigUint64(0, counterValue, false); // big-endian

    const hmacKey = await crypto.subtle.importKey(
      'raw',
      keyBytes as BufferSource,
      { name: 'HMAC', hash: mapHashAlgorithm(account.algorithm || 'SHA1') },
      false,
      ['sign']
    );

    const hmac = new Uint8Array(await crypto.subtle.sign('HMAC', hmacKey, counterBuf));
    const offset = hmac[hmac.length - 1] & 0x0f;
    const binary =
      ((hmac[offset] & 0x7f) << 24) |
      ((hmac[offset + 1] & 0xff) << 16) |
      ((hmac[offset + 2] & 0xff) << 8) |
      (hmac[offset + 3] & 0xff);

    const mod = 10 ** digits;
    const code = (binary % mod).toString().padStart(digits, '0');
    return { code, timeLeft };
  } catch {
    return { code: '—'.repeat(digits), timeLeft };
  }
}

export function buildOtpauthUri(account: StoredOTPAccount): string {
  const type = account.type === 'hotp' ? 'hotp' : 'totp';
  const issuer = account.issuer.trim();
  const label = issuer
    ? `${encodeURIComponent(issuer)}:${encodeURIComponent(account.name)}`
    : encodeURIComponent(account.name);

  const params = new URLSearchParams({
    secret: account.secretBase32.replace(/\s+/g, '').toUpperCase(),
    algorithm: account.algorithm || 'SHA1',
    digits: String(account.digits === 8 ? 8 : 6),
  });

  if (issuer) {
    params.set('issuer', issuer);
  }
  if (type === 'hotp') {
    params.set('counter', String(account.counter || 0));
  } else {
    params.set('period', String(account.period || 30));
  }

  return `otpauth://${type}/${label}?${params.toString()}`;
}
