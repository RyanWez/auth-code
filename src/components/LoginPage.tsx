import { useState } from 'react';
import { motion } from 'motion/react';
import { Shield, LogIn, Eye, EyeOff, Loader2, ShieldAlert, Pause, Play, Lock } from 'lucide-react';
import { useAuth } from '../lib/auth';
import BackgroundEngine from './backgrounds/BackgroundEngine';
import type { VaultThemeSettings } from '../lib/themeSettings';

interface LoginPageProps {
    themeSettings: VaultThemeSettings;
    bgPaused: boolean;
    onTogglePause: () => void;
}

export default function LoginPage({ themeSettings, bgPaused, onTogglePause }: LoginPageProps) {
    const { login, revocationNotice, clearRevocationNotice } = useAuth();
    const [identifier, setIdentifier] = useState('');
    const [password, setPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError(null);
        clearRevocationNotice();

        if (!identifier.trim() || !password.trim()) {
            setError('Please fill in all fields');
            return;
        }

        setLoading(true);
        const err = await login(identifier.trim(), password);
        if (err) {
            setError(err);
            setLoading(false);
        }
    };

    return (
        <div className="min-h-[100dvh] text-white flex items-center justify-center p-4 relative overflow-hidden">
            {/* Active lazy-loaded background animation */}
            <BackgroundEngine settings={themeSettings} paused={bgPaused} />

            {/* Accessible Pause/Play control for persistent background animation (WCAG 2.2.2) */}
            {themeSettings.background !== 'none' && (
                <button
                    type="button"
                    onClick={onTogglePause}
                    aria-label={bgPaused ? 'Play background animation' : 'Pause background animation'}
                    title={bgPaused ? 'Play background animation' : 'Pause background animation'}
                    className="fixed top-[max(1rem,env(safe-area-inset-top))] right-4 z-20 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#0a0f1c]/75 hover:bg-[#0f1628]/90 backdrop-blur-xl border border-white/[0.08] text-xs text-slate-300 hover:text-white transition-colors"
                >
                    {bgPaused ? <Play size={12} /> : <Pause size={12} />}
                    <span>{bgPaused ? 'Play' : 'Pause'}</span>
                </button>
            )}

            <motion.div
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
                className="relative z-10 w-full max-w-[400px]"
            >
                {/* Logo & Branding */}
                <div className="text-center mb-7">
                    <div className="w-15 h-15 bg-gradient-to-br from-emerald-500/20 to-cyan-500/10 border border-emerald-400/30 rounded-2xl flex items-center justify-center mx-auto mb-4 shadow-xl shadow-emerald-950/40 backdrop-blur-xl">
                        <Shield size={30} className="text-emerald-400" />
                    </div>
                    <h1 className="text-2xl font-bold text-white tracking-tight">Auth Vault</h1>
                    <p className="text-sm text-slate-400 mt-1">Server-Encrypted 2FA Workspace</p>
                </div>

                {/* Instant Revocation Banner (Kick / Disable / Ban via SSE) */}
                {revocationNotice && revocationNotice.message !== error && (
                    <div
                        className={`mb-4 flex items-start gap-2.5 rounded-xl px-4 py-3 border text-sm backdrop-blur-xl animate-fade-in ${
                            revocationNotice.reason === 'banned' || revocationNotice.reason === 'deleted'
                                ? 'bg-red-950/60 border-red-500/35 text-red-200'
                                : 'bg-amber-950/60 border-amber-500/35 text-amber-200'
                        }`}
                    >
                        <ShieldAlert size={18} className="shrink-0 mt-0.5" />
                        <p className="leading-snug">{revocationNotice.message}</p>
                    </div>
                )}

                {/* Glassmorphic Login Card */}
                <div className="bg-[#0a0f1c]/80 border border-white/[0.09] rounded-2xl shadow-2xl shadow-black/60 backdrop-blur-2xl overflow-hidden">
                    {/* Header */}
                    <div className="px-6 py-5 border-b border-white/[0.06]">
                        <h2 className="text-base font-semibold text-white flex items-center gap-2">
                            <LogIn size={18} className="text-emerald-400" />
                            Sign in to your vault
                        </h2>
                        <p className="text-xs text-slate-400 mt-1">Enter your authorized credentials to continue</p>
                    </div>

                    {/* Form */}
                    <form onSubmit={handleSubmit} className="p-6 space-y-4">
                        <div>
                            <label htmlFor="login-email" className="text-xs font-medium text-slate-300 mb-1.5 block">
                                Email
                            </label>
                            <input
                                id="login-email"
                                type="email"
                                value={identifier}
                                onChange={e => { setIdentifier(e.target.value); setError(null); }}
                                placeholder="name@example.com"
                                className="w-full bg-black/40 border border-white/[0.1] rounded-xl px-4 py-3 text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/35 focus:border-emerald-400/60 transition-all"
                                autoComplete="email"
                                autoFocus
                            />
                        </div>

                        <div>
                            <label htmlFor="login-password" className="text-xs font-medium text-slate-300 mb-1.5 block">
                                Password
                            </label>
                            <div className="relative">
                                <input
                                    id="login-password"
                                    type={showPassword ? 'text' : 'password'}
                                    value={password}
                                    onChange={e => { setPassword(e.target.value); setError(null); }}
                                    placeholder="Enter password"
                                    className="w-full bg-black/40 border border-white/[0.1] rounded-xl px-4 py-3 pr-11 text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/35 focus:border-emerald-400/60 transition-all"
                                    autoComplete="current-password"
                                />
                                <button
                                    type="button"
                                    onClick={() => setShowPassword(!showPassword)}
                                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                                    className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-white transition-colors"
                                >
                                    {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                                </button>
                            </div>
                        </div>

                        {/* Error */}
                        {error && (
                            <div className="bg-red-500/12 border border-red-500/25 rounded-xl px-4 py-2.5 animate-fade-in">
                                <p className="text-sm text-red-300">{error}</p>
                            </div>
                        )}

                        {/* Submit */}
                        <button
                            type="submit"
                            disabled={loading}
                            className="w-full py-3 bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 disabled:opacity-50 disabled:cursor-not-allowed text-slate-950 text-sm font-semibold rounded-xl shadow-lg shadow-emerald-950/40 transition-all flex items-center justify-center gap-2"
                        >
                            {loading ? (
                                <>
                                    <Loader2 size={17} className="animate-spin" />
                                    Signing in...
                                </>
                            ) : (
                                <>
                                    <LogIn size={17} />
                                    Sign In
                                </>
                            )}
                        </button>
                    </form>
                </div>

                {/* Footer */}
                <p className="flex items-center justify-center gap-1.5 text-center text-xs text-slate-500 mt-6">
                    <Lock size={11} className="text-emerald-400/70" />
                    <span>Protected by Supabase Auth &amp; Server-Side AES-256-GCM</span>
                </p>
            </motion.div>
        </div>
    );
}
