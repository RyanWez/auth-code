import { memo, useState, useRef, useEffect, type PointerEvent as ReactPointerEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Check, Copy, GripVertical, QrCode, Trash2, AlertCircle } from 'lucide-react';
import type { VaultAccountCode } from '../lib/storage';
import type { VaultViewMode } from '../lib/themeSettings';

function getAvatarStyle(str: string): { bg: string; border: string; text: string } {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = str.charCodeAt(i) + ((hash << 5) - hash);
  }
  const palettes = [
    { bg: 'rgba(16, 185, 129, 0.14)', border: 'rgba(16, 185, 129, 0.28)', text: '#34d399' },
    { bg: 'rgba(6, 182, 212, 0.14)', border: 'rgba(6, 182, 212, 0.28)', text: '#22d3ee' },
    { bg: 'rgba(59, 130, 246, 0.14)', border: 'rgba(59, 130, 246, 0.28)', text: '#60a5fa' },
    { bg: 'rgba(139, 92, 246, 0.14)', border: 'rgba(139, 92, 246, 0.28)', text: '#a78bfa' },
    { bg: 'rgba(245, 158, 11, 0.14)', border: 'rgba(245, 158, 11, 0.28)', text: '#fbbf24' },
    { bg: 'rgba(244, 63, 94, 0.14)', border: 'rgba(244, 63, 94, 0.28)', text: '#fb7185' },
    { bg: 'rgba(20, 184, 166, 0.14)', border: 'rgba(20, 184, 166, 0.28)', text: '#2dd4bf' },
    { bg: 'rgba(249, 115, 22, 0.14)', border: 'rgba(249, 115, 22, 0.28)', text: '#fb923c' },
  ];
  return palettes[Math.abs(hash) % palettes.length];
}

function formatCode(code: string): string {
  if (code.length === 8) return `${code.slice(0, 4)} ${code.slice(4)}`;
  if (code.length === 6) return `${code.slice(0, 3)} ${code.slice(3)}`;
  return code;
}

function legacyCopyText(text: string): boolean {
  const previousFocus = document.activeElement as HTMLElement | null;
  const field = document.createElement('textarea');
  field.value = text;
  field.setAttribute('readonly', '');
  field.style.cssText = 'position:fixed;inset-block-start:0;opacity:0;pointer-events:none;';
  document.body.append(field);
  field.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    field.remove();
    previousFocus?.focus?.({ preventScroll: true });
  }
}

let lastAnnouncement = '';

export interface AccountCardProps {
  account: VaultAccountCode;
  /** Offset between server clock and local clock (ms). Stable between
   *  fetches, so memoized cards don't re-render from the parent tick. */
  serverOffsetMs: number;
  viewMode?: VaultViewMode;
  onDelete: (id: string) => void;
  onExport: (account: VaultAccountCode) => void;
  readOnly?: boolean;
  dragListeners?: Record<string, unknown> | null;
  dragAttributes?: Record<string, unknown> | null;
}

function AccountCard({
  account,
  serverOffsetMs,
  viewMode = 'grid',
  onDelete,
  onExport,
  readOnly = false,
  dragListeners,
  dragAttributes,
}: AccountCardProps) {
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [liveMessage, setLiveMessage] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);

  const cardRef = useRef<HTMLDivElement>(null);
  const copyTimerRef = useRef<number | null>(null);
  const deleteTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      if (deleteTimerRef.current) window.clearTimeout(deleteTimerRef.current);
    };
  }, []);

  // Own 1s countdown tick (paused while tab hidden) so the parent App
  // doesn't re-render the whole grid twice a second.
  const [nowSec, setNowSec] = useState(() => (Date.now() + serverOffsetMs) / 1000);
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') {
        setNowSec((Date.now() + serverOffsetMs) / 1000);
      }
    }, 1000);
    return () => clearInterval(id);
  }, [serverOffsetMs]);

  const period = account.period > 0 ? account.period : 30;
  const elapsed = nowSec % period;
  const timeLeft = Math.max(1, Math.ceil(period - elapsed));
  const remainingRatio = Math.max(0, Math.min(1, (period - elapsed) / period));
  const isLow = timeLeft <= 5;

  const displayName = account.issuer || account.name || 'Unknown';
  const avatar = getAvatarStyle(displayName);
  const formatted = formatCode(account.code);

  const announce = (msg: string) => {
    let nextMsg = msg;
    if (nextMsg === lastAnnouncement) nextMsg += '\u00A0';
    lastAnnouncement = nextMsg;
    setLiveMessage(nextMsg);
  };

  const handleCopy = async () => {
    if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);

    let ok = false;
    try {
      await navigator.clipboard.writeText(account.code);
      ok = true;
    } catch {
      ok = legacyCopyText(account.code);
    }

    setCopyState(ok ? 'copied' : 'failed');
    announce(ok ? `Copied ${displayName} code` : 'Copy failed');

    copyTimerRef.current = window.setTimeout(() => {
      setCopyState('idle');
      setLiveMessage('');
    }, 1600);
  };

  const handleDeleteClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (confirmDelete) {
      if (deleteTimerRef.current) window.clearTimeout(deleteTimerRef.current);
      onDelete(account.id);
    } else {
      setConfirmDelete(true);
      if (deleteTimerRef.current) window.clearTimeout(deleteTimerRef.current);
      deleteTimerRef.current = window.setTimeout(() => setConfirmDelete(false), 3000);
    }
  };

  const handleExportClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    onExport(account);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const el = cardRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    el.style.setProperty('--mx', `${e.clientX - rect.left}px`);
    el.style.setProperty('--my', `${e.clientY - rect.top}px`);
  };

  const isCompact = viewMode === 'compact';

  return (
    <div
      ref={cardRef}
      onPointerMove={handlePointerMove}
      onClick={() => void handleCopy()}
      data-copied={copyState === 'copied' ? '' : undefined}
      className={`vault-card-spotlight group relative overflow-hidden rounded-2xl border backdrop-blur-xl transition-all duration-200 cursor-pointer select-none ${
        copyState === 'copied'
          ? 'bg-emerald-950/45 border-emerald-400/55 shadow-lg shadow-emerald-950/40'
          : copyState === 'failed'
            ? 'bg-red-950/35 border-red-400/45'
            : 'bg-[#0b101d]/80 hover:bg-[#0f1628]/90 border-white/[0.07] hover:border-emerald-400/30 hover:shadow-xl hover:shadow-black/40'
      }`}
    >
      {/* Accessible live region outside button */}
      <span className="sr-only" role="status" aria-live="polite">
        {liveMessage}
      </span>

      <div className={isCompact ? 'px-3.5 py-2.5' : 'p-4 pb-4.5'}>
        {isCompact ? (
          /* ── Compact List Row ─────────────────────────────────────────────── */
          <div className="flex items-center gap-3">
            {!readOnly && dragListeners && (
              <div
                {...dragAttributes}
                {...dragListeners}
                onClick={(e) => e.stopPropagation()}
                title="Drag to reorder"
                className="cursor-grab active:cursor-grabbing text-slate-600 hover:text-slate-200 transition-colors touch-none shrink-0"
              >
                <GripVertical size={15} />
              </div>
            )}

            <div
              className="w-8 h-8 rounded-lg flex items-center justify-center text-xs font-bold shrink-0 border"
              style={{ backgroundColor: avatar.bg, borderColor: avatar.border, color: avatar.text }}
            >
              {displayName[0]?.toUpperCase() || '?'}
            </div>

            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-white truncate leading-tight">
                {account.issuer || 'No Issuer'}
              </p>
              <p className="text-xs text-slate-400 truncate mt-0.5">{account.name}</p>
            </div>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                void handleCopy();
              }}
              aria-label={`Copy OTP code for ${displayName} ${account.name}`}
              className="flex items-center gap-2 px-2.5 py-1 rounded-lg bg-white/[0.03] group-hover:bg-white/[0.06] border border-white/[0.05] transition-colors shrink-0 focus-visible:outline-2 focus-visible:outline-emerald-400"
            >
              <AnimatePresence mode="wait" initial={false}>
                <motion.span
                  key={account.code}
                  initial={{ opacity: 0.35, y: 3 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0.35, y: -3 }}
                  transition={{ duration: 0.16 }}
                  className={`font-mono text-lg sm:text-xl font-bold tracking-[0.14em] tabular-nums ${
                    copyState === 'copied'
                      ? 'text-emerald-300'
                      : isLow
                        ? 'text-amber-400'
                        : 'text-white'
                  }`}
                >
                  {formatted}
                </motion.span>
              </AnimatePresence>
              {copyState === 'copied' ? (
                <Check size={15} className="text-emerald-400 shrink-0" aria-hidden="true" />
              ) : copyState === 'failed' ? (
                <AlertCircle size={15} className="text-red-400 shrink-0" aria-hidden="true" />
              ) : (
                <Copy
                  size={14}
                  className="text-slate-500 group-hover:text-emerald-400 transition-colors shrink-0"
                  aria-hidden="true"
                />
              )}
            </button>

            {!readOnly && (
              <div
                className="flex items-center gap-1 shrink-0 card-hover-actions"
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  onClick={handleExportClick}
                  aria-label={`Export QR for ${displayName}`}
                  title="Export QR"
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.08] transition-colors"
                >
                  <QrCode size={14} />
                </button>
                <button
                  type="button"
                  onClick={handleDeleteClick}
                  aria-label={confirmDelete ? `Confirm delete ${displayName}` : `Delete ${displayName}`}
                  title={confirmDelete ? 'Click again to delete' : 'Delete account'}
                  className={`p-1.5 rounded-lg transition-colors ${
                    confirmDelete
                      ? 'bg-red-500 text-white'
                      : 'text-slate-400 hover:text-red-400 hover:bg-red-500/15'
                  }`}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            )}
          </div>
        ) : (
          /* ── Modern Bento Grid Card ──────────────────────────────────────── */
          <div className="flex flex-col gap-3.5">
            {/* Top Header Row */}
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                {!readOnly && dragListeners && (
                  <div
                    {...dragAttributes}
                    {...dragListeners}
                    onClick={(e) => e.stopPropagation()}
                    title="Drag to reorder"
                    className="-ml-1 p-1 cursor-grab active:cursor-grabbing text-slate-600 hover:text-slate-200 transition-colors touch-none shrink-0"
                  >
                    <GripVertical size={15} />
                  </div>
                )}

                <div
                  className="w-9 h-9 rounded-xl flex items-center justify-center text-sm font-bold shrink-0 border shadow-inner"
                  style={{
                    backgroundColor: avatar.bg,
                    borderColor: avatar.border,
                    color: avatar.text,
                  }}
                >
                  {displayName[0]?.toUpperCase() || '?'}
                </div>

                <div className="min-w-0">
                  <p className="text-sm font-semibold text-white truncate leading-snug">
                    {account.issuer || 'No Issuer'}
                  </p>
                  <p className="text-xs text-slate-400 truncate">{account.name}</p>
                </div>
              </div>

              {/* Super Admin subtle hover actions */}
              {!readOnly && (
                <div
                  className="flex items-center gap-1 shrink-0 card-hover-actions"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    onClick={handleExportClick}
                    aria-label={`Export QR for ${displayName}`}
                    title="Export QR"
                    className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.08] transition-colors"
                  >
                    <QrCode size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={handleDeleteClick}
                    aria-label={confirmDelete ? `Confirm delete ${displayName}` : `Delete ${displayName}`}
                    title={confirmDelete ? 'Click again to delete' : 'Delete account'}
                    className={`px-1.5 py-1.5 rounded-lg text-[11px] font-medium inline-flex items-center gap-1 transition-colors ${
                      confirmDelete
                        ? 'bg-red-500 text-white'
                        : 'text-slate-400 hover:text-red-400 hover:bg-red-500/15'
                    }`}
                  >
                    <Trash2 size={14} />
                    {confirmDelete && <span>Sure?</span>}
                  </button>
                </div>
              )}
            </div>

            {/* Code Display + Copy Cue */}
            <div className="flex items-end justify-between gap-2 pt-0.5">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void handleCopy();
                }}
                aria-label={`Copy OTP code for ${displayName} ${account.name}`}
                className="text-left focus-visible:outline-2 focus-visible:outline-emerald-400 rounded-md"
              >
                <AnimatePresence mode="wait" initial={false}>
                  <motion.div
                    key={account.code}
                    initial={{ opacity: 0.3, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0.3, y: -4 }}
                    transition={{ duration: 0.18, ease: 'easeOut' }}
                    className={`font-mono text-[26px] leading-none font-bold tracking-[0.14em] tabular-nums transition-colors ${
                      copyState === 'copied'
                        ? 'text-emerald-300'
                        : isLow
                          ? 'text-amber-400'
                          : 'text-white group-hover:text-emerald-50'
                    }`}
                  >
                    {formatted}
                  </motion.div>
                </AnimatePresence>
              </button>

              {/* Copy status / timer pill */}
              <div className="shrink-0">
                <AnimatePresence mode="wait" initial={false}>
                  {copyState === 'copied' ? (
                    <motion.span
                      key="copied"
                      initial={{ opacity: 0, scale: 0.85 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.85 }}
                      transition={{ duration: 0.16 }}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 text-[11px] font-semibold"
                    >
                      <Check size={12} strokeWidth={2.8} />
                      Copied
                    </motion.span>
                  ) : copyState === 'failed' ? (
                    <motion.span
                      key="failed"
                      initial={{ opacity: 0, scale: 0.85 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.85 }}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-red-500/20 border border-red-400/40 text-red-300 text-[11px] font-semibold"
                    >
                      <AlertCircle size={12} />
                      Failed
                    </motion.span>
                  ) : (
                    <motion.span
                      key="idle"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[11px] font-mono tabular-nums transition-colors ${
                        isLow
                          ? 'bg-amber-500/12 border-amber-400/30 text-amber-300'
                          : 'bg-white/[0.03] border-white/[0.06] text-slate-400 group-hover:border-emerald-400/30 group-hover:text-emerald-300'
                      }`}
                    >
                      <Copy size={11} className="opacity-70 group-hover:opacity-100" aria-hidden="true" />
                      <span>{timeLeft}s</span>
                    </motion.span>
                  )}
                </AnimatePresence>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Razor-thin synchronized progress bar along bottom edge */}
      <div className="absolute inset-x-0 bottom-0 h-[2px] bg-white/[0.04]">
        <div
          className={`h-full transition-[width,background-color] duration-1000 ease-linear ${
            copyState === 'copied'
              ? 'bg-emerald-300'
              : isLow
                ? 'bg-amber-400'
                : 'bg-gradient-to-r from-emerald-500/80 to-cyan-400/80'
          }`}
          style={{ width: `${(remainingRatio * 100).toFixed(2)}%` }}
        />
      </div>
    </div>
  );
}

export default memo(AccountCard);
