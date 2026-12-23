import { ChangeEvent, FormEvent, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  LogIn,
  Mail,
  UserPlus,
  X,
} from 'lucide-react';
import { FirebaseUserRole, useFirebase } from '../contexts/FirebaseContext';
import { uploadToCloudinary } from '../utils/cloudinary';

interface AuthModalProps {
  open: boolean;
  initialTab: 'login' | 'register';
  preferredGoogleRole?: FirebaseUserRole;
  onClose: () => void;
  onAuthSuccess?: (role: FirebaseUserRole) => void;
}

export function AuthModal({
  open,
  initialTab,
  preferredGoogleRole = 'customer',
  onClose,
  onAuthSuccess,
}: AuthModalProps) {
  const {
    authError,
    clearAuthError,
    loginWithEmailAndPassword,
    registerWithEmailAndPassword,
    resendVerificationEmail,
    refreshVerificationStatus,
    signInWithGoogle,
  } = useFirebase();

  const [tab, setTab] = useState<'login' | 'register'>(initialTab);
  const [loginMethod, setLoginMethod] = useState<'email' | 'google'>('email');
  const [localError, setLocalError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [verificationNotice, setVerificationNotice] = useState('');
  const [verificationFeedback, setVerificationFeedback] = useState('');
  const [verificationBusy, setVerificationBusy] = useState(false);
  const [pendingRoleAfterVerify, setPendingRoleAfterVerify] =
    useState<FirebaseUserRole>('driver');

  // Login form state
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPwd, setShowLoginPwd] = useState(false);

  // Register form state (strictly the 10 requested fields, NO OTP)
  const [fullName, setFullName] = useState('');
  const [birthPlaceDate, setBirthPlaceDate] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [plateNumber, setPlateNumber] = useState('');
  const [motorName, setMotorName] = useState('');
  const [selfiePhotoUrl, setSelfiePhotoUrl] = useState('');
  const [selfieProcessing, setSelfieProcessing] = useState(false);
  const [vehiclePhotoUrl, setVehiclePhotoUrl] = useState('');
  const [vehicleProcessing, setVehicleProcessing] = useState(false);
  const [motorColor, setMotorColor] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showRegPwd, setShowRegPwd] = useState(false);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setTab(initialTab);
      setLoginMethod('email');
      setLocalError('');
      setIsSubmitting(false);
      setVerificationNotice('');
      setVerificationFeedback('');
      setVerificationBusy(false);
      clearAuthError();
    }
    wasOpenRef.current = open;
  }, [open, initialTab, clearAuthError]);

  if (!open) return null;

  const displayedError = localError || authError;
  const isBusy = isSubmitting;
  const isAlreadyRegisteredError = displayedError
    .toLowerCase()
    .includes('sudah terdaftar');
  const passwordMismatch =
    confirmPassword.length > 0 && password !== confirmPassword;

  const missingFields: string[] = [];
  if (!fullName.trim()) missingFields.push('Nama lengkap');
  if (!birthPlaceDate.trim()) missingFields.push('Tempat/tanggal lahir');
  if (!phone.trim()) missingFields.push('No. HP AKTIF');
  if (!email.trim()) missingFields.push('Email aktif');
  if (!plateNumber.trim()) missingFields.push('Nomor plat motor');
  if (!motorName.trim()) missingFields.push('Nama motor');
  if (!motorColor.trim()) missingFields.push('Warna motor');
  if (!selfiePhotoUrl) missingFields.push('Foto selfie wajah');
  if (password.length < 6) missingFields.push('Password (min. 6 karakter)');
  if (!confirmPassword || password !== confirmPassword) {
    missingFields.push('Ulangi password (harus sama)');
  }

  const handleSelfieChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setLocalError('Pilih file gambar foto selfie wajah (JPG/PNG).');
      return;
    }

    setLocalError('');
    setSelfieProcessing(true);
    try {
      const secureUrl = await uploadToCloudinary(file);
      setSelfiePhotoUrl(secureUrl);
    } catch (err) {
      setLocalError(
        err instanceof Error
          ? err.message
          : 'Gagal mengupload foto selfie wajah ke Cloudinary.'
      );
    } finally {
      setSelfieProcessing(false);
    }
  };

  const handleVehiclePhotoChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setLocalError('Pilih file gambar foto kendaraan driver (JPG/PNG).');
      return;
    }

    setLocalError('');
    setVehicleProcessing(true);
    try {
      const secureUrl = await uploadToCloudinary(file);
      setVehiclePhotoUrl(secureUrl);
    } catch (err) {
      setLocalError(
        err instanceof Error
          ? err.message
          : 'Gagal mengupload foto kendaraan driver ke Cloudinary.'
      );
    } finally {
      setVehicleProcessing(false);
    }
  };

  const handleSubmitLogin = async (e: FormEvent) => {
    e.preventDefault();
    if (isBusy) return;
    setLocalError('');
    clearAuthError();

    if (!loginEmail.trim() || !loginPassword) {
      setLocalError('Email dan password wajib diisi untuk masuk.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await loginWithEmailAndPassword(loginEmail, loginPassword);
      if (res.ok) {
        if (res.emailVerified === false) {
          setPendingRoleAfterVerify(res.role || 'customer');
          setVerificationFeedback('');
          setVerificationNotice(
            res.message ||
              'Cek email untuk verifikasi, setelah verifikasi baru bisa Simpan'
          );
          return;
        }
        onAuthSuccess?.(res.role || 'customer');
        onClose();
      } else {
        setLocalError(
          res.error || 'Gagal login ke Firebase. Periksa Email dan Password Anda.'
        );
      }
    } catch (err) {
      setLocalError(
        err instanceof Error
          ? err.message
          : 'Gagal login ke Firebase. Silakan coba lagi.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleGoogleLogin = async () => {
    if (isBusy) return;
    setLocalError('');
    clearAuthError();
    setIsSubmitting(true);
    try {
      const signed = await signInWithGoogle(preferredGoogleRole);
      if (signed) {
        onClose();
      } else {
        setLocalError(
          'Login Google dibatalkan atau gagal. Silakan coba klik masuk Google lagi.'
        );
      }
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'Login Google gagal. Silakan coba lagi.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmitRegister = async (e: FormEvent) => {
    e.preventDefault();
    if (isBusy) return;
    setLocalError('');
    clearAuthError();

    if (selfieProcessing || vehicleProcessing) {
      setLocalError(
        'Foto masih dalam proses upload ke Cloudinary. Tunggu beberapa detik lalu klik Daftar Sekarang lagi.'
      );
      return;
    }
    if (!fullName.trim()) {
      setLocalError('Data belum lengkap: Nama lengkap (sesuai KTP) wajib diisi.');
      return;
    }
    if (!birthPlaceDate.trim()) {
      setLocalError('Data belum lengkap: Tempat/ tanggal lahir (sesuai KTP) wajib diisi.');
      return;
    }
    if (!phone.trim()) {
      setLocalError('Data belum lengkap: No. HP AKTIF wajib diisi.');
      return;
    }
    if (!email.trim()) {
      setLocalError('Data belum lengkap: Email aktif wajib diisi.');
      return;
    }
    if (!plateNumber.trim()) {
      setLocalError('Data belum lengkap: Nomor plat motor wajib diisi (contoh: BG 54**).');
      return;
    }
    if (!motorName.trim()) {
      setLocalError('Data belum lengkap: Nama motor wajib diisi (contoh: beat).');
      return;
    }
    if (!motorColor.trim()) {
      setLocalError('Data belum lengkap: Warna motor wajib diisi.');
      return;
    }
    if (!selfiePhotoUrl) {
      setLocalError('Data belum lengkap: FOTO selfie wajah wajib diupload ke Cloudinary.');
      return;
    }
    if (!password) {
      setLocalError('Data belum lengkap: Password wajib diisi.');
      return;
    }
    if (password.length < 6) {
      setLocalError('Password minimal 6 karakter.');
      return;
    }
    if (password !== confirmPassword) {
      setLocalError(
        'Peringatan: Password dan Ulangi password tidak sama. Periksa kembali.'
      );
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await registerWithEmailAndPassword({
        fullName,
        birthPlaceDate,
        phone,
        email,
        plateNumber,
        motorName,
        motorColor,
        selfiePhotoUrl,
        ...(vehiclePhotoUrl ? { vehiclePhotoUrl } : {}),
        password,
      });

      if (res.ok) {
        if (res.emailVerified === false) {
          setPendingRoleAfterVerify(res.role || 'driver');
          setVerificationFeedback('');
          setVerificationNotice(
            res.message ||
              'Cek email untuk verifikasi, setelah verifikasi baru bisa Simpan'
          );
          return;
        }
        onAuthSuccess?.(res.role || 'driver');
        onClose();
      } else {
        setLocalError(
          res.error ||
            'Gagal mendaftar akun ke Firebase. Periksa kembali data Anda lalu coba lagi.'
        );
      }
    } catch (err) {
      setLocalError(
        err instanceof Error
          ? err.message
          : 'Gagal mendaftar akun ke Firebase. Silakan coba lagi.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={tab === 'login' ? 'Login MUBA.JEK' : 'Daftar Akun MUBA.JEK'}
      className="fixed inset-0 z-50 bg-slate-950/65 flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
    >
      <div className="bg-white border border-slate-200 rounded-3xl w-full max-w-lg max-h-[92vh] overflow-y-auto shadow-xl my-auto">
        {/* Header */}
        <div className="sticky top-0 z-10 bg-white border-b border-slate-100 px-5 py-4 flex items-center justify-between gap-3 rounded-t-3xl">
          <div>
            <h2 className="text-base sm:text-lg font-extrabold text-slate-900">
              {tab === 'login' ? 'Masuk Akun MUBA.JEK' : 'Daftar Akun MUBA.JEK'}
            </h2>
            <p className="text-[11px] text-slate-500">
              {tab === 'login'
                ? 'Login cepat pakai Email & Password — langsung terhubung ke Firebase'
                : 'Isi data lengkap sekali daftar, langsung jadi tanpa verifikasi OTP'}
            </p>
          </div>
          <button
            type="button"
            aria-label="Tutup"
            onClick={onClose}
            className="w-9 h-9 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {verificationNotice ? (
            <div className="space-y-4">
              <div className="bg-amber-50 border-2 border-amber-400 rounded-2xl p-4 space-y-2">
                <div className="flex items-start gap-2.5">
                  <Mail className="w-5 h-5 text-amber-800 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="text-sm font-extrabold text-amber-950">
                      Verifikasi Email Diperlukan
                    </p>
                    <p className="text-xs font-bold text-amber-900 leading-relaxed">
                      {verificationNotice}
                    </p>
                  </div>
                </div>
              </div>

              {verificationFeedback && (
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs font-semibold text-slate-800">
                  {verificationFeedback}
                </div>
              )}

              <div className="space-y-2.5">
                <button
                  type="button"
                  disabled={verificationBusy}
                  onClick={async () => {
                    setVerificationBusy(true);
                    setVerificationFeedback('');
                    try {
                      const status = await refreshVerificationStatus();
                      if (status.emailVerified) {
                        onAuthSuccess?.(pendingRoleAfterVerify);
                        onClose();
                      } else {
                        setVerificationFeedback(
                          'Email masih belum terverifikasi. Klik link verifikasi di kotak masuk / spam email Anda, lalu tekan tombol ini lagi.'
                        );
                      }
                    } finally {
                      setVerificationBusy(false);
                    }
                  }}
                  className="w-full min-h-[46px] px-4 py-2.5 rounded-2xl bg-teal-700 hover:bg-teal-800 disabled:opacity-70 text-white text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2"
                >
                  {verificationBusy ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4" />
                  )}
                  <span>Saya Sudah Verifikasi (Cek Ulang)</span>
                </button>

                <button
                  type="button"
                  disabled={verificationBusy}
                  onClick={async () => {
                    setVerificationBusy(true);
                    setVerificationFeedback('');
                    try {
                      const sent = await resendVerificationEmail();
                      setVerificationFeedback(sent.message);
                    } finally {
                      setVerificationBusy(false);
                    }
                  }}
                  className="w-full min-h-[44px] px-4 py-2 rounded-2xl bg-amber-100 hover:bg-amber-200 disabled:opacity-70 text-amber-950 border border-amber-300 text-xs font-extrabold"
                >
                  Kirim Ulang Email Verifikasi
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onAuthSuccess?.(pendingRoleAfterVerify);
                    onClose();
                  }}
                  className="w-full min-h-[42px] px-4 py-2 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold"
                >
                  Tutup &amp; Masuk Aplikasi (Simpan Admin tetap terkunci sampai verifikasi)
                </button>
              </div>
            </div>
          ) : (
          <>
          {/* Switch Tabs */}
          <div className="grid grid-cols-2 gap-1.5 bg-slate-100 p-1 rounded-2xl">
            <button
              type="button"
              onClick={() => {
                setTab('login');
                setLocalError('');
                clearAuthError();
              }}
              className={`min-h-[42px] rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-colors ${
                tab === 'login'
                  ? 'bg-white text-teal-800 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <LogIn className="w-3.5 h-3.5" />
              <span>Login (Masuk)</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('register');
                setLocalError('');
                clearAuthError();
              }}
              className={`min-h-[42px] rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-colors ${
                tab === 'register'
                  ? 'bg-white text-teal-800 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Daftar Baru</span>
            </button>
          </div>

          {tab === 'login' ? (
            <div className="space-y-4">
              {/* Toggle Metode Login: Email+Password vs Google (tanpa kolom password) */}
              <div className="grid grid-cols-2 gap-1.5 bg-slate-100 p-1 rounded-xl">
                <button
                  type="button"
                  onClick={() => {
                    setLoginMethod('email');
                    setLocalError('');
                    clearAuthError();
                  }}
                  className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-extrabold transition-colors ${
                    loginMethod === 'email'
                      ? 'bg-white text-teal-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Email &amp; Password
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLoginMethod('google');
                    setLocalError('');
                    clearAuthError();
                  }}
                  className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-extrabold transition-colors ${
                    loginMethod === 'google'
                      ? 'bg-white text-teal-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Login Pakai Google
                </button>
              </div>

              {loginMethod === 'email' ? (
                <form noValidate onSubmit={handleSubmitLogin} className="space-y-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5">
                      Email
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="email"
                        autoComplete="email"
                        value={loginEmail}
                        onChange={(e) => setLoginEmail(e.target.value)}
                        placeholder="contoh@gmail.com"
                        className="w-full min-h-[46px] pl-10 pr-3.5 rounded-xl border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5">
                      Password
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        type={showLoginPwd ? 'text' : 'password'}
                        autoComplete="current-password"
                        value={loginPassword}
                        onChange={(e) => setLoginPassword(e.target.value)}
                        placeholder="Masukkan password Anda"
                        className="w-full min-h-[46px] pl-10 pr-11 rounded-xl border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                      />
                      <button
                        type="button"
                        onClick={() => setShowLoginPwd((v) => !v)}
                        aria-label={
                          showLoginPwd ? 'Sembunyikan password' : 'Lihat password'
                        }
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-500 hover:text-slate-800"
                      >
                        {showLoginPwd ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={isBusy}
                    className="w-full min-h-[48px] px-4 py-2.5 rounded-2xl bg-teal-700 hover:bg-teal-800 disabled:opacity-75 text-white text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-sm transition-colors"
                  >
                    {isBusy ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <LogIn className="w-4 h-4" />
                    )}
                    <span>
                      {isBusy ? 'Memproses Login...' : 'Masuk Sekarang'}
                    </span>
                  </button>

                  {displayedError && (
                    <div
                      role="alert"
                      className="bg-rose-50 border-2 border-rose-400 text-rose-800 rounded-2xl p-3.5 text-xs font-extrabold flex items-start gap-2"
                    >
                      <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                      <span>{displayedError}</span>
                    </div>
                  )}
                </form>
              ) : (
                <div className="space-y-4">
                  <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 text-xs text-slate-700 leading-relaxed">
                    <p className="font-extrabold text-slate-900 mb-1">
                      Masuk Langsung Menggunakan Akun Google
                    </p>
                    <p>
                      Akun Google tidak memerlukan kolom password. Klik tombol di bawah ini untuk memilih akun Google Anda.
                    </p>
                  </div>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleGoogleLogin()}
                    className="w-full min-h-[48px] px-4 py-2.5 rounded-2xl bg-teal-700 hover:bg-teal-800 disabled:opacity-75 text-white text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-sm transition-colors"
                  >
                    {isBusy ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <LogIn className="w-4 h-4" />
                    )}
                    <span>
                      {isBusy
                        ? 'Menghubungkan Akun Google...'
                        : 'Masuk dengan Akun Google'}
                    </span>
                  </button>

                  {displayedError && (
                    <div
                      role="alert"
                      className="bg-rose-50 border-2 border-rose-400 text-rose-800 rounded-2xl p-3.5 text-xs font-extrabold flex items-start gap-2"
                    >
                      <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                      <span>{displayedError}</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <form noValidate onSubmit={handleSubmitRegister} className="space-y-3.5 pb-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Nama lengkap <span className="text-rose-600">* (wajib sesuai KTP)</span>
                </label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Nama lengkap sesuai KTP"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Tempat/ tanggal lahir{' '}
                  <span className="text-rose-600">* (wajib sesuai KTP)</span>
                </label>
                <input
                  type="text"
                  required
                  value={birthPlaceDate}
                  onChange={(e) => setBirthPlaceDate(e.target.value)}
                  placeholder="Contoh: Sekayu, 17-08-1995"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  No. HP AKTIF <span className="text-rose-600">* (wajib diisi)</span>
                </label>
                <input
                  type="tel"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="Contoh: 081234567890"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Email aktif <span className="text-rose-600">*</span>
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Email yang biasa dipakai"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Nomor plat motor <span className="text-rose-600">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={plateNumber}
                    onChange={(e) => setPlateNumber(e.target.value)}
                    placeholder="contoh BG 54**"
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 text-sm uppercase text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Nama motor <span className="text-rose-600">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={motorName}
                    onChange={(e) => setMotorName(e.target.value)}
                    placeholder="contoh beat"
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Warna motor <span className="text-rose-600">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={motorColor}
                  onChange={(e) => setMotorColor(e.target.value)}
                  placeholder="Contoh: Hitam / Merah Putih"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>

              {/* FOTO selfi wajah + upload ke sistem */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  FOTO selfi wajah <span className="text-rose-600">* (upload ke sistem)</span>
                </label>
                <div className="border-2 border-dashed border-slate-300 rounded-2xl p-3.5 bg-slate-50 flex items-center gap-3.5">
                  {selfiePhotoUrl ? (
                    <img
                      src={selfiePhotoUrl}
                      alt="Preview Selfie Wajah"
                      className="w-16 h-16 rounded-xl object-cover border border-teal-300 shrink-0"
                    />
                  ) : (
                    <div className="w-16 h-16 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-slate-400 shrink-0">
                      <Camera className="w-6 h-6" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-extrabold cursor-pointer transition-colors">
                      {selfieProcessing ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Camera className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {selfieProcessing
                          ? 'Mengupload foto...'
                          : selfiePhotoUrl
                            ? 'Ganti Foto Selfie'
                            : 'Pilih / Ambil Foto Selfie'}
                      </span>
                      <input
                        type="file"
                        accept="image/*"
                        disabled={selfieProcessing}
                        onChange={handleSelfieChange}
                        className="sr-only"
                      />
                    </label>
                    {selfiePhotoUrl && (
                      <p className="text-[11px] font-bold text-emerald-700 flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Foto selfie siap disimpan ke sistem</span>
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {/* Foto kendaraan driver */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Foto Kendaraan Driver
                </label>
                <div className="border-2 border-dashed border-slate-300 rounded-2xl p-3.5 bg-slate-50 flex items-center gap-3.5">
                  {vehiclePhotoUrl ? (
                    <img
                      src={vehiclePhotoUrl}
                      alt="Preview Kendaraan Driver"
                      className="w-16 h-16 rounded-xl object-cover border border-teal-300 shrink-0"
                    />
                  ) : (
                    <div className="w-16 h-16 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-slate-400 shrink-0">
                      <Camera className="w-6 h-6" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-extrabold cursor-pointer transition-colors">
                      {vehicleProcessing ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Camera className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {vehicleProcessing
                          ? 'Mengupload foto...'
                          : vehiclePhotoUrl
                            ? 'Ganti Foto Kendaraan'
                            : 'Pilih Foto Kendaraan'}
                      </span>
                      <input
                        type="file"
                        accept="image/*"
                        disabled={vehicleProcessing}
                        onChange={handleVehiclePhotoChange}
                        className="sr-only"
                      />
                    </label>
                    {vehiclePhotoUrl && (
                      <p className="text-[11px] font-bold text-emerald-700 flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Foto kendaraan siap disimpan ke sistem</span>
                      </p>
                    )}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Password <span className="text-rose-600">*</span>
                  </label>
                  <div className="relative">
                    <input
                      type={showRegPwd ? 'text' : 'password'}
                      required
                      minLength={6}
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Minimal 6 karakter"
                      className="w-full min-h-[44px] pl-3.5 pr-10 rounded-xl border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                    <button
                      type="button"
                      onClick={() => setShowRegPwd((v) => !v)}
                      aria-label="Toggle password"
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-500"
                    >
                      {showRegPwd ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Ulangi password <span className="text-rose-600">*</span>
                  </label>
                  <input
                    type={showRegPwd ? 'text' : 'password'}
                    required
                    minLength={6}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Ketik ulang password"
                    className={`w-full min-h-[44px] px-3.5 rounded-xl border text-sm text-slate-900 focus:outline-none focus:ring-2 ${
                      passwordMismatch
                        ? 'border-rose-500 focus:ring-rose-500 bg-rose-50/40'
                        : 'border-slate-300 focus:ring-teal-600'
                    }`}
                  />
                </div>
              </div>

              {passwordMismatch && (
                <p
                  role="alert"
                  className="text-xs font-extrabold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2 flex items-center gap-1.5"
                >
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>Password dan Ulangi password tidak sama!</span>
                </p>
              )}

              {missingFields.length > 0 ? (
                <div className="bg-amber-50 border border-amber-300 text-amber-950 rounded-2xl px-3.5 py-2.5 text-[11px] font-semibold leading-relaxed">
                  <span className="font-extrabold">Data wajib yang masih kurang:</span>{' '}
                  {missingFields.join(', ')}.
                </div>
              ) : (
                <div className="bg-emerald-50 border border-emerald-300 text-emerald-900 rounded-2xl px-3.5 py-2.5 text-[11px] font-extrabold flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span>Semua data wajib &amp; foto sudah lengkap. Siap didaftarkan!</span>
                </div>
              )}

              <button
                type="submit"
                disabled={isBusy}
                className="w-full min-h-[50px] px-4 py-3 rounded-2xl bg-teal-700 hover:bg-teal-800 active:bg-teal-900 disabled:opacity-75 text-white text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-sm transition-colors cursor-pointer touch-manipulation relative z-10"
              >
                {isBusy ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <UserPlus className="w-4 h-4" />
                )}
                <span>
                  {isBusy
                    ? 'Loading... Menyimpan Data ke Firebase'
                    : selfieProcessing || vehicleProcessing
                      ? 'Mengupload foto...'
                      : 'Daftar Sekarang & Langsung Masuk'}
                </span>
              </button>

              {displayedError && (
                <div
                  role="alert"
                  className="bg-rose-50 border-2 border-rose-400 text-rose-800 rounded-2xl p-3.5 text-xs font-extrabold space-y-2"
                >
                  <div className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    <span>{displayedError}</span>
                  </div>
                  {isAlreadyRegisteredError && (
                    <button
                      type="button"
                      onClick={() => {
                        setLoginEmail(email.trim());
                        setLoginMethod('email');
                        setTab('login');
                        setLocalError('');
                        clearAuthError();
                      }}
                      className="w-full min-h-[38px] px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <LogIn className="w-3.5 h-3.5" />
                      <span>Klik Login Sekarang</span>
                    </button>
                  )}
                </div>
              )}
            </form>
          )}
          </>
          )}
        </div>
      </div>
    </div>
  );
}
