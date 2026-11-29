-- =============================================================================
-- Auth Vault: Phase 4 — Server-Side Vault Lockdown, Account Status Controls,
-- and IP Session Tracking (Idempotent Migration)
-- =============================================================================

-- 1. Extend `public.profiles` with account status, force-logout & IP metadata
ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active',
    ADD COLUMN IF NOT EXISTS status_reason TEXT,
    ADD COLUMN IF NOT EXISTS force_logout_after TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS banned_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS last_ip TEXT,
    ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'profiles_status_check'
          AND conrelid = 'public.profiles'::regclass
    ) THEN
        ALTER TABLE public.profiles
            ADD CONSTRAINT profiles_status_check
            CHECK (status IN ('active', 'disabled', 'banned'));
    END IF;
END
$$;

-- 2. Create `public.user_sessions` for per-account IP & device tracking
CREATE TABLE IF NOT EXISTS public.user_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    ip_address TEXT NOT NULL,
    user_agent TEXT,
    first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    is_online BOOLEAN NOT NULL DEFAULT TRUE,
    CONSTRAINT user_sessions_user_ip_unique UNIQUE (user_id, ip_address)
);

CREATE INDEX IF NOT EXISTS idx_user_sessions_user_id_last_seen
    ON public.user_sessions (user_id, last_seen_at DESC);

ALTER TABLE public.user_sessions ENABLE ROW LEVEL SECURITY;

-- 3. Update helper functions to require `status = 'active'`
CREATE OR REPLACE FUNCTION public.is_super_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.profiles
        WHERE id = auth.uid()
          AND role = 'super_admin'
          AND status = 'active'
    );
$$;

REVOKE ALL ON FUNCTION public.is_super_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_super_admin() TO authenticated;

CREATE OR REPLACE FUNCTION public.is_active_member()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.profiles
        WHERE id = auth.uid()
          AND status = 'active'
    );
$$;

REVOKE ALL ON FUNCTION public.is_active_member() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_active_member() TO authenticated;

-- 4. Lock down `public.shared_accounts` completely from direct client reads/writes!
-- Phase 4: ALL OTP secret decryption and TOTP generation runs strictly server-side
-- in Edge Functions using `service_role` + `VAULT_ENCRYPTION_KEY`.
DROP POLICY IF EXISTS "All authenticated users can view shared accounts" ON public.shared_accounts;
DROP POLICY IF EXISTS "Only super admins can update shared accounts" ON public.shared_accounts;
DROP POLICY IF EXISTS "Active members can view shared accounts" ON public.shared_accounts;
DROP POLICY IF EXISTS "Super admins can insert shared accounts" ON public.shared_accounts;
DROP POLICY IF EXISTS "Super admins can update shared accounts" ON public.shared_accounts;
DROP POLICY IF EXISTS "Super admins can delete shared accounts" ON public.shared_accounts;

-- Remove `shared_accounts` from Realtime so encrypted OTP payloads never broadcast to clients
DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = 'shared_accounts'
    ) THEN
        ALTER PUBLICATION supabase_realtime DROP TABLE public.shared_accounts;
    END IF;
END
$$;

-- 5. RLS for `public.user_sessions` (Super Admin read-only; writes via Edge Functions service_role)
DROP POLICY IF EXISTS "Super admins can view user sessions" ON public.user_sessions;
CREATE POLICY "Super admins can view user sessions" ON public.user_sessions
    FOR SELECT
    TO authenticated
    USING (public.is_super_admin());

-- 6. Enable Realtime on `public.profiles` so clients receive instant status/kick updates
-- (RLS still restricts regular users to ONLY their own row: id = auth.uid())
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = 'profiles'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.profiles;
    END IF;
END
$$;

-- 7. Strengthen `protect_super_admin_integrity()` to also block disabling/banning the last active super_admin
CREATE OR REPLACE FUNCTION public.protect_super_admin_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF auth.uid() IS NOT NULL AND OLD.id = auth.uid() THEN
            RAISE EXCEPTION 'Cannot delete your own profile';
        END IF;

        IF OLD.role = 'super_admin' THEN
            IF NOT EXISTS (
                SELECT 1
                FROM public.profiles
                WHERE role = 'super_admin'
                  AND status = 'active'
                  AND id <> OLD.id
            ) THEN
                RAISE EXCEPTION 'Cannot delete the last active super_admin account';
            END IF;
        END IF;
        RETURN OLD;
    END IF;

    IF TG_OP = 'UPDATE' THEN
        IF OLD.role = 'super_admin' AND (NEW.role <> 'super_admin' OR NEW.status <> 'active') THEN
            IF NOT EXISTS (
                SELECT 1
                FROM public.profiles
                WHERE role = 'super_admin'
                  AND status = 'active'
                  AND id <> OLD.id
            ) THEN
                RAISE EXCEPTION 'Cannot demote, disable, or ban the last active super_admin account';
            END IF;
        END IF;
        RETURN NEW;
    END IF;

    RETURN NULL;
END;
$$;

-- 8. Explicit table & schema GRANTs for `authenticated` and `service_role` (ensures zero 403/500 errors on new Supabase projects)
GRANT USAGE ON SCHEMA public TO authenticated, service_role;
GRANT SELECT, UPDATE, DELETE ON TABLE public.profiles TO authenticated;
GRANT SELECT ON TABLE public.user_sessions TO authenticated;
REVOKE ALL ON TABLE public.shared_accounts FROM anon, authenticated;
GRANT ALL ON TABLE public.profiles TO service_role;
GRANT ALL ON TABLE public.user_sessions TO service_role;
GRANT ALL ON TABLE public.shared_accounts TO service_role;

