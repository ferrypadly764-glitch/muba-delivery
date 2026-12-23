import { ChangeEvent, useState } from 'react';
import {
  AlertCircle,
  Bike,
  Camera,
  ChevronDown,
  ChevronUp,
  Cloud,
  Loader2,
  LogIn,
  LogOut,
  ShieldCheck,
  User,
  UserPlus,
} from 'lucide-react';
import { FirebaseUserRole, useFirebase } from '../contexts/FirebaseContext';
import { saveUserProfilePhotoInFirestore } from '../services/firestoreSync';
import { uploadToCloudinary } from '../utils/cloudinary';
import { AuthModal } from './AuthModal';
import { isSafeImageSrc } from './MubaJekLogo';

interface FirebaseAccountBannerProps {
  activeRoleHint: 'customer' | 'driver' | 'admin';
  onRoleRedirect?: (role: FirebaseUserRole) => void;
}

function formatJoinedDate(iso?: string): string {
  if (!iso) return '-';
  try {
    return new Date(iso).toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function FirebaseAccountBanner({
  activeRoleHint,
  onRoleRedirect,
}: FirebaseAccountBannerProps) {
  const {
    user,
    emailVerified,
    authReady,
    userRole,
    userProfile,
    isCloudAdmin,
    isBlockedDriverAccount,
    authBusy,
    authError,
    signInWithGoogle,
    signOutGoogle,
    resendVerificationEmail,
    refreshVerificationStatus,
  } = useFirebase();

  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalTab, setAuthModalTab] = useState<'login' | 'register'>(
    'login'
  );
  const [profileExpanded, setProfileExpanded] = useState(false);
  const [photoUploading, setPhotoUploading] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verifyMsg, setVerifyMsg] = useState('');

  if (!authReady) return null;

  const displayName =
    userProfile?.fullName ||
    user?.displayName ||
    user?.email?.split('@')[0] ||
    'Pengguna MUBA.JEK';

  const profilePhotoRaw =
    userProfile?.photoUrl || userProfile?.selfiePhotoUrl || '';
  const selfieSafe =
    profilePhotoRaw && isSafeImageSrc(profilePhotoRaw) ? profilePhotoRaw : '';

  const handleProfilePhotoChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !user) return;
    if (!file.type.startsWith('image/')) {
      setPhotoError('Pilih file foto gambar (JPG, PNG, atau WebP).');
      return;
    }

    setPhotoError('');
    setPhotoUploading(true);
    try {
      const secureUrl = await uploadToCloudinary(file);
      await saveUserProfilePhotoInFirestore(user, secureUrl);
    } catch (err) {
      setPhotoError(
        err instanceof Error
          ? err.message
          : 'Gagal mengupload foto profil ke Cloudinary.'
      );
    } finally {
      setPhotoUploading(false);
    }
  };

  return (
    <>
      <div
        className={`mb-5 bg-white rounded-2xl px-4 py-3 shadow-xs space-y-3 ${
          isBlockedDriverAccount
            ? 'border-2 border-rose-500 bg-rose-50/70'
            : 'border border-slate-200'
        }`}
      >
        {user ? (
          <>
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                {selfieSafe ? (
                  <img
                    src={selfieSafe}
                    alt={displayName}
                    className="w-11 h-11 rounded-xl object-cover border border-teal-200 shrink-0"
                  />
                ) : (
                  <div className="w-10 h-10 rounded-xl bg-teal-50 text-teal-800 border border-teal-200 flex items-center justify-center shrink-0">
                    {isCloudAdmin ? (
                      <ShieldCheck className="w-4 h-4 text-teal-700" />
                    ) : userRole === 'driver' ? (
                      <Bike className="w-4 h-4 text-teal-700" />
                    ) : (
                      <Cloud className="w-4 h-4 text-teal-700" />
                    )}
                  </div>
                )}

                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <p className="text-xs sm:text-sm font-extrabold text-slate-900 truncate">
                      {displayName}
                    </p>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase ${
                        userRole === 'driver'
                          ? 'bg-emerald-600 text-white'
                          : 'bg-teal-100 text-teal-900'
                      }`}
                    >
                      {userRole === 'driver' ? 'DRIVER' : 'CUSTOMER'}
                    </span>
                    {isCloudAdmin && (
                      <span className="px-2 py-0.5 rounded-md bg-slate-900 text-white text-[10px] font-extrabold">
                        ADMIN UTAMA
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500 truncate">
                    {userProfile?.email || user.email}
                    {userProfile?.phone ? ` · ${userProfile.phone}` : ''}
                    {userProfile?.plateNumber
                      ? ` · ${userProfile.plateNumber}`
                      : ''}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setProfileExpanded((v) => !v)}
                  className="min-h-[40px] px-3 py-2 rounded-xl bg-teal-50 hover:bg-teal-100 text-teal-900 border border-teal-200 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <User className="w-3.5 h-3.5" />
                  <span>Profil</span>
                  {profileExpanded ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>

                <button
                  type="button"
                  disabled={authBusy}
                  onClick={signOutGoogle}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Keluar</span>
                </button>
              </div>
            </div>

            {!emailVerified && (
              <div className="bg-amber-50 border border-amber-300 rounded-xl px-3 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <p className="font-bold text-amber-950">
                  Cek email untuk verifikasi, setelah verifikasi baru bisa Simpan.
                  {verifyMsg ? ` (${verifyMsg})` : ''}
                </p>
                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={verifyBusy}
                    onClick={async () => {
                      setVerifyBusy(true);
                      setVerifyMsg('');
                      try {
                        const res = await resendVerificationEmail();
                        setVerifyMsg(res.message);
                      } finally {
                        setVerifyBusy(false);
                      }
                    }}
                    className="min-h-[34px] px-2.5 py-1 rounded-lg bg-amber-200 hover:bg-amber-300 text-amber-950 font-extrabold text-[11px]"
                  >
                    Kirim Ulang Verifikasi
                  </button>
                  <button
                    type="button"
                    disabled={verifyBusy}
                    onClick={async () => {
                      setVerifyBusy(true);
                      setVerifyMsg('');
                      try {
                        const status = await refreshVerificationStatus();
                        setVerifyMsg(
                          status.emailVerified
                            ? 'Email sudah terverifikasi!'
                            : 'Email masih belum terverifikasi.'
                        );
                      } finally {
                        setVerifyBusy(false);
                      }
                    }}
                    className="min-h-[34px] px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 text-slate-800 border border-amber-300 font-extrabold text-[11px]"
                  >
                    Cek Status Verifikasi
                  </button>
                </div>
              </div>
            )}

            {profileExpanded && (
              <div className="pt-3 border-t border-slate-100 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50 rounded-xl p-3 border border-slate-200">
                  <div className="flex items-center gap-3 min-w-0">
                    {selfieSafe ? (
                      <img
                        src={selfieSafe}
                        alt={`Foto Profil ${displayName}`}
                        className="w-12 h-12 rounded-xl object-cover border border-teal-300 shrink-0"
                      />
                    ) : (
                      <div className="w-12 h-12 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-slate-400 shrink-0">
                        <User className="w-5 h-5" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold text-slate-900">
                        Foto Profil Akun
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {photoUploading
                          ? 'Mengupload foto...'
                          : selfieSafe
                            ? 'Foto profil tersimpan di Firebase.'
                            : 'Belum ada foto profil. Upload foto profil Anda.'}
                      </p>
                    </div>
                  </div>
                  <label className="min-h-[38px] px-3.5 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0 transition-colors">
                    {photoUploading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Camera className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {photoUploading
                        ? 'Mengupload foto...'
                        : selfieSafe
                          ? 'Ganti Foto Profil'
                          : 'Upload Foto Profil'}
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      disabled={photoUploading}
                      onChange={handleProfilePhotoChange}
                      className="sr-only"
                    />
                  </label>
                </div>

                {photoError && (
                  <p
                    role="alert"
                    className="text-xs font-extrabold text-rose-800 bg-rose-50 border border-rose-300 rounded-xl px-3 py-2 flex items-center gap-2"
                  >
                    <AlertCircle className="w-4 h-4 text-rose-700 shrink-0" />
                    <span>{photoError}</span>
                  </p>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                  <div className="bg-slate-50 rounded-xl p-2.5 border border-slate-200">
                    <p className="text-[10px] font-bold text-slate-500">
                      NAMA LENGKAP (KTP)
                    </p>
                    <p className="font-extrabold text-slate-900 mt-0.5">
                      {userProfile?.fullName || displayName}
                    </p>
                  </div>
                  <div className="bg-slate-50 rounded-xl p-2.5 border border-slate-200">
                    <p className="text-[10px] font-bold text-slate-500">
                      TEMPAT / TANGGAL LAHIR
                    </p>
                    <p className="font-bold text-slate-900 mt-0.5">
                      {userProfile?.birthPlaceDate || '-'}
                    </p>
                  </div>
                  <div className="bg-slate-50 rounded-xl p-2.5 border border-slate-200">
                    <p className="text-[10px] font-bold text-slate-500">
                      NO. HP AKTIF
                    </p>
                    <p className="font-bold text-slate-900 mt-0.5 font-mono">
                      {userProfile?.phone || '-'}
                    </p>
                  </div>
                  <div className="bg-slate-50 rounded-xl p-2.5 border border-slate-200">
                    <p className="text-[10px] font-bold text-slate-500">
                      EMAIL AKTIF
                    </p>
                    <p className="font-bold text-slate-900 mt-0.5 truncate">
                      {userProfile?.email || user.email || '-'}
                    </p>
                  </div>
                  <div className="bg-slate-50 rounded-xl p-2.5 border border-slate-200">
                    <p className="text-[10px] font-bold text-slate-500">
                      NOMOR PLAT MOTOR
                    </p>
                    <p className="font-extrabold text-slate-900 mt-0.5 font-mono">
                      {userProfile?.plateNumber || '-'}
                    </p>
                  </div>
                  <div className="bg-slate-50 rounded-xl p-2.5 border border-slate-200">
                    <p className="text-[10px] font-bold text-slate-500">
                      NAMA &amp; WARNA MOTOR
                    </p>
                    <p className="font-bold text-slate-900 mt-0.5">
                      {[userProfile?.motorName, userProfile?.motorColor]
                        .filter(Boolean)
                        .join(' · ') || '-'}
                    </p>
                  </div>
                  <div className="bg-slate-50 rounded-xl p-2.5 border border-slate-200">
                    <p className="text-[10px] font-bold text-slate-500">
                      STATUS USER / ROLE
                    </p>
                    <p className="font-extrabold text-teal-800 mt-0.5 uppercase">
                      {userRole}
                    </p>
                  </div>
                  <div className="bg-slate-50 rounded-xl p-2.5 border border-slate-200">
                    <p className="text-[10px] font-bold text-slate-500">
                      TANGGAL DAFTAR
                    </p>
                    <p className="font-bold text-slate-900 mt-0.5">
                      {formatJoinedDate(userProfile?.registeredAt)}
                    </p>
                  </div>
                </div>
              </div>
            )}
          </>
        ) : (
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div
                className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                  isBlockedDriverAccount
                    ? 'bg-rose-100 text-rose-700 border-rose-300'
                    : 'bg-teal-50 text-teal-700 border-teal-100'
                }`}
              >
                <Cloud className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p
                  className={`text-xs font-bold ${
                    isBlockedDriverAccount ? 'text-rose-900' : 'text-slate-900'
                  }`}
                >
                  {isBlockedDriverAccount
                    ? 'Akses Akun Driver Diblokir Permanen oleh Admin'
                    : 'Masuk atau Daftar Akun MUBA.JEK (Terhubung ke Firebase)'}
                </p>
                {!isBlockedDriverAccount && (
                  <p className="text-[11px] text-slate-500">
                    Daftar cepat tanpa OTP atau login pakai Email &amp; Password / Google untuk order &amp; mode driver.
                  </p>
                )}
                {authError && (
                  <p
                    role="alert"
                    className="text-xs text-rose-700 font-extrabold mt-0.5 leading-relaxed"
                  >
                    {authError}
                  </p>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={authBusy}
                onClick={() => {
                  setAuthModalTab('login');
                  setAuthModalOpen(true);
                }}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shadow-xs"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>Login</span>
              </button>

              <button
                type="button"
                disabled={authBusy}
                onClick={() => {
                  setAuthModalTab('register');
                  setAuthModalOpen(true);
                }}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shadow-xs"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>Daftar</span>
              </button>

              <button
                type="button"
                disabled={authBusy}
                onClick={() =>
                  signInWithGoogle(
                    activeRoleHint === 'driver' ? 'driver' : 'customer'
                  )
                }
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <span>{authBusy ? 'Menghubungkan...' : 'Google'}</span>
              </button>
            </div>
          </div>
        )}
      </div>

      <AuthModal
        open={authModalOpen}
        initialTab={authModalTab}
        preferredGoogleRole={
          activeRoleHint === 'driver' ? 'driver' : 'customer'
        }
        onClose={() => setAuthModalOpen(false)}
        onAuthSuccess={(role) => onRoleRedirect?.(role)}
      />
    </>
  );
}
