import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { Check, Loader2, Sparkles, X, SlidersHorizontal, Globe } from 'lucide-react';
import {
  BACKGROUND_PRESETS,
  type BackgroundIntensity,
  type BackgroundPresetId,
  type VaultThemeSettings,
} from '../lib/themeSettings';

interface BackgroundPickerModalProps {
  savedSettings: VaultThemeSettings;
  onPreview: (draft: VaultThemeSettings) => void;
  onSave: (next: VaultThemeSettings) => Promise<void>;
  onClose: () => void;
}

const INTENSITY_OPTIONS: Array<{ id: BackgroundIntensity; label: string; hint: string }> = [
  { id: 'subtle', label: 'Subtle', hint: 'Max code readability' },
  { id: 'balanced', label: 'Balanced', hint: 'Recommended' },
  { id: 'vivid', label: 'Vivid', hint: '100% full WebGL' },
];

function PresetThumbnail({ id }: { id: BackgroundPresetId }) {
  switch (id) {
    case 'none':
      return (
        <div className="relative w-full h-24 rounded-lg overflow-hidden bg-[#070a12] border border-white/[0.06] flex items-center justify-center">
          <div
            className="absolute inset-0"
            style={{
              background:
                'radial-gradient(ellipse 80% 70% at 50% 0%, rgba(16,185,129,0.16), transparent 70%)',
            }}
          />
          <span className="relative text-[11px] font-mono uppercase tracking-widest text-slate-500">
            Static Dark
          </span>
        </div>
      );
    case 'frond-burst':
      return (
        <div className="relative w-full h-24 rounded-lg overflow-hidden bg-[#02080A] border border-white/[0.06]">
          <svg viewBox="0 0 200 96" className="w-full h-full">
            <defs>
              <radialGradient id="fb-core" cx="50%" cy="98%" r="58%">
                <stop offset="0%" stopColor="#ffffff" stopOpacity="0.98" />
                <stop offset="22%" stopColor="#dfffff" stopOpacity="0.58" />
                <stop offset="55%" stopColor="#1fb8a8" stopOpacity="0.2" />
                <stop offset="100%" stopColor="#02080A" stopOpacity="0" />
              </radialGradient>
            </defs>
            {Array.from({ length: 20 }).map((_, i) => {
              const t = (i / 19) * 2 - 1;
              const isLeft = t < 0;
              const x1 = 100 + t * 24;
              const x2 = 100 + t * 68;
              const endX = 100 + t * 92;
              const endY = 12 + Math.abs(t) * 52;
              return (
                <path
                  key={i}
                  d={`M 100 95 C ${x1.toFixed(1)} 64 ${x2.toFixed(1)} 38 ${endX.toFixed(1)} ${endY.toFixed(1)}`}
                  fill="none"
                  stroke={isLeft ? '#1FB8A8' : '#2E3FD8'}
                  strokeWidth={Math.abs(t) < 0.25 ? '1.2' : '0.85'}
                  opacity={0.78 - Math.abs(t) * 0.35}
                />
              );
            })}
            <rect width="200" height="96" fill="url(#fb-core)" />
          </svg>
        </div>
      );
    case 'cursor-ring-field':
      return (
        <div className="relative w-full h-24 rounded-lg overflow-hidden bg-[#04050A] border border-white/[0.06]">
          <svg viewBox="0 0 200 96" className="w-full h-full">
            <defs>
              <radialGradient id="crf-g" cx="62%" cy="55%" r="55%">
                <stop offset="0%" stopColor="#00FFDA" stopOpacity="0.35" />
                <stop offset="50%" stopColor="#FFF500" stopOpacity="0.18" />
                <stop offset="100%" stopColor="#04050A" stopOpacity="0" />
              </radialGradient>
            </defs>
            <rect width="200" height="96" fill="url(#crf-g)" />
            {[
              [22, 74, '#FFF500', 0.85, 25], [38, 64, '#00FFDA', 0.7, 15], [55, 76, '#00FFDA', 0.9, -15],
              [74, 56, '#00FFDA', 0.95, 35], [94, 40, '#00FFDA', 0.85, 55], [116, 30, '#00FFDA', 0.95, 78],
              [138, 36, '#00FFDA', 0.9, 108], [156, 52, '#FFF500', 0.8, 138], [148, 74, '#00FFDA', 0.85, 165],
              [124, 80, '#00FFDA', 0.9, 12], [98, 72, '#00FFDA', 0.9, -22], [176, 68, '#9C2626', 0.85, 145],
              [30, 30, '#00FFDA', 0.3, 18], [66, 22, '#00FFDA', 0.25, 42], [174, 28, '#9C2626', 0.45, 120],
            ].map(([x, y, fill, op, rot], idx) => (
              <rect
                key={idx}
                x={Number(x) - 4}
                y={Number(y) - 1.5}
                width="8"
                height="3"
                rx="1.5"
                fill={String(fill)}
                opacity={Number(op)}
                transform={`rotate(${rot} ${x} ${y})`}
              />
            ))}
          </svg>
        </div>
      );
  }
}

export default function BackgroundPickerModal({
  savedSettings,
  onPreview,
  onSave,
  onClose,
}: BackgroundPickerModalProps) {
  const [draft, setDraft] = useState<VaultThemeSettings>(savedSettings);
  const [saving, setSaving] = useState(false);

  // Sync live preview behind the modal whenever draft changes
  useEffect(() => {
    onPreview(draft);
  }, [draft, onPreview]);

  // Escape to cancel & revert preview
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) {
        onPreview(savedSettings);
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [saving, savedSettings, onPreview, onClose]);

  const handleCancel = () => {
    if (saving) return;
    onPreview(savedSettings);
    onClose();
  };

  const handleApply = async () => {
    setSaving(true);
    try {
      await onSave(draft);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const hasChanges =
    draft.background !== savedSettings.background ||
    draft.intensity !== savedSettings.intensity;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/55 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) handleCancel();
      }}
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-labelledby="bg-studio-title"
        initial={{ opacity: 0, scale: 0.96, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 12 }}
        transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
        className="w-full max-w-2xl max-h-[90dvh] flex flex-col bg-[#0a0f1c]/88 backdrop-blur-2xl border border-white/[0.09] rounded-2xl shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-white/[0.07]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/12 border border-emerald-500/25 flex items-center justify-center shrink-0">
              <Sparkles size={18} className="text-emerald-400" />
            </div>
            <div className="min-w-0">
              <h2 id="bg-studio-title" className="text-base font-semibold text-white">
                Vault Backdrop Studio
              </h2>
              <p className="text-xs text-slate-400 truncate">
                Super Admin • Powered by official OriginKit WebGL2 components (lazy-loaded)
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleCancel}
            aria-label="Close backdrop studio"
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-5">
          {/* Preset Grid */}
          <div>
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-medium uppercase tracking-wider text-slate-400">
                Background Animation
              </span>
              <span className="text-[11px] text-emerald-400/90">
                Live WebGL preview active behind panel
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {BACKGROUND_PRESETS.map((preset) => {
                const selected = draft.background === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setDraft((prev) => ({ ...prev, background: preset.id }))}
                    className={`group text-left p-2.5 rounded-xl border transition-all duration-200 ${
                      selected
                        ? 'bg-emerald-500/[0.09] border-emerald-400/60 ring-1 ring-emerald-400/30 shadow-lg shadow-emerald-950/30'
                        : 'bg-white/[0.025] border-white/[0.07] hover:bg-white/[0.05] hover:border-white/[0.15]'
                    }`}
                  >
                    <div className="relative mb-2.5">
                      <PresetThumbnail id={preset.id} />
                      <span className="absolute top-1.5 left-1.5 text-[10px] font-medium px-1.5 py-0.5 rounded-md bg-black/75 text-slate-200 border border-white/10">
                        {preset.badge}
                      </span>
                      {selected && (
                        <span className="absolute top-1.5 right-1.5 w-5 h-5 rounded-full bg-emerald-500 text-slate-950 flex items-center justify-center shadow">
                          <Check size={12} strokeWidth={3} />
                        </span>
                      )}
                    </div>

                    <p className="text-sm font-semibold text-white leading-tight">
                      {preset.name}
                    </p>
                    <p className="text-[11px] text-slate-400 mt-1 line-clamp-2 leading-relaxed">
                      {preset.description}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Intensity Control */}
          {draft.background !== 'none' && (
            <div className="p-3.5 rounded-xl bg-white/[0.025] border border-white/[0.07]">
              <div className="flex items-center gap-2 mb-2.5">
                <SlidersHorizontal size={14} className="text-slate-400" />
                <span className="text-xs font-medium text-slate-300">
                  Visual Intensity
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {INTENSITY_OPTIONS.map((opt) => {
                  const active = draft.intensity === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setDraft((prev) => ({ ...prev, intensity: opt.id }))}
                      className={`px-3 py-2 rounded-lg border text-left transition-all ${
                        active
                          ? 'bg-emerald-500/15 border-emerald-400/50 text-white'
                          : 'bg-white/[0.02] border-white/[0.06] text-slate-400 hover:text-slate-200 hover:bg-white/[0.04]'
                      }`}
                    >
                      <div className="text-xs font-semibold">{opt.label}</div>
                      <div className="text-[10px] text-slate-400 mt-0.5">{opt.hint}</div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-t border-white/[0.07] bg-black/25">
          <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
            <Globe size={13} className="text-emerald-400/80 shrink-0" />
            <span>Applies globally to all active Vault users</span>
          </div>

          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={handleCancel}
              disabled={saving}
              className="px-3.5 py-2 text-xs font-medium text-slate-300 hover:text-white bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] rounded-lg transition-colors"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleApply()}
              disabled={saving || !hasChanges}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 disabled:bg-emerald-500/30 disabled:text-slate-400 rounded-lg transition-colors"
            >
              {saving ? (
                <>
                  <Loader2 size={14} className="animate-spin" />
                  Applying...
                </>
              ) : (
                <>
                  <Check size={14} />
                  Apply Backdrop
                </>
              )}
            </button>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
