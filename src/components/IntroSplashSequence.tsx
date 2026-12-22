import { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { DEFAULT_LOGO_URL } from '../types/order';
import { isSafeImageSrc } from './MubaJekLogo';

interface IntroSplashSequenceProps {
  appName: string;
  logoUrl: string;
  onComplete: () => void;
}

export function IntroSplashSequence({
  appName,
  logoUrl,
  onComplete,
}: IntroSplashSequenceProps) {
  const [stage, setStage] = useState<'logo' | 'welcome' | 'exiting'>('logo');
  const [imgFailed, setImgFailed] = useState(false);

  const safeLogoSrc = isSafeImageSrc(logoUrl) ? logoUrl : DEFAULT_LOGO_URL;
  const dotIndex = appName.indexOf('.');
  const brandPrefix = dotIndex > 0 ? appName.slice(0, dotIndex) : appName;
  const brandSuffix = dotIndex > 0 ? appName.slice(dotIndex) : '';

  useEffect(() => {
    if (stage === 'logo') {
      const t = window.setTimeout(() => {
        setStage('welcome');
      }, 2350);
      return () => window.clearTimeout(t);
    }

    if (stage === 'welcome') {
      const t = window.setTimeout(() => {
        setStage('exiting');
      }, 3450);
      return () => window.clearTimeout(t);
    }

    if (stage === 'exiting') {
      const t = window.setTimeout(() => {
        onComplete();
      }, 280);
      return () => window.clearTimeout(t);
    }
  }, [stage, onComplete]);

  return (
    <div
      className={`fixed inset-0 z-50 min-h-screen w-full overflow-y-auto transition-opacity duration-300 ${
        stage === 'exiting' ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      {stage === 'logo' ? (
        /* Layar HP 1: Putih Bersih + Hijau Tosca + Logo MUBA.JEK Sangat Jelas */
        <section
          aria-label="Layar Pembuka MUBA.JEK"
          className="relative min-h-screen w-full bg-white flex flex-col items-center justify-between px-6 py-8 sm:py-12 overflow-hidden"
        >
          {/* Top Tosca Accent Strip */}
          <div className="w-full max-w-md flex items-center justify-between text-xs font-semibold text-teal-800">
            <span>Sekayu · Musi Banyuasin</span>
            <span className="font-mono tabular-nums text-teal-700">01 / 02</span>
          </div>

          {/* Centerpiece: Clear Large Logo + Brand Wordmark */}
          <div className="animate-splash-logo flex flex-col items-center text-center space-y-6 my-auto py-6">
            <div className="relative p-2.5 rounded-full bg-gradient-to-br from-teal-500 via-teal-600 to-teal-700 shadow-xl shadow-teal-900/15">
              <div className="w-44 h-44 sm:w-52 sm:h-52 rounded-full bg-white p-1.5 flex items-center justify-center overflow-hidden">
                {!imgFailed ? (
                  <img
                    src={safeLogoSrc}
                    alt={`Logo Resmi ${appName}`}
                    referrerPolicy="no-referrer"
                    onError={() => setImgFailed(true)}
                    className="w-full h-full object-cover rounded-full scale-[1.22]"
                  />
                ) : (
                  <span className="text-2xl font-extrabold text-teal-700 tracking-tight">
                    {appName}
                  </span>
                )}
              </div>
            </div>

            <div className="space-y-2">
              <h1 className="text-4xl sm:text-5xl font-extrabold tracking-tight text-slate-900">
                {brandPrefix}
                {brandSuffix && (
                  <span className="text-teal-600">{brandSuffix}</span>
                )}
              </h1>
              <div className="mx-auto w-20 h-1 rounded-full bg-teal-600" />
              <p className="text-sm sm:text-base font-semibold text-teal-800 tracking-wide">
                Ojek Online · DELIVERY
              </p>
            </div>
          </div>

          {/* Bottom Tosca Progress Bar & Thumb Action */}
          <div className="w-full max-w-xs flex flex-col items-center gap-4">
            <div className="w-full h-1.5 rounded-full bg-teal-100 overflow-hidden">
              <div className="h-full w-full bg-teal-600 rounded-full animate-splash-progress-1" />
            </div>
            <button
              type="button"
              onClick={() => setStage('welcome')}
              className="min-h-[44px] px-6 py-2 rounded-xl text-xs font-bold text-teal-800 hover:bg-teal-50 transition-colors inline-flex items-center gap-1.5"
            >
              <span>Lanjut</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </section>
      ) : (
        /* Layar HP 2: Layar Sambutan Bergaya Keren + Motto MUBA + Admin Ferry Padli */
        <section
          aria-label="Sambutan Resmi MUBA.JEK"
          className="relative min-h-screen w-full bg-gradient-to-b from-white via-teal-50/45 to-teal-700 flex flex-col items-center justify-between px-5 sm:px-8 py-8 sm:py-12"
        >
          {/* Top Bar */}
          <div className="w-full max-w-xl flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-full bg-white border border-teal-200 overflow-hidden flex items-center justify-center shadow-xs shrink-0">
                {!imgFailed ? (
                  <img
                    src={safeLogoSrc}
                    alt={`Logo ${appName}`}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover scale-[1.25]"
                  />
                ) : (
                  <span className="text-[10px] font-extrabold text-teal-700">
                    MJ
                  </span>
                )}
              </div>
              <span className="text-sm font-extrabold tracking-tight text-slate-900">
                {brandPrefix}
                {brandSuffix && (
                  <span className="text-teal-700">{brandSuffix}</span>
                )}
              </span>
            </div>
            <span className="text-xs font-mono font-bold text-teal-800 tabular-nums">
              02 / 02
            </span>
          </div>

          {/* Editorial Welcome Card */}
          <div className="animate-splash-enter w-full max-w-xl my-auto py-6">
            <div className="bg-white/95 backdrop-blur-md border border-teal-200/80 rounded-3xl p-7 sm:p-10 shadow-xl shadow-teal-950/15 text-center space-y-6">
              <div className="space-y-3">
                <h1
                  style={{ fontFamily: 'var(--font-display)' }}
                  className="text-2xl sm:text-4xl font-bold text-slate-900 leading-tight text-balance"
                >
                  Selamat Datang di{' '}
                  <span className="text-teal-700">{appName}.</span>
                </h1>
                <p className="text-sm sm:text-base font-medium text-slate-700 leading-relaxed max-w-md mx-auto text-balance">
                  Aplikasi ojek online pusat Sekayu, Musi Banyuasin, Sumatera Selatan.
                </p>
              </div>

              <div className="py-5 border-y border-teal-100 space-y-2">
                <p className="text-base sm:text-xl font-extrabold tracking-tight text-teal-800 leading-snug text-balance">
                  &ldquo;MUBA BERKREASI, INOVASI UNTUK MASA DEPAN.&rdquo;
                </p>
              </div>

              <div className="space-y-1">
                <p className="text-xs font-medium text-slate-500">
                  Selaku Admin {appName}
                </p>
                <p
                  style={{ fontFamily: 'var(--font-display)' }}
                  className="text-xl sm:text-2xl font-bold italic text-slate-900 tracking-wide"
                >
                  &ldquo;FERRY PADLI&rdquo;
                </p>
              </div>
            </div>
          </div>

          {/* Bottom Progress Bar & Enter CTA */}
          <div className="w-full max-w-sm flex flex-col items-center gap-3.5">
            <div className="w-full h-1.5 rounded-full bg-white/30 overflow-hidden">
              <div className="h-full w-full bg-white rounded-full animate-splash-progress-2" />
            </div>
            <button
              type="button"
              onClick={() => setStage('exiting')}
              className="min-h-[46px] px-7 py-2.5 rounded-xl bg-white hover:bg-teal-50 text-teal-900 text-xs sm:text-sm font-extrabold shadow-md transition-colors inline-flex items-center gap-2"
            >
              <span>Masuk Aplikasi</span>
              <ArrowRight className="w-4 h-4 text-teal-700" />
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
