import { lazy, Suspense } from 'react';
import {
    isAvatarStyleId,
    DEFAULT_AVATAR_STYLE,
    type AvatarStyleId,
} from '../lib/avatar';

// Live Originkit avatar: blinks, eyes follow the pointer, reacts to taps.
// Bots/Blobs/Gummies/Mallows render in 3D (WebGL) like the studio; the rest
// animate as SVG. Lazy-loaded so the login page never pays for it.
const LiveAvatar = lazy(() =>
    import('@originkit/avatars/react').then((mod) => ({ default: mod.Avatar }))
);

interface UserAvatarProps {
    email: string;
    style?: string | null;
    size?: number;
    className?: string;
    /** Set false for static contexts (e.g. the 18-style picker grid). */
    animate?: boolean;
}

export default function UserAvatar({
    email,
    style,
    size = 36,
    className = '',
    animate = true,
}: UserAvatarProps) {
    const styleId: AvatarStyleId = isAvatarStyleId(style)
        ? style
        : DEFAULT_AVATAR_STYLE;

    const fallback = (
        <span
            className={`inline-flex items-center justify-center rounded-full bg-slate-800 border border-slate-700/60 text-slate-200 font-bold uppercase shrink-0 ${className}`}
            style={{ width: size, height: size, fontSize: size * 0.4 }}
            aria-hidden="true"
        >
            {email[0] || '?'}
        </span>
    );

    return (
        <Suspense fallback={fallback}>
            <span
                className={`inline-flex shrink-0 overflow-hidden rounded-full ${className}`}
                style={{ width: size, height: size }}
            >
                <LiveAvatar
                    style={styleId}
                    name={email}
                    size={size}
                    animate={animate}
                    follow={animate}
                />
            </span>
        </Suspense>
    );
}
