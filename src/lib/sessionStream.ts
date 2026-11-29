import { supabase } from './supabase';
import { sanitizeThemeSettings, type VaultThemeSettings } from './themeSettings';

export type RevocationReason = 'kicked' | 'disabled' | 'banned' | 'deleted' | 'unauthorized';

export interface SessionStreamCallbacks {
  onConnected?: (info: { ip: string; serverTime: number }) => void;
  onRevoked: (reason: RevocationReason, message: string) => void;
  onVaultUpdated?: (updatedAt: string) => void;
  onThemeUpdated?: (settings: VaultThemeSettings) => void;
  onConnectionStateChange?: (connected: boolean) => void;
}

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

/**
 * Starts an authenticated Server-Sent Events (SSE) stream to `session-events`.
 * Uses `fetch()` with `Authorization: Bearer <jwt>` so the JWT never appears in URLs/logs.
 */
export function startSessionEventStream(callbacks: SessionStreamCallbacks): () => void {
  let stopped = false;
  let activeController: AbortController | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let retryDelayMs = 2_000;

  const scheduleReconnect = (delayMs: number) => {
    if (stopped) return;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(() => {
      if (!stopped) {
        void connect();
      }
    }, delayMs);
  };

  const handleParsedEvent = (eventName: string, rawData: string): boolean => {
    let payload: Record<string, unknown> = {};
    try {
      payload = rawData ? JSON.parse(rawData) : {};
    } catch {
      payload = {};
    }

    if (eventName === 'connected') {
      retryDelayMs = 2_000;
      callbacks.onConnectionStateChange?.(true);
      callbacks.onConnected?.({
        ip: typeof payload.ip === 'string' ? payload.ip : 'unknown',
        serverTime: typeof payload.serverTime === 'number' ? payload.serverTime : Date.now(),
      });
      return false;
    }

    if (eventName === 'revoked') {
      stopped = true;
      callbacks.onConnectionStateChange?.(false);
      const reason = (typeof payload.reason === 'string' ? payload.reason : 'kicked') as RevocationReason;
      const message =
        typeof payload.message === 'string' && payload.message
          ? payload.message
          : 'Your session has been revoked by an administrator.';
      callbacks.onRevoked(reason, message);
      return true;
    }

    if (eventName === 'vault_updated') {
      const updatedAt = typeof payload.updatedAt === 'string' ? payload.updatedAt : new Date().toISOString();
      callbacks.onVaultUpdated?.(updatedAt);
      return false;
    }

    if (eventName === 'theme_updated') {
      if (payload.themeSettings) {
        callbacks.onThemeUpdated?.(sanitizeThemeSettings(payload.themeSettings));
      }
      return false;
    }

    if (eventName === 'reconnect') {
      // Server requested clean reconnect before wall-clock limit
      retryDelayMs = 300;
      return true;
    }

    return false;
  };

  const connect = async () => {
    if (stopped) return;

    const { data: sessionData } = await supabase.auth.getSession();
    const accessToken = sessionData.session?.access_token;
    if (!accessToken || stopped) {
      callbacks.onConnectionStateChange?.(false);
      return;
    }

    const controller = new AbortController();
    activeController = controller;

    try {
      const res = await fetch(`${SUPABASE_URL}/functions/v1/session-events`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          apikey: SUPABASE_ANON_KEY,
          Accept: 'text/event-stream',
        },
        signal: controller.signal,
      });

      if (stopped) return;

      if (res.status === 401 || res.status === 403) {
        callbacks.onConnectionStateChange?.(false);
        let reason: RevocationReason = 'unauthorized';
        let message = 'Your session is no longer valid. Please sign in again.';
        try {
          const body = await res.json();
          if (typeof body?.code === 'string') {
            reason = body.code as RevocationReason;
          }
          if (typeof body?.error === 'string' && body.error) {
            message = body.error;
          }
        } catch {
          // Use fallback message
        }
        stopped = true;
        callbacks.onRevoked(reason, message);
        return;
      }

      if (!res.ok || !res.body) {
        callbacks.onConnectionStateChange?.(false);
        scheduleReconnect(retryDelayMs);
        retryDelayMs = Math.min(retryDelayMs * 2, 10_000);
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (!stopped) {
        const { value, done } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });

        // Process complete SSE frames separated by blank line
        let boundaryIdx = buffer.indexOf('\n\n');
        while (boundaryIdx !== -1) {
          const frame = buffer.slice(0, boundaryIdx);
          buffer = buffer.slice(boundaryIdx + 2);

          let eventName = 'message';
          const dataLines: string[] = [];

          for (const line of frame.split('\n')) {
            if (line.startsWith('event:')) {
              eventName = line.slice(6).trim();
            } else if (line.startsWith('data:')) {
              dataLines.push(line.slice(5).trim());
            }
          }

          if (dataLines.length > 0) {
            const shouldBreak = handleParsedEvent(eventName, dataLines.join('\n'));
            if (shouldBreak) {
              try {
                await reader.cancel();
              } catch {
                // Ignore cancel errors
              }
              break;
            }
          }

          boundaryIdx = buffer.indexOf('\n\n');
        }
      }

      if (!stopped) {
        scheduleReconnect(retryDelayMs);
        retryDelayMs = Math.min(Math.max(retryDelayMs * 2, 1_500), 10_000);
      }
    } catch (err) {
      if (stopped || (err instanceof DOMException && err.name === 'AbortError')) {
        return;
      }
      callbacks.onConnectionStateChange?.(false);
      scheduleReconnect(retryDelayMs);
      retryDelayMs = Math.min(retryDelayMs * 2, 10_000);
    }
  };

  void connect();

  return () => {
    stopped = true;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (activeController) {
      activeController.abort();
      activeController = null;
    }
    callbacks.onConnectionStateChange?.(false);
  };
}
