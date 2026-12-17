-- =============================================================================
-- Auth Vault: Phase 5 — Quota Optimization (replace SSE polling with Realtime)
-- Idempotent migration — safe to run on an existing Supabase project.
--
-- Previously the `session-events` Edge Function polled `profiles` and
-- `shared_accounts` every 1.5s per connected user, which exhausted the
-- Free-plan egress + log-ingestion quotas. This migration adds a tiny
-- `app_meta` table that clients subscribe to via Supabase Realtime instead:
--   * id = 'vault'  -> bumped whenever the encrypted vault row changes
--                      (payload stays NULL: no secret material ever leaves
--                      the server, clients just refetch codes once)
--   * id = 'theme'  -> carries the (non-secret) global theme settings JSON
-- A trigger on `shared_accounts` keeps `app_meta` in sync automatically, so
-- no Edge Function changes are required for the sync itself.
-- =============================================================================

-- 1. Metadata table (one row per concern)
CREATE TABLE IF NOT EXISTS public.app_meta (
    id TEXT PRIMARY KEY,
    payload JSONB,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.app_meta ENABLE ROW LEVEL SECURITY;

-- Active members may read metadata; writes happen only via the trigger
-- below (SECURITY DEFINER) or the service role.
DROP POLICY IF EXISTS "Active members can view app meta" ON public.app_meta;
CREATE POLICY "Active members can view app meta" ON public.app_meta
    FOR SELECT
    TO authenticated
    USING (public.is_active_member());

GRANT SELECT ON TABLE public.app_meta TO authenticated;
GRANT ALL ON TABLE public.app_meta TO service_role;

-- 2. Seed rows, backfilling from the current vault/theme state
INSERT INTO public.app_meta (id, payload, updated_at)
VALUES ('vault', NULL, NOW())
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.app_meta (id, payload, updated_at)
VALUES ('theme', NULL, NOW())
ON CONFLICT (id) DO NOTHING;

UPDATE public.app_meta m
SET updated_at = s.updated_at
FROM public.shared_accounts s
WHERE m.id = 'vault' AND s.id = 'global';

DO $$
DECLARE
    theme_json JSONB;
BEGIN
    BEGIN
        SELECT accounts_data::jsonb INTO theme_json
        FROM public.shared_accounts
        WHERE id = 'app_theme_settings';
    EXCEPTION WHEN OTHERS THEN
        theme_json := NULL;
    END;

    IF theme_json IS NOT NULL THEN
        UPDATE public.app_meta
        SET payload = theme_json, updated_at = NOW()
        WHERE id = 'theme';
    END IF;
END
$$;

-- 3. Trigger: mirror shared_accounts changes into app_meta
CREATE OR REPLACE FUNCTION public.sync_app_meta_from_shared_accounts()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    theme_json JSONB;
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD.id = 'global' THEN
            INSERT INTO public.app_meta (id, payload, updated_at)
            VALUES ('vault', NULL, NOW())
            ON CONFLICT (id) DO UPDATE
                SET payload = NULL, updated_at = EXCLUDED.updated_at;
        ELSIF OLD.id = 'app_theme_settings' THEN
            INSERT INTO public.app_meta (id, payload, updated_at)
            VALUES ('theme', NULL, NOW())
            ON CONFLICT (id) DO UPDATE
                SET payload = NULL, updated_at = EXCLUDED.updated_at;
        END IF;
        RETURN OLD;
    END IF;

    IF NEW.id = 'global' THEN
        -- Never copy the encrypted vault payload; only signal "changed".
        INSERT INTO public.app_meta (id, payload, updated_at)
        VALUES ('vault', NULL, NEW.updated_at)
        ON CONFLICT (id) DO UPDATE
            SET payload = NULL, updated_at = EXCLUDED.updated_at;
    ELSIF NEW.id = 'app_theme_settings' THEN
        BEGIN
            theme_json := NEW.accounts_data::jsonb;
        EXCEPTION WHEN OTHERS THEN
            theme_json := NULL;
        END;
        INSERT INTO public.app_meta (id, payload, updated_at)
        VALUES ('theme', theme_json, NEW.updated_at)
        ON CONFLICT (id) DO UPDATE
            SET payload = EXCLUDED.payload, updated_at = EXCLUDED.updated_at;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_app_meta ON public.shared_accounts;
CREATE TRIGGER trg_sync_app_meta
    AFTER INSERT OR UPDATE OR DELETE ON public.shared_accounts
    FOR EACH ROW
    EXECUTE FUNCTION public.sync_app_meta_from_shared_accounts();

-- 4. Publish app_meta to Realtime so clients get push updates
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = 'app_meta'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.app_meta;
    END IF;
END
$$;
