import { useEffect, useState } from 'react';
import { Check, Loader2, X } from 'lucide-react';
import {
    AVATAR_STYLES,
    getAvatarSrc,
    type AvatarStyleId,
} from '../lib/avatar';

interface AvatarPickerProps {
    email: string;
    currentStyle: AvatarStyleId;
    onSelect: (style: AvatarStyleId) => Promise<string | null>;
    onClose: () => void;
}

export default function AvatarPicker({
    email,
    currentStyle,
    onSelect,
    onClose,
}: AvatarPickerProps) {
    const [saving, setSaving] = useState<AvatarStyleId | null>(null);
    const [error, setError] = useState<string | null>(null);

    const handleSelect = async (style: AvatarStyleId) => {
        if (style === currentStyle || saving) return;
        setSaving(style);
        setError(null);
        const err = await onSelect(style);
        setSaving(null);
        if (err) {
            setError(err);
        } else {
            onClose();
        }
    };

    return (
        <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
            onClick={onClose}
        >
            <div
                className="w-full max-w-md bg-[#0b101d] border border-white/10 rounded-2xl shadow-2xl p-5 max-h-[85vh] overflow-y-auto"
                onClick={(e) => e.stopPropagation()}
            >
                <div className="flex items-center justify-between mb-1">
                    <h2 className="text-base font-semibold text-white">
                        Choose your avatar
                    </h2>
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="Close"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] transition-colors"
                    >
                        <X size={16} />
                    </button>
                </div>
                <p className="text-xs text-slate-400 mb-4">
                    18 styles, generated from your email — your picture is
                    uniquely yours.
                </p>

                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                    {AVATAR_STYLES.map((style) => {
                        const isCurrent = style.id === currentStyle;
                        const isSaving = saving === style.id;
                        return (
                            <button
                                key={style.id}
                                type="button"
                                onClick={() => handleSelect(style.id)}
                                disabled={saving !== null}
                                aria-label={`${style.label} avatar`}
                                aria-pressed={isCurrent}
                                className={`relative flex flex-col items-center gap-1.5 rounded-xl border px-1 py-2.5 transition-colors ${
                                    isCurrent
                                        ? 'bg-emerald-500/10 border-emerald-400/50'
                                        : 'bg-white/[0.03] border-white/[0.08] hover:bg-white/[0.07] hover:border-white/20'
                                } disabled:opacity-60`}
                            >
                                <StaticAvatarPreview
                                    email={email}
                                    style={style.id}
                                />
                                <span className="text-[11px] text-slate-300 leading-none">
                                    {style.label}
                                </span>
                                {isCurrent && !isSaving && (
                                    <span className="absolute top-1 right-1 text-emerald-400">
                                        <Check size={12} strokeWidth={3} />
                                    </span>
                                )}
                                {isSaving && (
                                    <span className="absolute top-1 right-1 text-slate-300">
                                        <Loader2 size={12} className="animate-spin" />
                                    </span>
                                )}
                            </button>
                        );
                    })}
                </div>

                {error && (
                    <p className="mt-3 text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg px-3 py-2">
                        {error}
                    </p>
                )}
                <p className="mt-4 text-[11px] text-slate-500 leading-relaxed">
                    Faces style: “Adventurer Neutral” by Lisa Wischofsky, CC
                    BY 4.0.
                </p>
            </div>
        </div>
    );
}


/** Static SVG preview — 18 live (WebGL) avatars at once would be heavy. */
function StaticAvatarPreview({
    email,
    style,
}: {
    email: string;
    style: AvatarStyleId;
}) {
    const [src, setSrc] = useState<string | null>(null);
    useEffect(() => {
        let cancelled = false;
        getAvatarSrc(style, email)
            .then((value) => {
                if (!cancelled) setSrc(value);
            })
            .catch(() => undefined);
        return () => {
            cancelled = true;
        };
    }, [style, email]);
    if (!src) {
        return (
            <span className="inline-flex w-10 h-10 items-center justify-center rounded-full bg-slate-800 text-slate-400 text-sm font-bold uppercase">
                {email[0] || '?'}
            </span>
        );
    }
    return (
        <img
            src={src}
            alt=""
            width={40}
            height={40}
            className="rounded-full"
            draggable={false}
        />
    );
}
