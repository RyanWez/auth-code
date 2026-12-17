import { lazy, Suspense, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  INTENSITY_OPACITY,
  type VaultThemeSettings,
} from '../../lib/themeSettings';

// Lazy-load ONLY the currently active official OriginKit WebGL component
const OriginKitFrondBurst = lazy(() => import('../originkit/ui/frond-burst'));
const OriginKitCursorRingField = lazy(() => import('../originkit/ui/cursor-ring-field'));
const OriginKitSnowfall = lazy(() => import('../originkit/ui/snowfall'));

const CURSOR_RING_COLORS = ['#00FFDA', '#FFF500', '#000000', '#9C2626'];
const CURSOR_RING_CONFIG = {
  radius: 12,
  width: 9,
  push: 50,
  turbulence: 100,
};
const CURSOR_RING_STYLE = {
  width: '100%',
  height: '100%',
} as const;

const FROND_ADVANCED = {
  sourceY: 50,
} as const;
const FROND_STYLE = {
  width: '100%',
  height: '100%',
  aspectRatio: 'auto',
} as const;

interface BackgroundEngineProps {
  settings: VaultThemeSettings;
  paused: boolean;
}

export default function BackgroundEngine({ settings, paused }: BackgroundEngineProps) {
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  const [isMobile, setIsMobile] = useState(() => {
    if (typeof window === 'undefined') return false;
    return window.innerWidth < 768;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onMotionChange = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    mq.addEventListener('change', onMotionChange);

    const onResize = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener('resize', onResize, { passive: true });

    return () => {
      mq.removeEventListener('change', onMotionChange);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  const effectivePaused = paused || prefersReducedMotion;
  const opacity = INTENSITY_OPACITY[settings.intensity] ?? INTENSITY_OPACITY.balanced;

  const renderActiveCanvas = () => {
    switch (settings.background) {
      case 'frond-burst':
        return (
          <OriginKitFrondBurst
            background="#02080A"
            direction="toTop"
            density={isMobile ? 450 : 800}
            speed={effectivePaused ? 0 : 50}
            advanced={FROND_ADVANCED}
            style={FROND_STYLE}
          />
        );
      case 'cursor-ring-field':
        return (
          <OriginKitCursorRingField
            background="#04050A"
            colors={CURSOR_RING_COLORS}
            density={isMobile ? 160 : 300}
            dotSize={120}
            speed={effectivePaused ? 0 : 6}
            cameraDistance={160}
            ring={CURSOR_RING_CONFIG}
            style={CURSOR_RING_STYLE}
          />
        );
      case 'snowfall':
        return (
          <OriginKitSnowfall
            count={isMobile ? 260 : 520}
            speedMin={effectivePaused ? 0 : 0.5}
            speedMax={effectivePaused ? 0 : 1.8}
            wind={effectivePaused ? 0 : -0.25}
            windVariation={0.7}
            sizeMin={0.6}
            sizeMax={2.6}
            opacityMin={25}
            opacityMax={85}
            color="#eaf4ff"
            style={{ width: '100%', height: '100%' }}
          />
        );
      case 'none':
      default:
        return null;
    }
  };

  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 z-0 pointer-events-none overflow-hidden bg-[#04050a]"
    >
      {/* Subtle static ambient mesh — always present, zero GPU cost */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 80% 50% at 50% -15%, rgba(16, 185, 129, 0.11), transparent 65%), radial-gradient(ellipse 60% 45% at 85% 110%, rgba(6, 182, 212, 0.08), transparent 60%)',
        }}
      />

      {/* Lazy-loaded official OriginKit WebGL component with smooth cross-fade */}
      <AnimatePresence mode="wait">
        {settings.background !== 'none' && (
          <motion.div
            key={settings.background}
            initial={{ opacity: 0 }}
            animate={{ opacity }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.45, ease: 'easeOut' }}
            className="absolute inset-0 w-full h-full"
          >
            <Suspense fallback={null}>{renderActiveCanvas()}</Suspense>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Soft edge vignette to preserve OTP code legibility */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 100% 100% at 50% 45%, rgba(4, 5, 10, 0.08) 0%, rgba(4, 5, 10, 0.52) 100%)',
        }}
      />
    </div>
  );
}
