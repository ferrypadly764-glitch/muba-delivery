import { useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  MoreVertical,
  PlusSquare,
  Share,
  Smartphone,
  X,
} from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { DEFAULT_LOGO_URL } from '../types/order';
import { isSafeImageSrc } from './MubaJekLogo';

interface PWAInstallButtonProps {
  appName?: string;
  logoUrl?: string;
  variant?: 'customer' | 'driver';
}

export function PWAInstallButton({
  appName = 'MUBA.JEK',
  logoUrl,
  variant = 'customer',
}: PWAInstallButtonProps) {
  const { canNativePrompt, isInstalled, isIOS, isInIframe, promptNativeInstall } =
    usePWAInstall();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const safeLogoUrl =
    logoUrl && isSafeImageSrc(logoUrl) ? logoUrl : DEFAULT_LOGO_URL;

  const targetInstallUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/?mode=${variant}`
      : '/';

  const handleInstallClick = async () => {
    if (canNativePrompt) {
      const result = await promptNativeInstall();
      if (result === 'accepted') return;
    }
    setCopiedLink(false);
    setIsModalOpen(true);
  };

  const handleCopyAppLink = async () => {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(targetInstallUrl);
        setCopiedLink(true);
        window.setTimeout(() => setCopiedLink(false), 2500);
      }
    } catch {
      // Ignore clipboard error
    }
  };

  if (isInstalled) {
    return (
      <div className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-teal-50 border border-teal-200 text-teal-900 text-xs font-bold">
        <CheckCircle2 className="w-4 h-4 text-teal-700 shrink-0" />
        <span>Aplikasi {appName} Sudah Terpasang di Layar Depan</span>
      </div>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={handleInstallClick}
        className="w-full sm:w-auto min-h-[54px] px-6 py-3.5 rounded-xl bg-teal-700 hover:bg-teal-800 active:scale-[0.99] text-white font-extrabold text-sm tracking-wide inline-flex items-center justify-center gap-2.5 shadow-md shadow-teal-900/15 transition-all"
      >
        <Download className="w-5 h-5 shrink-0" />
        <span>TAMBAHKAN KE LAYAR DEPAN</span>
      </button>

      {isModalOpen && (
        <div
          className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-install-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setIsModalOpen(false);
            }
          }}
        >
          <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl shadow-2xl max-h-[90vh] flex flex-col overflow-hidden border border-slate-200">
            <div className="sm:hidden w-10 h-1.5 bg-slate-300 rounded-full mx-auto mt-3 shrink-0" />

            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-11 h-11 rounded-xl border border-teal-200 bg-white overflow-hidden shrink-0 shadow-xs">
                  <img
                    src={safeLogoUrl}
                    alt={`Ikon Aplikasi ${appName}`}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover scale-[1.25]"
                  />
                </div>
                <div className="min-w-0">
                  <h2
                    id="pwa-install-modal-title"
                    className="text-base font-extrabold text-slate-900 truncate"
                  >
                    Tambahkan ke Layar Depan
                  </h2>
                  <p className="text-xs text-teal-800 font-semibold">
                    {variant === 'driver'
                      ? `${appName} Driver — Pasang Permanen di HP`
                      : `${appName} Customer — Pasang Permanen di HP`}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-slate-100 text-slate-700 hover:bg-slate-200"
                aria-label="Tutup panduan instal aplikasi"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                Pasang aplikasi <strong>{appName}</strong> langsung ke layar depan HP Android maupun iPhone agar tampil penuh seperti aplikasi asli, tanpa perlu Play Store / App Store.
              </p>

              {/* Direct actions for iframe / browser installation */}
              <div className="space-y-2">
                {isInIframe && (
                  <a
                    href={targetInstallUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-xs transition-colors"
                  >
                    <ExternalLink className="w-4 h-4 shrink-0" />
                    <span>Buka di Tab Penuh &amp; Instal Sekarang</span>
                  </a>
                )}

                <button
                  type="button"
                  onClick={handleCopyAppLink}
                  className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors"
                >
                  {copiedLink ? (
                    <>
                      <Check className="w-4 h-4 text-emerald-700" />
                      <span className="text-emerald-800">
                        Link Aplikasi Tersalin! Buka di Chrome / Safari HP
                      </span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4 text-slate-600" />
                      <span>Salin Link Aplikasi untuk Dipasang di HP</span>
                    </>
                  )}
                </button>
              </div>

              {/* iPhone / iPad Safari Guide */}
              <div
                className={`rounded-2xl p-4 border space-y-3 ${
                  isIOS
                    ? 'bg-teal-50 border-teal-400 ring-2 ring-teal-200'
                    : 'bg-slate-50 border-slate-200'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5">
                    <Smartphone className="w-4 h-4 text-teal-700 shrink-0" />
                    <span>Panduan iPhone / iPad (Safari):</span>
                  </p>
                  {isIOS && (
                    <span className="text-[10px] font-bold bg-teal-700 text-white px-2 py-0.5 rounded-md">
                      Perangkat Anda
                    </span>
                  )}
                </div>

                <ol className="space-y-2 text-xs text-slate-700">
                  <li className="flex items-start gap-2.5">
                    <span className="w-5 h-5 rounded-full bg-teal-700 text-white font-bold flex items-center justify-center shrink-0 text-[11px]">
                      1
                    </span>
                    <span className="leading-relaxed">
                      Pencet tombol{' '}
                      <strong className="inline-flex items-center gap-1 text-slate-900">
                        <Share className="w-3.5 h-3.5 text-teal-700" />
                        Share / Bagikan
                      </strong>{' '}
                      di bar bawah Safari iPhone Anda.
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <span className="w-5 h-5 rounded-full bg-teal-700 text-white font-bold flex items-center justify-center shrink-0 text-[11px]">
                      2
                    </span>
                    <span className="leading-relaxed">
                      Geser ke bawah lalu pilih{' '}
                      <strong className="inline-flex items-center gap-1 text-slate-900">
                        <PlusSquare className="w-3.5 h-3.5 text-teal-700" />
                        Add to Home Screen
                      </strong>{' '}
                      (Tambahkan ke Layar Utama), lalu tekan <strong>Tambah</strong>.
                    </span>
                  </li>
                </ol>
              </div>

              {/* Android Chrome Guide */}
              {!isIOS && (
                <div className="bg-teal-50/70 border border-teal-200 rounded-2xl p-4 space-y-2.5">
                  <p className="text-xs font-extrabold text-teal-950 flex items-center gap-1.5">
                    <Smartphone className="w-4 h-4 text-teal-700 shrink-0" />
                    <span>Panduan HP Android (Chrome):</span>
                  </p>
                  <ol className="space-y-2 text-xs text-slate-700">
                    <li className="flex items-start gap-2.5">
                      <span className="w-5 h-5 rounded-full bg-teal-700 text-white font-bold flex items-center justify-center shrink-0 text-[11px]">
                        1
                      </span>
                      <span className="leading-relaxed">
                        Ketuk ikon{' '}
                        <strong className="inline-flex items-center gap-0.5 text-slate-900">
                          <MoreVertical className="w-3.5 h-3.5 text-teal-700" />
                          titik tiga
                        </strong>{' '}
                        di pojok kanan atas Chrome.
                      </span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span className="w-5 h-5 rounded-full bg-teal-700 text-white font-bold flex items-center justify-center shrink-0 text-[11px]">
                        2
                      </span>
                      <span className="leading-relaxed">
                        Pilih <strong>Instal aplikasi</strong> atau{' '}
                        <strong>Tambahkan ke Layar utama</strong>, lalu ketuk <strong>Instal</strong>.
                      </span>
                    </li>
                  </ol>
                </div>
              )}
            </div>

            <div className="p-4 border-t border-slate-100 bg-white">
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="w-full min-h-[46px] px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-extrabold text-sm transition-colors"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
