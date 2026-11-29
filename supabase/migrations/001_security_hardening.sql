-- =============================================================================
-- Auth Vault: Unified Hardened Schema, Triggers, and Row-Level Security (Phase 3)
-- Idempotent migration — safe to run on an existing Supabase project.
-- =============================================================================

-- 1. Tables
CREATE TABLE IF NOT EXISTS public.profiles (
    id UUID REFERENCES auth.users(id) ON DELETE CASCADE PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    role TEXT NOT NULL DEFAULT 'user',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Enforce strict role domain ('super_admin' | 'user')
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'profiles_role_check'
          AND conrelid = 'public.profiles'::regclass
    ) THEN
        ALTER TABLE public.profiles
            ADD CONSTRAINT profiles_role_check
            CHECK (role IN ('super_admin', 'user'));
    END IF;
END
$$;

CREATE TABLE IF NOT EXISTS public.shared_accounts (
    id TEXT PRIMARY KEY,
    accounts_data TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Enable Row-Level Security
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shared_accounts ENABLE ROW LEVEL SECURITY;

-- 2. Clean up obsolete delete trigger (user deletion now runs via Edge Function auth.admin.deleteUser -> CASCADE)
DROP TRIGGER IF EXISTS on_profile_deleted ON public.profiles;
DROP FUNCTION IF EXISTS public.handle_deleted_profile();

-- 3. Hardened SECURITY DEFINER helper functions (with fixed search_path to prevent hijacking & RLS recursion)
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
    );
$$;

REVOKE ALL ON FUNCTION public.is_active_member() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_active_member() TO authenticated;

-- 4. Drop ALL legacy / conflicting RLS policies
DROP POLICY IF EXISTS "Users can view their own profile" ON public.profiles;
DROP POLICY IF EXISTS "Super admins can manage all profiles" ON public.profiles;
DROP POLICY IF EXISTS "Super admins can modify profiles" ON public.profiles;
DROP POLICY IF EXISTS "Anyone can read profiles" ON public.profiles;
DROP POLICY IF EXISTS "Super admins can update profiles" ON public.profiles;
DROP POLICY IF EXISTS "Super admins can delete profiles" ON public.profiles;
DROP POLICY IF EXISTS "Profiles select own or super_admin" ON public.profiles;
DROP POLICY IF EXISTS "Profiles update super_admin only" ON public.profiles;
DROP POLICY IF EXISTS "Profiles delete super_admin non-self" ON public.profiles;

DROP POLICY IF EXISTS "All authenticated users can view shared accounts" ON public.shared_accounts;
DROP POLICY IF EXISTS "Only super admins can update shared accounts" ON public.shared_accounts;
DROP POLICY IF EXISTS "Active members can view shared accounts" ON public.shared_accounts;
DROP POLICY IF EXISTS "Super admins can insert shared accounts" ON public.shared_accounts;
DROP POLICY IF EXISTS "Super admins can update shared accounts" ON public.shared_accounts;
DROP POLICY IF EXISTS "Super admins can delete shared accounts" ON public.shared_accounts;

-- 5. Least-privilege RLS policies for `public.profiles`
-- Regular users can ONLY read their own profile (prevents user/admin enumeration).
-- Super Admins can read all profiles.
CREATE POLICY "Profiles select own or super_admin" ON public.profiles
    FOR SELECT
    TO authenticated
    USING (id = auth.uid() OR public.is_super_admin());

-- Only Super Admins may update profiles.
CREATE POLICY "Profiles update super_admin only" ON public.profiles
    FOR UPDATE
    TO authenticated
    USING (public.is_super_admin())
    WITH CHECK (public.is_super_admin());

-- Only Super Admins may delete non-super-admin, non-self profiles.
-- (Primary user deletion should still go through the `admin-delete-user` Edge Function.)
CREATE POLICY "Profiles delete super_admin non-self" ON public.profiles
    FOR DELETE
    TO authenticated
    USING (
        public.is_super_admin()
        AND id <> auth.uid()
        AND role <> 'super_admin'
    );

-- Note: No direct client INSERT policy on `profiles`; inserts happen only via
-- `handle_new_user()` trigger or `service_role` in `admin-create-user`.

-- 6. Least-privilege RLS policies for `public.shared_accounts`
-- Requires caller to exist in `public.profiles` (blocks orphaned/deleted auth tokens).
CREATE POLICY "Active members can view shared accounts" ON public.shared_accounts
    FOR SELECT
    TO authenticated
    USING (public.is_active_member());

CREATE POLICY "Super admins can insert shared accounts" ON public.shared_accounts
    FOR INSERT
    TO authenticated
    WITH CHECK (public.is_super_admin());

CREATE POLICY "Super admins can update shared accounts" ON public.shared_accounts
    FOR UPDATE
    TO authenticated
    USING (public.is_super_admin())
    WITH CHECK (public.is_super_admin());

CREATE POLICY "Super admins can delete shared accounts" ON public.shared_accounts
    FOR DELETE
    TO authenticated
    USING (public.is_super_admin());

-- 7. Hardened signup trigger: ALWAYS assign least-privilege 'user' role (no auto-superadmin!)
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    INSERT INTO public.profiles (id, email, role)
    VALUES (NEW.id, LOWER(NEW.email), 'user')
    ON CONFLICT (id) DO NOTHING;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW
    EXECUTE PROCEDURE public.handle_new_user();

-- 8. Protect Super Admin integrity at the database level
-- Prevents self-deletion by authenticated users and prevents removing/demoting the last super_admin.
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
                  AND id <> OLD.id
            ) THEN
                RAISE EXCEPTION 'Cannot delete the last super_admin account';
            END IF;
        END IF;
        RETURN OLD;
    END IF;

    IF TG_OP = 'UPDATE' THEN
        IF OLD.role = 'super_admin' AND NEW.role <> 'super_admin' THEN
            IF NOT EXISTS (
                SELECT 1
                FROM public.profiles
                WHERE role = 'super_admin'
                  AND id <> OLD.id
            ) THEN
                RAISE EXCEPTION 'Cannot demote the last super_admin account';
            END IF;
        END IF;
        RETURN NEW;
    END IF;

    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_super_admin_integrity ON public.profiles;
CREATE TRIGGER trg_protect_super_admin_integrity
    BEFORE UPDATE OR DELETE ON public.profiles
    FOR EACH ROW
    EXECUTE PROCEDURE public.protect_super_admin_integrity();

-- 9. Ensure Realtime is enabled for `public.shared_accounts` (idempotent)
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = 'shared_accounts'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.shared_accounts;
    END IF;
END
$$;

-- =============================================================================
-- POST-MIGRATION CHECK (Run manually in Supabase SQL Editor to verify roles):
--
--   SELECT id, email, role, created_at FROM public.profiles ORDER BY created_at;
--
-- If your primary Super Admin account needs to be promoted explicitly:
--
--   UPDATE public.profiles
--   SET role = 'super_admin'
--   WHERE email = 'superadmin@auth.com';
-- =============================================================================
