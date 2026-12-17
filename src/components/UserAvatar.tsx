import { useEffect, useState } from 'react';
import {
    getAvatarSrc,
    isAvatarStyleId,
    DEFAULT_AVATAR_STYLE,
    type AvatarStyleId,
} from '../lib/avatar';

interface UserAvatarProps {
    email: string;
    style?: string | null;
    size?: number;
    className?: string;
}

/**
 * Originkit avatar seeded by the user's email. Falls back to the email's
 * first letter until the (lazy-loaded) SVG is ready.
 */
export default function UserAvatar({
    email,
    style,
    size = 36,
    className = '',
}: UserAvatarProps) {
    const styleId: AvatarStyleId = isAvatarStyleId(style)
        ? style
        : DEFAULT_AVATAR_STYLE;
    const [src, setSrc] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;
        getAvatarSrc(styleId, email)
            .then((value) => {
                if (!cancelled) setSrc(value);
            })
            .catch(() => {
                if (!cancelled) setSrc(null);
            });
        return () => {
            cancelled = true;
        };
    }, [styleId, email]);

    if (!src) {
        return (
            <span
                className={`inline-flex items-center justify-center rounded-full bg-slate-800 border border-slate-700/60 text-slate-200 font-bold uppercase shrink-0 ${className}`}
                style={{ width: size, height: size, fontSize: size * 0.4 }}
                aria-hidden="true"
            >
                {email[0] || '?'}
            </span>
        );
    }

    return (
        <img
            src={src}
            alt=""
            width={size}
            height={size}
            className={`rounded-full shrink-0 ${className}`}
            style={{ width: size, height: size }}
            draggable={false}
        />
    );
}
