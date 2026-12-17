// Originkit Avatars (@originkit/avatars): name in, deterministic SVG out.
// The package is loaded lazily so it never weighs down the login page, and
// generated SVGs are cached per style+seed for the session.

export const AVATAR_STYLES = [
    { id: 'bots', label: 'Bots' },
    { id: 'blobs', label: 'Blobs' },
    { id: 'gummies', label: 'Gummies' },
    { id: 'mallows', label: 'Mallows' },
    { id: 'faces', label: 'Faces' },
    { id: 'bubbles', label: 'Bubbles' },
    { id: 'pixels', label: 'Pixels' },
    { id: 'glyphs', label: 'Glyphs' },
    { id: 'peeks', label: 'Peeks' },
    { id: 'doodles', label: 'Doodles' },
    { id: 'animals', label: 'Animals' },
    { id: 'buddies', label: 'Buddies' },
    { id: 'shapes', label: 'Shapes' },
    { id: 'critters', label: 'Critters' },
    { id: 'grins', label: 'Grins' },
    { id: 'knits', label: 'Knits' },
    { id: 'glances', label: 'Glances' },
    { id: 'auras', label: 'Auras' },
] as const;

export type AvatarStyleId = (typeof AVATAR_STYLES)[number]['id'];

export const DEFAULT_AVATAR_STYLE: AvatarStyleId = 'bots';

export function isAvatarStyleId(value: unknown): value is AvatarStyleId {
    return (
        typeof value === 'string' &&
        AVATAR_STYLES.some((style) => style.id === value)
    );
}

const svgCache = new Map<string, string>();
let modulePromise: Promise<typeof import('@originkit/avatars')> | null = null;

function loadAvatarsModule() {
    if (!modulePromise) {
        modulePromise = import('@originkit/avatars');
    }
    return modulePromise;
}

/** Returns a data-URI <img> src for the given style + seed (user email). */
export async function getAvatarSrc(
    style: AvatarStyleId,
    seed: string
): Promise<string> {
    const key = `${style}:${seed}`;
    const cached = svgCache.get(key);
    if (cached) return cached;
    const { createAvatar } = await loadAvatarsModule();
    const svg = createAvatar(style, seed);
    const src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    svgCache.set(key, src);
    return src;
}
