-- =============================================================================
-- Auth Vault: per-user Originkit avatar style
-- Each user picks one of the 18 Originkit avatar styles; the picture itself
-- is generated client-side from their email seed, only the style id is stored.
-- =============================================================================

ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS avatar_style TEXT NOT NULL DEFAULT 'bots';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'profiles_avatar_style_check'
    ) THEN
        ALTER TABLE public.profiles
            ADD CONSTRAINT profiles_avatar_style_check
            CHECK (avatar_style IN (
                'bots', 'blobs', 'gummies', 'mallows', 'faces', 'bubbles',
                'pixels', 'glyphs', 'peeks', 'doodles', 'animals', 'buddies',
                'shapes', 'critters', 'grins', 'knits', 'glances', 'auras'
            ));
    END IF;
END
$$;

-- Users may change ONLY their own avatar style. A SECURITY DEFINER RPC is
-- used instead of an UPDATE policy so a regular user can never touch role,
-- status, or any other profile column through this path.
CREATE OR REPLACE FUNCTION public.set_avatar_style(p_style TEXT)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'not authenticated';
    END IF;
    UPDATE public.profiles
    SET avatar_style = p_style
    WHERE id = auth.uid();
    RETURN p_style;
END;
$$;

REVOKE ALL ON FUNCTION public.set_avatar_style(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_avatar_style(TEXT) TO authenticated;
