import { useState } from 'react';
import { AlertCircle, Loader2, LogIn, UserPlus } from 'lucide-react';
import { useFirebase } from '../contexts/FirebaseContext';
import { AppConfig } from '../types/order';
import { AuthModal } from './AuthModal';
import { MubaJekLogo } from './MubaJekLogo';

interface DriverGatePageProps {
  config: AppConfig;
  onAuthSuccess?: () => void;
}

export function DriverGatePage({ config, onAuthSuccess }: DriverGatePageProps) {
  const { authReady, authError, isBlockedDriverAccount } = useFirebase();
  const [modalOpen, setModalOpen] = useState(false);
  const [modalTab, setModalTab] = useState<'login' | 'register'>('login');

  if (!authReady) {
    return (
      <section
        aria-label="Menghubungkan Firebase Driver"
        className="rounded-3xl bg-gradient-to-br from-teal-600 via-teal-500 to-emerald-500 p-6 sm:p-10 shadow-lg"
      >
        <div className="bg-white rounded-3xl p-8 sm:p-10 max-w-md mx-auto text-center space-y-4 shadow-sm">
          <Loader2 className="w-8 h-8 text-teal-600 animate-spin mx-auto" />
          <p className="text-sm font-extrabold text-slate-900">
            Menghubungkan Akun Driver ke Firebase...
          </p>
        </div>
      </section>
    );
  }

  return (
    <>
      <section
        aria-label="Gerbang Masuk Halaman Driver"
        className="rounded-3xl bg-gradient-to-br from-teal-700 via-teal-600 to-teal-500 p-5 sm:p-10 shadow-xl"
      >
        <div className="bg-white rounded-3xl p-6 sm:p-10 max-w-lg mx-auto shadow-md border border-teal-100 text-center space-y-7">
          <div className="flex flex-col items-center space-y-3">
            <MubaJekLogo
              size="lg"
              showWordmark={false}
              logoUrl={config.logoUrl}
              appName={config.appName}
            />
            <div className="space-y-1.5">
              <h1 className="text-xl sm:text-2xl font-extrabold text-teal-950 tracking-tight">
                Gerbang Mitra Driver {config.appName}
              </h1>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed max-w-sm mx-auto">
                Silakan Daftar atau Login terlebih dahulu untuk masuk ke halaman Driver dan terhubung ke sistem Firebase.
              </p>
            </div>
          </div>

          {/* 2 Tombol Besar Saja: DAFTAR & LOGIN */}
          <div className="grid grid-cols-1 gap-3.5">
            <button
              type="button"
              onClick={() => {
                setModalTab('register');
                setModalOpen(true);
              }}
              className="w-full min-h-[64px] px-6 py-4 rounded-2xl bg-teal-600 hover:bg-teal-700 active:scale-[0.99] text-white text-base sm:text-lg font-extrabold tracking-wide inline-flex items-center justify-center gap-3 shadow-md shadow-teal-900/15 transition-all cursor-pointer"
            >
              <UserPlus className="w-6 h-6 shrink-0" />
              <span>DAFTAR</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setModalTab('login');
                setModalOpen(true);
              }}
              className="w-full min-h-[64px] px-6 py-4 rounded-2xl bg-white hover:bg-teal-50 active:scale-[0.99] text-teal-800 border-2 border-teal-600 text-base sm:text-lg font-extrabold tracking-wide inline-flex items-center justify-center gap-3 shadow-xs transition-all cursor-pointer"
            >
              <LogIn className="w-6 h-6 shrink-0" />
              <span>LOGIN</span>
            </button>
          </div>

          {(isBlockedDriverAccount || authError) && (
            <div
              role="alert"
              className="bg-rose-50 border-2 border-rose-300 text-rose-900 rounded-2xl p-3.5 text-xs font-extrabold flex items-start gap-2 text-left"
            >
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>
                {authError ||
                  'Akses akun driver diblokir permanen oleh Admin.'}
              </span>
            </div>
          )}
        </div>
      </section>

      <AuthModal
        open={modalOpen}
        initialTab={modalTab}
        preferredGoogleRole="driver"
        onClose={() => setModalOpen(false)}
        onAuthSuccess={() => onAuthSuccess?.()}
      />
    </>
  );
}
