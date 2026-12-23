import { ChangeEvent, FormEvent, useEffect, useState } from 'react';
import {
  onAuthStateChanged,
  sendEmailVerification,
  User as FirebaseAuthUser,
} from 'firebase/auth';
import {
  AlertCircle,
  Ban,
  Bike,
  CheckCircle2,
  ClipboardList,
  Cloud,
  CreditCard,
  Eye,
  ExternalLink,
  FileWarning,
  ImagePlus,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  MapPin,
  PackageCheck,
  Phone,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Unlock,
  User,
  Users,
  X,
} from 'lucide-react';
import {
  AdminShareLink,
  AppConfig,
  CustomerReport,
  DEFAULT_APP_CONFIG,
  DEFAULT_LOGO_URL,
  DRIVER_MITRA_PACKAGES,
  DriverAccountDetail,
  DriverMitraPackageDefinition,
  DriverPackageOrderRecord,
  formatRupiah,
  formatTimeWib,
  isActiveOrderStatus,
  isDriverMitraAccessActive,
  isOrderActiveExpired,
  isOrderWaitingExpired,
  isWaitingOrderStatus,
  Order,
  PaymentVerificationRecord,
  PaymentVerificationStatus,
  RegisteredUserRecord,
  ShareLinkType,
} from '../types/order';
import { AdminShareLinksTab } from './AdminShareLinksTab';
import { isSafeImageSrc } from './MubaJekLogo';
import { auth } from '../firebase';
import {
  readAdminPinFromFirestore,
  saveAdminPinToFirestore,
} from '../services/firestoreSync';
import { uploadToCloudinary } from '../utils/cloudinary';
import {
  FIRESTORE_SAVE_TIMEOUT_MS,
  formatFirestoreSaveError,
  withFirestoreTimeout,
} from '../utils/firestoreWriteGuard';

interface AdminPageProps {
  config: AppConfig;
  adminToken: string | null;
  customerReports?: CustomerReport[];
  adminOrders?: Order[];
  adminDrivers?: DriverAccountDetail[];
  adminUsers?: RegisteredUserRecord[];
  adminPackageOrders?: DriverPackageOrderRecord[];
  adminPaymentVerifications?: PaymentVerificationRecord[];
  driverPackages?: DriverMitraPackageDefinition[];
  shareLinks?: AdminShareLink[];
  isCloudAdmin?: boolean;
  onSignInAdminGoogle?: () => Promise<unknown>;
  onLoadDriverDetail?: (
    driverUid: string,
    fallback?: { driverName?: string; driverPhone?: string }
  ) => Promise<DriverAccountDetail | null>;
  onBlockDriverPermanently?: (report: CustomerReport) => Promise<void>;
  onUnblockDriver?: (report: CustomerReport) => Promise<void>;
  onToggleDirectDriverBlock?: (
    driverUid: string,
    options: { block: boolean; driverName?: string; reason?: string }
  ) => Promise<void>;
  onReviewPaymentVerification?: (
    verification: PaymentVerificationRecord,
    decision: 'approved' | 'rejected'
  ) => Promise<void>;
  onSaveDriverPackage?: (pkg: DriverMitraPackageDefinition) => Promise<void>;
  onDeleteOrder?: (orderId: string, measurementId?: string) => Promise<void>;
  onDeleteTestOrders?: (
    codes: string[]
  ) => Promise<{ deletedCount: number; matchedCodes: string[] }>;
  onRunAutoCleanup?: () => Promise<number>;
  onCreateShareLink?: (payload: {
    id: string;
    linkType: ShareLinkType;
    title: string;
    url: string;
  }) => Promise<AdminShareLink | null>;
  onDeleteShareLink?: (linkId: string) => Promise<void>;
  onUnlock: (token: string) => void;
  onLock: () => void;
  onSaveConfig: (nextConfig: AppConfig) => Promise<boolean> | void;
  onResetConfig: () => Promise<boolean> | void;
}

export function AdminPage({
  config,
  adminToken,
  customerReports = [],
  adminOrders = [],
  adminDrivers = [],
  adminUsers = [],
  adminPackageOrders = [],
  adminPaymentVerifications = [],
  driverPackages = DRIVER_MITRA_PACKAGES,
  shareLinks = [],
  isCloudAdmin = false,
  onSignInAdminGoogle,
  onLoadDriverDetail,
  onBlockDriverPermanently,
  onUnblockDriver,
  onToggleDirectDriverBlock,
  onReviewPaymentVerification,
  onSaveDriverPackage,
  onDeleteOrder,
  onDeleteTestOrders,
  onRunAutoCleanup,
  onCreateShareLink,
  onDeleteShareLink,
  onUnlock,
  onLock,
  onSaveConfig,
  onResetConfig,
}: AdminPageProps) {
  const [statusLoading, setStatusLoading] = useState(true);
  const [isConfigured, setIsConfigured] = useState(true);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseAuthUser | null>(
    auth.currentUser
  );
  const [firebaseEmailVerified, setFirebaseEmailVerified] = useState<boolean>(
    Boolean(auth.currentUser?.emailVerified)
  );
  const [authStatusBusy, setAuthStatusBusy] = useState(false);
  const [authStatusFeedback, setAuthStatusFeedback] = useState('');

  const [pinInput, setPinInput] = useState('');
  const [confirmClaimPin, setConfirmClaimPin] = useState('');
  const [authError, setAuthError] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  // Draft settings state
  const [draft, setDraft] = useState<AppConfig>(config);
  const [newLandmarkName, setNewLandmarkName] = useState('');
  const [newLandmarkArea, setNewLandmarkArea] = useState('Sekayu');
  const [saveMessage, setSaveMessage] = useState('');
  const [saveError, setSaveError] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [toast, setToast] = useState<{
    type: 'success' | 'error' | 'info';
    message: string;
  } | null>(null);
  const [logoUploading, setLogoUploading] = useState(false);
  const [logoUploadError, setLogoUploadError] = useState('');

  // Change PIN state
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmNewPin, setConfirmNewPin] = useState('');
  const [pinChangeMsg, setPinChangeMsg] = useState('');
  const [pinChangeErr, setPinChangeErr] = useState('');
  const [pinChangeBusy, setPinChangeBusy] = useState(false);

  // Admin Menu Tab & Customer Reports State
  const [adminMenuTab, setAdminMenuTab] = useState<
    'settings' | 'orders' | 'drivers' | 'users' | 'reports' | 'payments' | 'share'
  >('settings');
  const [paymentBusyId, setPaymentBusyId] = useState<string | null>(null);
  const [paymentFilterTab, setPaymentFilterTab] = useState<
    'pending' | 'approved' | 'rejected' | 'all'
  >('pending');
  const [paymentActionMessage, setPaymentActionMessage] = useState<string>('');
  const [paymentActionError, setPaymentActionError] = useState<string>('');
  const [previewPaymentProof, setPreviewPaymentProof] = useState<{
    item: PaymentVerificationRecord;
    imageUrl: string;
  } | null>(null);
  const [userSearchQuery, setUserSearchQuery] = useState<string>('');
  const [userRoleFilter, setUserRoleFilter] = useState<
    'all' | 'driver' | 'customer'
  >('all');
  const [previewSelfieUser, setPreviewSelfieUser] =
    useState<RegisteredUserRecord | null>(null);
  const [driverDirectBusyUid, setDriverDirectBusyUid] = useState<string | null>(
    null
  );
  const [driverDirectMessage, setDriverDirectMessage] = useState<string>('');
  const [driverDirectError, setDriverDirectError] = useState<string>('');
  const [packageSyncBusy, setPackageSyncBusy] = useState<boolean>(false);
  const [detailModalOpen, setDetailModalOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [selectedReportForDetail, setSelectedReportForDetail] =
    useState<CustomerReport | null>(null);
  const [driverDetail, setDriverDetail] = useState<DriverAccountDetail | null>(
    null
  );
  const [confirmBlockAction, setConfirmBlockAction] = useState<{
    mode: 'block' | 'unblock';
    report: CustomerReport;
  } | null>(null);
  const [reportActionBusyId, setReportActionBusyId] = useState<string | null>(
    null
  );
  const [reportActionMessage, setReportActionMessage] = useState<string>('');
  const [reportActionError, setReportActionError] = useState<string>('');
  const [orderBusyId, setOrderBusyId] = useState<string | null>(null);
  const [testDeleteBusy, setTestDeleteBusy] = useState<boolean>(false);
  const [orderActionMessage, setOrderActionMessage] = useState<string>('');
  const [orderActionError, setOrderActionError] = useState<string>('');

  useEffect(() => {
    setDraft(config);
  }, [config]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setFirebaseUser(nextUser);
      setFirebaseEmailVerified(Boolean(nextUser?.emailVerified));
      setAuthStatusFeedback('');
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    const syncVerificationOnFocus = async () => {
      const current = auth.currentUser;
      if (!current) return;
      await current.reload().catch(() => {});
      setFirebaseUser(auth.currentUser);
      setFirebaseEmailVerified(Boolean(auth.currentUser?.emailVerified));
    };
    window.addEventListener('focus', syncVerificationOnFocus);
    return () => window.removeEventListener('focus', syncVerificationOnFocus);
  }, []);

  const canSaveToFirestore = Boolean(firebaseUser && firebaseEmailVerified);

  useEffect(() => {
    let active = true;
    const loadStatus = async () => {
      setStatusLoading(true);
      try {
        let firestorePin =
          typeof config.adminPin === 'string' ? config.adminPin.trim() : '';
        if (!firestorePin && auth.currentUser) {
          try {
            const res = await readAdminPinFromFirestore();
            firestorePin = res.adminPin;
          } catch {
            // Firestore read requires signed-in session
          }
        }
        if (active) {
          setIsConfigured(Boolean(firestorePin));
        }
      } finally {
        if (active) setStatusLoading(false);
      }
    };
    void loadStatus();
    return () => {
      active = false;
    };
  }, [adminToken, config.adminPin, firebaseUser?.uid]);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(id);
  }, [toast]);

  const showToast = (
    type: 'success' | 'error' | 'info',
    message: string
  ) => {
    setToast({ type, message });
  };

  const handleRefreshFirebaseAuth = async () => {
    const cur = auth.currentUser;
    if (!cur) {
      setFirebaseUser(null);
      setFirebaseEmailVerified(false);
      setAuthStatusFeedback(
        'Belum login Firebase. Login dulu dengan Google / Email terverifikasi.'
      );
      return;
    }
    setAuthStatusBusy(true);
    setAuthStatusFeedback('');
    try {
      await cur.reload();
      await cur.getIdToken(true);
      const refreshed = auth.currentUser || cur;
      const verified = Boolean(refreshed.emailVerified);
      setFirebaseUser(refreshed);
      setFirebaseEmailVerified(verified);
      setAuthStatusFeedback(
        verified
          ? 'Email terverifikasi. Status Simpan: Siap.'
          : 'Email belum terverifikasi. Klik link verifikasi di email Anda lalu tekan Cek Status lagi.'
      );
    } catch (err) {
      setAuthStatusFeedback(
        err instanceof Error ? err.message : 'Gagal menyegarkan status login Firebase.'
      );
    } finally {
      setAuthStatusBusy(false);
    }
  };

  const handleResendAdminVerification = async () => {
    const cur = auth.currentUser;
    if (!cur) return;
    setAuthStatusBusy(true);
    setAuthStatusFeedback('');
    try {
      await cur.reload().catch(() => {});
      if (cur.emailVerified) {
        await cur.getIdToken(true).catch(() => {});
        setFirebaseUser(auth.currentUser);
        setFirebaseEmailVerified(true);
        setAuthStatusFeedback('Email sudah terverifikasi!');
        return;
      }
      await sendEmailVerification(cur);
      setAuthStatusFeedback(
        'Email verifikasi dikirim. Cek email untuk verifikasi, setelah verifikasi baru bisa Simpan.'
      );
    } catch (err) {
      setAuthStatusFeedback(
        err instanceof Error ? err.message : 'Gagal mengirim email verifikasi.'
      );
    } finally {
      setAuthStatusBusy(false);
    }
  };

  const renderFirebaseAuthStatusBar = () => {
    const emailLabel = firebaseUser?.email || '-';
    const uidLabel = firebaseUser?.uid || '-';
    const verifiedLabel = firebaseEmailVerified ? 'Ya' : 'Belum';
    const saveStatusLabel = canSaveToFirestore ? 'Siap' : 'Belum Login';

    return (
      <div
        className={`rounded-2xl border-2 px-4 py-3 text-xs space-y-2 ${
          canSaveToFirestore
            ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
            : 'bg-amber-50 border-amber-300 text-amber-950'
        }`}
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          <p className="font-mono font-bold leading-relaxed break-all">
            Login Firebase: {emailLabel} | UID: {uidLabel} | Email Verified:{' '}
            {verifiedLabel} | Status Simpan: {saveStatusLabel}
          </p>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {!firebaseUser && onSignInAdminGoogle && (
              <button
                type="button"
                disabled={authStatusBusy}
                onClick={() => void onSignInAdminGoogle()}
                className="min-h-[36px] px-3 py-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-extrabold whitespace-nowrap"
              >
                Login Google Admin
              </button>
            )}
            {firebaseUser && !firebaseEmailVerified && (
              <button
                type="button"
                disabled={authStatusBusy}
                onClick={() => void handleResendAdminVerification()}
                className="min-h-[36px] px-3 py-1.5 rounded-xl bg-amber-200 hover:bg-amber-300 text-amber-950 text-xs font-extrabold whitespace-nowrap"
              >
                Kirim Ulang Verifikasi
              </button>
            )}
            <button
              type="button"
              disabled={authStatusBusy}
              onClick={() => void handleRefreshFirebaseAuth()}
              className="min-h-[36px] px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${authStatusBusy ? 'animate-spin' : ''}`}
              />
              <span>Cek Status</span>
            </button>
          </div>
        </div>
        {!canSaveToFirestore && (
          <p className="font-bold text-rose-800">
            Login Firebase dulu dengan Google / Email yang sudah terverifikasi. PIN Admin saja tidak cukup untuk Simpan.
          </p>
        )}
        {authStatusFeedback && (
          <p className="font-semibold text-slate-800">{authStatusFeedback}</p>
        )}
      </div>
    );
  };

  const handleClaimPin = async (e: FormEvent) => {
    e.preventDefault();
    if (authBusy) return;
    setAuthError('');
    const activeUser = auth.currentUser;
    if (!activeUser) {
      setAuthError(
        'Login Firebase dulu dengan Google / Email yang sudah terverifikasi. PIN Admin saja tidak cukup untuk Simpan.'
      );
      return;
    }

    const cleanPin = pinInput.trim();
    if (cleanPin.length < 4) {
      setAuthError('PIN Admin minimal 4 karakter.');
      return;
    }
    if (cleanPin.length > 64) {
      setAuthError('PIN Admin maksimal 64 karakter.');
      return;
    }
    if (pinInput !== confirmClaimPin) {
      setAuthError('Konfirmasi PIN tidak sama.');
      return;
    }

    setAuthBusy(true);
    try {
      await activeUser.reload().catch(() => {});
      await activeUser.getIdToken(true).catch(() => {});
      const verified = Boolean(activeUser.emailVerified);
      setFirebaseUser(auth.currentUser || activeUser);
      setFirebaseEmailVerified(verified);

      if (!verified) {
        setAuthError(
          `Email belum terverifikasi (UID: ${activeUser.uid}, emailVerified: false). Cek email untuk verifikasi, setelah verifikasi baru bisa Simpan.`
        );
        return;
      }

      const existing = await withFirestoreTimeout(
        readAdminPinFromFirestore(),
        FIRESTORE_SAVE_TIMEOUT_MS
      );
      if (existing.adminPin) {
        setIsConfigured(true);
        setAuthError(
          'PIN Admin sudah terdaftar di Firestore. Masukkan PIN Admin untuk masuk.'
        );
        return;
      }

      await withFirestoreTimeout(
        saveAdminPinToFirestore(activeUser, cleanPin),
        FIRESTORE_SAVE_TIMEOUT_MS
      );
      setDraft((prev) => ({ ...prev, adminPin: cleanPin }));
      setPinInput('');
      setConfirmClaimPin('');
      setIsConfigured(true);
      onUnlock(`firestore-admin-${Date.now()}`);
    } catch (err) {
      const parsed = formatFirestoreSaveError(err);
      setAuthError(
        `${parsed.rawMessage || parsed.userMessage || 'Gagal menyimpan PIN Admin ke Firestore.'} (UID: ${activeUser.uid}, emailVerified: ${String(Boolean(activeUser.emailVerified))})`
      );
    } finally {
      setAuthBusy(false);
    }
  };

  const handleVerifyPin = async (e: FormEvent) => {
    e.preventDefault();
    if (authBusy) return;
    setAuthError('');

    const activeUser = auth.currentUser;
    if (!activeUser) {
      setAuthError(
        'Belum login Firebase. Login Google / Email yang sudah terverifikasi terlebih dahulu sebelum membuka Admin.'
      );
      return;
    }

    const cleanInput = pinInput.trim();
    if (!cleanInput) {
      setAuthError('Masukkan PIN Admin terlebih dahulu.');
      return;
    }

    setAuthBusy(true);
    try {
      await activeUser.reload().catch(() => {});
      setFirebaseUser(auth.currentUser || activeUser);
      setFirebaseEmailVerified(Boolean(activeUser.emailVerified));

      let firestorePin =
        typeof config.adminPin === 'string' ? config.adminPin.trim() : '';
      try {
        const fresh = await withFirestoreTimeout(
          readAdminPinFromFirestore(),
          FIRESTORE_SAVE_TIMEOUT_MS
        );
        firestorePin = fresh.adminPin;
      } catch (err) {
        if (!firestorePin) {
          const parsed = formatFirestoreSaveError(err);
          setAuthError(
            parsed.rawMessage ||
              parsed.userMessage ||
              'Gagal membaca PIN Admin dari Firestore. Periksa koneksi internet dan sesi login Firebase Anda.'
          );
          return;
        }
      }

      if (firestorePin) {
        if (cleanInput === firestorePin) {
          setPinInput('');
          onUnlock(`firestore-admin-${Date.now()}`);
        } else {
          setAuthError('PIN Admin salah. Anda tidak memiliki akses.');
        }
        return;
      }

      setIsConfigured(false);
      setAuthError(
        'PIN Admin di Firestore masih kosong. Silakan buat PIN Admin pertama kali (wajib login Google / Email terverifikasi).'
      );
    } finally {
      setAuthBusy(false);
    }
  };

  const handleUploadImage = async (
    e: ChangeEvent<HTMLInputElement>,
    field: 'logoUrl'
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      const msg = 'File harus berupa gambar (JPG, PNG, WEBP).';
      setLogoUploadError(msg);
      setSaveError(msg);
      e.target.value = '';
      return;
    }

    setLogoUploadError('');
    setSaveError('');
    setLogoUploading(true);
    try {
      const secureUrl = await uploadToCloudinary(file);
      setDraft((prev) => ({ ...prev, [field]: secureUrl }));
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Gagal mengupload foto logo ke Cloudinary.';
      setLogoUploadError(msg);
      setSaveError(msg);
    } finally {
      setLogoUploading(false);
      e.target.value = '';
    }
  };

  const handleAddLandmark = () => {
    if (!newLandmarkName.trim()) return;
    setDraft((prev) => ({
      ...prev,
      landmarks: [
        ...prev.landmarks,
        {
          name: newLandmarkName.trim(),
          area: newLandmarkArea.trim() || 'Sekayu',
          lat: -2.8886,
          lng: 103.8414,
        },
      ],
    }));
    setNewLandmarkName('');
  };

  const handleRemoveLandmark = (idx: number) => {
    setDraft((prev) => ({
      ...prev,
      landmarks: prev.landmarks.filter((_, i) => i !== idx),
    }));
  };

  const handleUpdateLandmark = (
    idx: number,
    field: 'name' | 'area',
    value: string
  ) => {
    setDraft((prev) => ({
      ...prev,
      landmarks: prev.landmarks.map((loc, i) =>
        i === idx ? { ...loc, [field]: value } : loc
      ),
    }));
  };

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    if (isSaving) return;

    setSaveMessage('');
    setSaveError('');

    const activeUser = auth.currentUser;
    if (!activeUser) {
      const msg =
        'Login Firebase dulu dengan Google / Email yang sudah terverifikasi. PIN Admin saja tidak cukup untuk Simpan. (UID: -, emailVerified: false)';
      setSaveError(msg);
      showToast('error', msg);
      return;
    }

    const cleanedLandmarks = (draft.landmarks || [])
      .map((loc) => ({
        ...loc,
        name: (loc.name || '').trim(),
        area: (loc.area || '').trim() || 'Sekayu',
      }))
      .filter((loc) => loc.name.length > 0);

    const nextDraft: AppConfig = {
      ...draft,
      landmarks: cleanedLandmarks,
    };

    setIsSaving(true);
    setSaveMessage('Memeriksa sesi Firebase & menyimpan ke Firestore...');
    try {
      await activeUser.reload().catch(() => {});
      await activeUser.getIdToken(true).catch(() => {});
      const isVerified = Boolean(activeUser.emailVerified);
      setFirebaseUser(auth.currentUser || activeUser);
      setFirebaseEmailVerified(isVerified);

      if (!isVerified) {
        const msg = `Gagal Simpan: Email belum terverifikasi (UID: ${activeUser.uid}, emailVerified: false). Cek email untuk verifikasi, setelah verifikasi baru bisa Simpan.`;
        setSaveMessage('');
        setSaveError(msg);
        showToast('error', msg);
        return;
      }

      const ok = await withFirestoreTimeout(
        Promise.resolve(onSaveConfig(nextDraft)),
        FIRESTORE_SAVE_TIMEOUT_MS
      );
      if (ok === false) {
        const msg = `Gagal Simpan ke Firestore: sesi Admin tidak aktif (UID: ${activeUser.uid}, emailVerified: ${String(isVerified)}).`;
        setSaveMessage('');
        setSaveError(msg);
        showToast('error', msg);
        return;
      }
      setDraft(nextDraft);
      setSaveMessage('Berhasil Simpan');
      showToast('success', 'Berhasil Simpan');
    } catch (err) {
      const parsed = formatFirestoreSaveError(err);
      const cur = auth.currentUser;
      const msg = `Gagal Simpan ke Firestore: ${parsed.errorCode} - ${parsed.rawMessage || parsed.userMessage} (UID: ${cur?.uid || '-'}, emailVerified: ${String(Boolean(cur?.emailVerified))})`;
      setSaveMessage('');
      setSaveError(msg);
      showToast('error', msg);
    } finally {
      setIsSaving(false);
    }
  };

  const handleChangePin = async (e: FormEvent) => {
    e.preventDefault();
    if (!adminToken || pinChangeBusy) return;
    setPinChangeErr('');
    setPinChangeMsg('');

    const activeUser = auth.currentUser;
    if (!activeUser) {
      const msg =
        'Login Firebase dulu dengan Google / Email yang sudah terverifikasi. PIN Admin saja tidak cukup untuk Simpan.';
      setPinChangeErr(msg);
      showToast('error', msg);
      return;
    }

    const cleanCurrentPin = currentPin.trim();
    const cleanNewPin = newPin.trim();
    if (cleanNewPin.length < 4) {
      const msg = 'PIN baru minimal 4 karakter.';
      setPinChangeErr(msg);
      showToast('error', msg);
      return;
    }
    if (cleanNewPin.length > 64) {
      const msg = 'PIN baru maksimal 64 karakter.';
      setPinChangeErr(msg);
      showToast('error', msg);
      return;
    }
    if (newPin !== confirmNewPin) {
      const msg = 'Konfirmasi PIN baru tidak cocok.';
      setPinChangeErr(msg);
      showToast('error', msg);
      return;
    }

    setPinChangeBusy(true);
    try {
      await activeUser.reload().catch(() => {});
      await activeUser.getIdToken(true).catch(() => {});
      const isVerified = Boolean(activeUser.emailVerified);
      setFirebaseUser(auth.currentUser || activeUser);
      setFirebaseEmailVerified(isVerified);

      if (!isVerified) {
        const msg = `Gagal Simpan PIN: Email belum terverifikasi (UID: ${activeUser.uid}, emailVerified: false).`;
        setPinChangeErr(msg);
        showToast('error', msg);
        return;
      }

      const firestoreState = await withFirestoreTimeout(
        readAdminPinFromFirestore(),
        FIRESTORE_SAVE_TIMEOUT_MS
      );
      const existingFirestorePin = firestoreState.adminPin;

      if (existingFirestorePin && cleanCurrentPin !== existingFirestorePin) {
        const msg = 'PIN lama tidak sesuai.';
        setPinChangeErr(msg);
        showToast('error', msg);
        return;
      }

      await withFirestoreTimeout(
        saveAdminPinToFirestore(activeUser, cleanNewPin),
        FIRESTORE_SAVE_TIMEOUT_MS
      );
      setDraft((prev) => ({ ...prev, adminPin: cleanNewPin }));

      setCurrentPin('');
      setNewPin('');
      setConfirmNewPin('');
      setPinChangeMsg(
        'PIN Admin berhasil diperbarui dan tersimpan di Firestore.'
      );
      showToast('success', 'PIN Admin berhasil disimpan ke Firestore');
    } catch (err) {
      const parsed = formatFirestoreSaveError(err);
      const cur = auth.currentUser;
      const msg = `${parsed.rawMessage || parsed.userMessage || 'Gagal menyimpan PIN Admin ke Firestore.'} (UID: ${cur?.uid || '-'}, emailVerified: ${String(Boolean(cur?.emailVerified))})`;
      setPinChangeErr(msg);
      showToast('error', msg);
    } finally {
      setPinChangeBusy(false);
    }
  };

  const handleLockMenu = () => {
    onLock();
  };

  const pendingReportsCount = customerReports.filter(
    (r) => r.status === 'belum di tindak'
  ).length;

  const pendingPaymentsCount = adminPaymentVerifications.filter(
    (p) => p.status === 'pending'
  ).length;
  const approvedPaymentsCount = adminPaymentVerifications.filter(
    (p) => p.status === 'approved' || p.status === 'verified'
  ).length;
  const rejectedPaymentsCount = adminPaymentVerifications.filter(
    (p) => p.status === 'rejected'
  ).length;

  const formatPaymentDateFull = (pay: PaymentVerificationRecord): string => {
    const rawDate = pay.createdAt || pay.updatedAt;
    let formattedDate = '';
    if (rawDate) {
      const parsed = new Date(rawDate);
      if (!Number.isNaN(parsed.getTime())) {
        formattedDate = parsed.toLocaleDateString('id-ID', {
          day: '2-digit',
          month: 'long',
          year: 'numeric',
        });
      }
    }
    if (pay.receiptTimestampText && formattedDate) {
      return `${pay.receiptTimestampText} (${formattedDate})`;
    }
    return pay.receiptTimestampText || formattedDate || '-';
  };

  const handleReviewVerification = async (
    item: PaymentVerificationRecord,
    decision: 'approved' | 'rejected'
  ) => {
    if (!onReviewPaymentVerification || paymentBusyId) return;
    setPaymentActionMessage('');
    setPaymentActionError('');
    if (!isCloudAdmin) {
      const msg =
        'Hubungkan akun Google Admin utama (ferrypadly764@gmail.com) terlebih dahulu.';
      setPaymentActionError(msg);
      showToast('error', msg);
      return;
    }

    setPaymentBusyId(item.id);
    try {
      await withFirestoreTimeout(
        onReviewPaymentVerification(item, decision),
        FIRESTORE_SAVE_TIMEOUT_MS
      );
      setPaymentActionMessage(
        decision === 'approved'
          ? `Bukti ${item.id} berhasil DISETUJUI (status: approved) dan tombol pembayaran / GO ONLINE driver otomatis terbuka.`
          : `Bukti ${item.id} berhasil DITOLAK (status: rejected) di Firestore.`
      );
      showToast('success', 'Berhasil disimpan');
    } catch (err) {
      const parsed = formatFirestoreSaveError(err);
      setPaymentActionError(parsed.userMessage);
      showToast('error', parsed.userMessage);
    } finally {
      setPaymentBusyId(null);
    }
  };

  const formatReportDateTime = (iso: string): string => {
    try {
      const dateStr = new Date(iso).toLocaleDateString('id-ID', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      });
      const timeStr = formatTimeWib(iso);
      return timeStr ? `${dateStr}, ${timeStr} WIB` : dateStr;
    } catch {
      return iso;
    }
  };

  const handleOpenDriverDetail = async (report: CustomerReport) => {
    setSelectedReportForDetail(report);
    setDriverDetail(null);
    setDetailModalOpen(true);
    if (!onLoadDriverDetail) return;
    setDetailLoading(true);
    try {
      const detail = await onLoadDriverDetail(report.driverUid, {
        driverName: report.driverName,
        driverPhone: report.driverPhone,
      });
      setDriverDetail(detail);
    } catch {
      setDriverDetail(null);
    } finally {
      setDetailLoading(false);
    }
  };

  const handleExecuteBlockOrUnblock = async () => {
    if (!confirmBlockAction) return;
    const { mode, report } = confirmBlockAction;
    setReportActionError('');
    setReportActionMessage('');
    setReportActionBusyId(report.id);

    try {
      if (mode === 'block' && onBlockDriverPermanently) {
        await onBlockDriverPermanently(report);
        setReportActionMessage(
          `Driver "${report.driverName}" telah DIBLOKIR PERMANEN di Firebase dan tidak bisa login maupun menerima orderan lagi selamanya.`
        );
      } else if (mode === 'unblock' && onUnblockDriver) {
        await onUnblockDriver(report);
        setReportActionMessage(
          `Blokir untuk driver "${report.driverName}" telah dibuka kembali dan status laporan diubah ke "belum di tindak".`
        );
      }
      setConfirmBlockAction(null);
      if (detailModalOpen && selectedReportForDetail?.id === report.id) {
        await handleOpenDriverDetail(report);
      }
    } catch {
      setReportActionError(
        'Gagal memperbarui status blokir driver di Firebase. Pastikan Anda login dengan akun Google Admin.'
      );
    } finally {
      setReportActionBusyId(null);
    }
  };

  if (!adminToken) {
    return (
      <div className="max-w-2xl mx-auto py-4 sm:py-8 space-y-4">
        {renderFirebaseAuthStatusBar()}

        <div className="max-w-md mx-auto bg-white border border-slate-200 rounded-2xl p-6 sm:p-7 shadow-xs space-y-5">
          <div className="flex flex-col items-center text-center space-y-3">
            <div className="w-14 h-14 rounded-2xl bg-teal-50 text-teal-800 border border-teal-200 flex items-center justify-center">
              <Lock className="w-7 h-7" />
            </div>
            <div>
              <h1 className="text-xl font-extrabold text-slate-900">
                {statusLoading
                  ? 'Memeriksa Keamanan...'
                  : isConfigured
                    ? 'Menu Admin Terkunci'
                    : 'Aktivasi PIN Admin Pertama Kali'}
              </h1>
              <p className="text-xs sm:text-sm text-slate-600 mt-1.5 leading-relaxed">
                {isConfigured
                  ? 'Login Firebase dulu dengan Google / Email yang sudah terverifikasi, lalu masukkan PIN Admin resmi.'
                  : 'Login Firebase dengan Google / Email terverifikasi, lalu atur PIN Admin rahasia di Firestore.'}
              </p>
            </div>
          </div>

          {!statusLoading && (
            <form
              onSubmit={isConfigured ? handleVerifyPin : handleClaimPin}
              className="space-y-4"
            >
              <div className="space-y-1.5">
                <label
                  htmlFor="admin-pin-input"
                  className="block text-sm font-semibold text-slate-800"
                >
                  {isConfigured ? 'Masukkan Password PIN Admin' : 'Buat PIN Admin'}
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="admin-pin-input"
                    type="password"
                    inputMode="numeric"
                    autoComplete="off"
                    value={pinInput}
                    onChange={(e) => setPinInput(e.target.value)}
                    placeholder="••••••••"
                    className="w-full min-h-[48px] pl-10 pr-4 py-2.5 bg-slate-50 border border-slate-200 focus:bg-white focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 rounded-xl text-base font-mono tracking-widest text-slate-900"
                  />
                </div>
              </div>

              {!isConfigured && (
                <div className="space-y-1.5">
                  <label
                    htmlFor="admin-pin-confirm"
                    className="block text-sm font-semibold text-slate-800"
                  >
                    Konfirmasi PIN Admin
                  </label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="admin-pin-confirm"
                      type="password"
                      inputMode="numeric"
                      autoComplete="off"
                      value={confirmClaimPin}
                      onChange={(e) => setConfirmClaimPin(e.target.value)}
                      placeholder="••••••••"
                      className="w-full min-h-[48px] pl-10 pr-4 py-2.5 bg-slate-50 border border-slate-200 focus:bg-white focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 rounded-xl text-base font-mono tracking-widest text-slate-900"
                    />
                  </div>
                </div>
              )}

              {authError && (
                <div className="flex items-start gap-2 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-xl p-3">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{authError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={authBusy || !firebaseUser}
                className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-60 disabled:cursor-not-allowed text-white font-bold text-sm flex items-center justify-center gap-2 transition-colors shadow-xs"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>
                  {authBusy
                    ? 'Memverifikasi...'
                    : !firebaseUser
                      ? 'Login Firebase Dulu Sebelum Buka Admin'
                      : isConfigured
                        ? 'Buka Menu Admin'
                        : 'Simpan & Kunci dengan PIN'}
                </span>
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {renderFirebaseAuthStatusBar()}

      {toast && (
        <div
          role={toast.type === 'error' ? 'alert' : 'status'}
          aria-live="polite"
          className={`fixed top-4 right-4 left-4 sm:left-auto sm:max-w-md z-[120] rounded-2xl px-4 py-3.5 shadow-xl border-2 flex items-start gap-2.5 text-xs sm:text-sm font-extrabold ${
            toast.type === 'success'
              ? 'bg-emerald-600 text-white border-emerald-400'
              : toast.type === 'error'
                ? 'bg-rose-600 text-white border-rose-400'
                : 'bg-slate-800 text-white border-slate-600'
          }`}
        >
          {toast.type === 'success' ? (
            <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
          )}
          <span className="flex-1 leading-snug">{toast.message}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Tutup notifikasi"
            className="p-0.5 rounded-lg hover:bg-white/20 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Admin Unlocked Header */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-bold text-teal-800 inline-flex items-center gap-1.5">
            <Cloud className="w-3.5 h-3.5" />
            <span>Menu Admin Terverifikasi · Cloud Firestore (rational-net-4pjks)</span>
          </p>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 mt-0.5">
            Pengaturan &amp; Data Live {config.appName}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-1">
            Seluruh data aplikasi, paket mitra driver, status driver, dan order tersimpan di Firebase Firestore project rational-net-4pjks secara realtime.
          </p>
        </div>

        <button
          type="button"
          onClick={handleLockMenu}
          className="min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0"
        >
          <LogOut className="w-4 h-4" />
          <span>Kunci Menu Admin</span>
        </button>
      </div>

      {/* Admin Menu Navigation Tabs */}
      <div className="flex flex-wrap items-center gap-2 bg-slate-200/70 p-1.5 rounded-2xl">
        <button
          type="button"
          onClick={() => setAdminMenuTab('settings')}
          className={`min-h-[44px] px-4 py-2 rounded-xl text-xs sm:text-sm font-extrabold transition-colors inline-flex items-center gap-2 ${
            adminMenuTab === 'settings'
              ? 'bg-white text-teal-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <ShieldCheck className="w-4 h-4" />
          <span>Pengaturan Aplikasi</span>
        </button>

        <button
          type="button"
          onClick={() => setAdminMenuTab('orders')}
          className={`min-h-[44px] px-4 py-2 rounded-xl text-xs sm:text-sm font-extrabold transition-colors inline-flex items-center gap-2 ${
            adminMenuTab === 'orders'
              ? 'bg-white text-teal-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <ClipboardList className="w-4 h-4" />
          <span>Kelola Order ({adminOrders.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setAdminMenuTab('drivers')}
          className={`min-h-[44px] px-4 py-2 rounded-xl text-xs sm:text-sm font-extrabold transition-colors inline-flex items-center gap-2 ${
            adminMenuTab === 'drivers'
              ? 'bg-white text-teal-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Bike className="w-4 h-4" />
          <span>Driver &amp; Paket Mitra ({adminDrivers.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setAdminMenuTab('users')}
          className={`min-h-[44px] px-4 py-2 rounded-xl text-xs sm:text-sm font-extrabold transition-colors inline-flex items-center gap-2 ${
            adminMenuTab === 'users'
              ? 'bg-white text-teal-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Users className="w-4 h-4" />
          <span>Data User &amp; Driver ({adminUsers.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setAdminMenuTab('reports')}
          className={`min-h-[44px] px-4 py-2 rounded-xl text-xs sm:text-sm font-extrabold transition-colors inline-flex items-center gap-2 ${
            adminMenuTab === 'reports'
              ? 'bg-white text-rose-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <FileWarning className="w-4 h-4" />
          <span>Laporan Customer ({customerReports.length})</span>
          {pendingReportsCount > 0 && (
            <span className="px-2 py-0.5 rounded-md bg-rose-600 text-white text-[11px] font-extrabold tabular-nums">
              {pendingReportsCount} baru
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setAdminMenuTab('payments')}
          className={`min-h-[44px] px-4 py-2 rounded-xl text-xs sm:text-sm font-extrabold transition-colors inline-flex items-center gap-2 ${
            adminMenuTab === 'payments'
              ? 'bg-white text-emerald-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <CreditCard className="w-4 h-4" />
          <span>Verifikasi Pembayaran ({adminPaymentVerifications.length})</span>
          {pendingPaymentsCount > 0 && (
            <span className="px-2 py-0.5 rounded-md bg-amber-500 text-white text-[11px] font-extrabold tabular-nums">
              {pendingPaymentsCount} pending
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setAdminMenuTab('share')}
          className={`min-h-[44px] px-4 py-2 rounded-xl text-xs sm:text-sm font-extrabold transition-colors inline-flex items-center gap-2 ${
            adminMenuTab === 'share'
              ? 'bg-white text-teal-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Share2 className="w-4 h-4" />
          <span>Bagikan Link Aplikasi</span>
        </button>
      </div>

      {adminMenuTab === 'payments' ? (
        <div className="space-y-4">
          {!isCloudAdmin && (
            <div className="bg-amber-50 border-2 border-amber-300 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <p className="text-xs sm:text-sm font-extrabold text-amber-950">
                  Akun Google Admin Utama Belum Terhubung
                </p>
                <p className="text-xs text-amber-900">
                  Hubungkan akun Google Admin utama (
                  <span className="font-mono font-bold">
                    ferrypadly764@gmail.com
                  </span>
                  ) untuk melihat dan memverifikasi bukti pembayaran driver di
                  collection <span className="font-mono">paymentVerifications</span>.
                </p>
              </div>
              {onSignInAdminGoogle && (
                <button
                  type="button"
                  onClick={() => void onSignInAdminGoogle()}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-extrabold whitespace-nowrap shrink-0"
                >
                  Hubungkan Google Admin
                </button>
              )}
            </div>
          )}

          {paymentActionMessage && (
            <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-xl p-3.5 text-xs font-bold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>{paymentActionMessage}</span>
            </div>
          )}

          {paymentActionError && (
            <div className="bg-rose-50 border border-rose-200 text-rose-900 rounded-xl p-3.5 text-xs font-bold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-700 shrink-0" />
              <span>{paymentActionError}</span>
            </div>
          )}

          <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base sm:text-lg font-extrabold text-slate-900 flex items-center gap-2">
                  <CreditCard className="w-5 h-5 text-emerald-700" />
                  <span>
                    Verifikasi Pembayaran Driver ({adminPaymentVerifications.length})
                  </span>
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  Membaca langsung collection{' '}
                  <span className="font-mono font-bold">paymentVerifications</span>{' '}
                  (field <span className="font-mono font-bold">uid</span> &amp;{' '}
                  <span className="font-mono font-bold">status</span>). Tekan{' '}
                  <span className="font-bold text-emerald-700">Setujui</span>{' '}
                  untuk mengubah ke <span className="font-bold">approved</span>{' '}
                  dan membuka tombol driver otomatis, atau{' '}
                  <span className="font-bold text-rose-700">Tolak</span> untuk
                  menolak.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 bg-slate-100 p-1 rounded-xl shrink-0">
                {(
                  [
                    {
                      id: 'pending',
                      label: `Pending (${pendingPaymentsCount})`,
                    },
                    {
                      id: 'approved',
                      label: `Disetujui (${approvedPaymentsCount})`,
                    },
                    {
                      id: 'rejected',
                      label: `Ditolak (${rejectedPaymentsCount})`,
                    },
                    {
                      id: 'all',
                      label: `Semua (${adminPaymentVerifications.length})`,
                    },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setPaymentFilterTab(tab.id)}
                    className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-extrabold transition-colors ${
                      paymentFilterTab === tab.id
                        ? 'bg-teal-700 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {(() => {
              const filteredVerifications = adminPaymentVerifications.filter(
                (item) => {
                  if (paymentFilterTab === 'pending') {
                    return item.status === 'pending';
                  }
                  if (paymentFilterTab === 'approved') {
                    return (
                      item.status === 'approved' || item.status === 'verified'
                    );
                  }
                  if (paymentFilterTab === 'rejected') {
                    return item.status === 'rejected';
                  }
                  return true;
                }
              );

              if (filteredVerifications.length === 0) {
                return (
                  <div className="bg-slate-50 border border-slate-200 rounded-2xl p-8 text-center text-xs text-slate-500">
                    {!isCloudAdmin
                      ? 'Hubungkan akun Google Admin untuk melihat seluruh data paymentVerifications.'
                      : paymentFilterTab === 'pending'
                        ? 'Belum ada bukti pembayaran driver berstatus pending.'
                        : 'Belum ada data di tab ini pada collection paymentVerifications.'}
                  </div>
                );
              }

              return (
                <div className="space-y-3">
                  {[...filteredVerifications]
                    .sort((a, b) => {
                      const rank = (s: PaymentVerificationStatus) =>
                        s === 'pending'
                          ? 0
                          : s === 'approved' || s === 'verified'
                            ? 1
                            : 2;
                      const diff = rank(a.status) - rank(b.status);
                      if (diff !== 0) return diff;
                      return (b.createdAt || b.updatedAt || '').localeCompare(
                        a.createdAt || a.updatedAt || ''
                      );
                    })
                    .map((item) => {
                      const matchedUser = adminUsers.find(
                        (u) => u.uid === item.uid
                      );
                      const matchedDriver = adminDrivers.find(
                        (d) => d.uid === item.uid
                      );
                      const payerName =
                        matchedUser?.fullName ||
                        matchedUser?.displayName ||
                        matchedDriver?.displayName ||
                        'Driver / User MUBA.JEK';
                      const proofImageUrl =
                        item.bukti_pembayaran ||
                        matchedDriver?.bukti_pembayaran ||
                        '';
                      const hasSafeProof =
                        Boolean(proofImageUrl) && isSafeImageSrc(proofImageUrl);
                      const isApprovedOrVerified =
                        item.status === 'approved' || item.status === 'verified';
                      const isDriverUnlockedInCloud = Boolean(
                        matchedDriver && isDriverMitraAccessActive(matchedDriver)
                      );
                      const isSetujuiCompleted =
                        isApprovedOrVerified && isDriverUnlockedInCloud;
                      const isRejected = item.status === 'rejected';
                      const isBusy = paymentBusyId === item.id;

                      return (
                        <article
                          key={`admin-pv-${item.id}`}
                          className={`rounded-2xl p-4 border-2 flex flex-col lg:flex-row gap-4 ${
                            item.status === 'pending'
                              ? 'bg-amber-50/40 border-amber-300'
                              : isApprovedOrVerified
                                ? 'bg-emerald-50/40 border-emerald-200'
                                : 'bg-rose-50/40 border-rose-200'
                          }`}
                        >
                          {/* Foto Bukti Pembayaran */}
                          <div className="shrink-0 flex flex-col items-center gap-2">
                            {hasSafeProof ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setPreviewPaymentProof({
                                    item,
                                    imageUrl: proofImageUrl,
                                  })
                                }
                                className="group relative w-28 h-28 sm:w-32 sm:h-32 rounded-2xl overflow-hidden border-2 border-teal-300 bg-white shadow-xs shrink-0"
                                title="Klik untuk perbesar foto bukti transfer"
                              >
                                <img
                                  src={proofImageUrl}
                                  alt={`Bukti pembayaran ${payerName}`}
                                  className="w-full h-full object-cover"
                                />
                                <span className="absolute inset-x-0 bottom-0 bg-slate-900/75 text-white text-[10px] font-bold py-0.5 text-center">
                                  Perbesar Bukti
                                </span>
                              </button>
                            ) : (
                              <div className="w-28 h-28 sm:w-32 sm:h-32 rounded-2xl border border-slate-200 bg-white flex flex-col items-center justify-center text-slate-400 shrink-0 text-center px-2">
                                <CreditCard className="w-7 h-7" />
                                <span className="text-[10px] font-bold mt-1">
                                  Tanpa Foto Bukti
                                </span>
                              </div>
                            )}
                          </div>

                          {/* Detail Pembayaran & Tombol Setujui / Tolak */}
                          <div className="flex-1 min-w-0 space-y-3">
                            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200/80 pb-2.5">
                              <div className="min-w-0 space-y-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <h3 className="text-sm sm:text-base font-extrabold text-slate-900">
                                    {payerName}
                                  </h3>
                                  <span
                                    className={`px-2.5 py-0.5 rounded-md text-[10px] font-extrabold uppercase ${
                                      isApprovedOrVerified
                                        ? 'bg-emerald-600 text-white'
                                        : isRejected
                                          ? 'bg-rose-600 text-white'
                                          : 'bg-amber-500 text-white'
                                    }`}
                                  >
                                    STATUS: {item.status}
                                  </span>
                                </div>
                                <p className="text-[11px] text-slate-500 font-mono break-all">
                                  ID: {item.id} · UID: {item.uid}
                                </p>
                              </div>

                              {/* Tombol Manual Admin: Setujui / Tolak */}
                              <div className="flex flex-wrap items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  disabled={
                                    isBusy || !isCloudAdmin || isSetujuiCompleted
                                  }
                                  onClick={() =>
                                    void handleReviewVerification(item, 'approved')
                                  }
                                  className={`min-h-[40px] px-4 py-2 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors shadow-xs ${
                                    isSetujuiCompleted
                                      ? 'bg-emerald-100 text-emerald-800 border border-emerald-300 cursor-default'
                                      : 'bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50 disabled:cursor-not-allowed'
                                  }`}
                                >
                                  <CheckCircle2 className="w-4 h-4" />
                                  <span>
                                    {isBusy
                                      ? 'Memproses...'
                                      : isSetujuiCompleted
                                        ? 'Sudah Disetujui'
                                        : 'Setujui'}
                                  </span>
                                </button>

                                <button
                                  type="button"
                                  disabled={
                                    isBusy || !isCloudAdmin || isRejected
                                  }
                                  onClick={() =>
                                    void handleReviewVerification(item, 'rejected')
                                  }
                                  className={`min-h-[40px] px-4 py-2 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors shadow-xs ${
                                    isRejected
                                      ? 'bg-rose-100 text-rose-800 border border-rose-300 cursor-default'
                                      : 'bg-rose-600 hover:bg-rose-700 text-white disabled:opacity-50 disabled:cursor-not-allowed'
                                  }`}
                                >
                                  <Ban className="w-4 h-4" />
                                  <span>
                                    {isBusy
                                      ? 'Memproses...'
                                      : isRejected
                                        ? 'Sudah Ditolak'
                                        : 'Tolak'}
                                  </span>
                                </button>
                              </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
                              <div className="bg-white rounded-xl p-2.5 border border-slate-200">
                                <p className="text-[10px] font-bold text-slate-500">
                                  NOMINAL PEMBAYARAN
                                </p>
                                <p className="font-extrabold text-emerald-800 mt-0.5 text-sm">
                                  {formatRupiah(item.expectedAmount)}
                                </p>
                                <p className="text-[10px] text-slate-500 mt-0.5">
                                  Metode: {item.paymentMethod || '-'}
                                </p>
                              </div>

                              <div className="bg-white rounded-xl p-2.5 border border-slate-200">
                                <p className="text-[10px] font-bold text-slate-500">
                                  TANGGAL, BULAN, TAHUN BUKTI
                                </p>
                                <p className="font-bold text-slate-900 mt-0.5">
                                  {formatPaymentDateFull(item)}
                                </p>
                              </div>

                              <div className="bg-white rounded-xl p-2.5 border border-slate-200">
                                <p className="text-[10px] font-bold text-slate-500">
                                  STATUS SAAT INI
                                </p>
                                <p className="font-extrabold text-slate-900 mt-0.5 uppercase">
                                  {item.status}
                                </p>
                              </div>

                              <div className="bg-white rounded-xl p-2.5 border border-slate-200">
                                <p className="text-[10px] font-bold text-slate-500">
                                  NOMOR DANA ADMIN TUJUAN
                                </p>
                                <p className="font-extrabold text-teal-900 mt-0.5 font-mono">
                                  {config.adminDanaNumber || '-'}
                                </p>
                              </div>

                              <div className="bg-white rounded-xl p-2.5 border border-slate-200">
                                <p className="text-[10px] font-bold text-slate-500">
                                  NOMOR REKENING BRI ADMIN TUJUAN
                                </p>
                                <p className="font-extrabold text-teal-900 mt-0.5 font-mono">
                                  {config.adminBriBankName || 'BRI'} ·{' '}
                                  {config.adminBriAccountNumber || '-'}
                                </p>
                              </div>

                              <div className="bg-white rounded-xl p-2.5 border border-slate-200">
                                <p className="text-[10px] font-bold text-slate-500">
                                  WAKTU UPLOAD / UPDATE
                                </p>
                                <p className="font-semibold text-slate-700 mt-0.5">
                                  {item.updatedAt
                                    ? formatReportDateTime(item.updatedAt)
                                    : item.createdAt
                                      ? formatReportDateTime(item.createdAt)
                                      : '-'}
                                </p>
                              </div>
                            </div>

                            {item.reason && (
                              <div className="bg-white rounded-xl p-2.5 border border-slate-200 text-xs">
                                <p className="text-[10px] font-bold text-slate-500">
                                  CATATAN SISTEM / AI / ADMIN
                                </p>
                                <p className="font-medium text-slate-800 mt-0.5 leading-relaxed">
                                  {item.reason}
                                </p>
                              </div>
                            )}
                          </div>
                        </article>
                      );
                    })}
                </div>
              );
            })()}
          </section>
        </div>
      ) : adminMenuTab === 'share' ? (
        <AdminShareLinksTab
          config={config}
          shareLinks={shareLinks}
          isCloudAdmin={isCloudAdmin}
          onSignInAdminGoogle={onSignInAdminGoogle}
          onCreateShareLink={onCreateShareLink}
          onDeleteShareLink={onDeleteShareLink}
        />
      ) : adminMenuTab === 'users' ? (
        <div className="space-y-4">
          {!isCloudAdmin && (
            <div className="bg-amber-50 border-2 border-amber-300 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <p className="text-xs sm:text-sm font-extrabold text-amber-950">
                  Akun Google Admin Utama Belum Terhubung
                </p>
                <p className="text-xs text-amber-900">
                  Hubungkan akun Google Admin utama (<span className="font-mono font-bold">ferrypadly764@gmail.com</span>) untuk melihat seluruh data pendaftar (Customer &amp; Driver) secara realtime dari Firestore.
                </p>
              </div>
              {onSignInAdminGoogle && (
                <button
                  type="button"
                  onClick={() => void onSignInAdminGoogle()}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-extrabold whitespace-nowrap shrink-0"
                >
                  Hubungkan Google Admin
                </button>
              )}
            </div>
          )}

          <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base sm:text-lg font-extrabold text-slate-900 flex items-center gap-2">
                  <Users className="w-5 h-5 text-teal-700" />
                  <span>
                    Database User &amp; Driver Terdaftar ({adminUsers.length})
                  </span>
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  Setiap user/driver yang baru daftar langsung masuk realtime ke sini untuk pengecekan nama, alamat/TTL, email, No. HP, plat motor, dan foto selfie wajah.
                </p>
              </div>
              <div className="flex items-center gap-2 text-xs font-bold shrink-0">
                <span className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900">
                  Driver: {adminUsers.filter((u) => u.role === 'driver').length}
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-teal-50 border border-teal-200 text-teal-900">
                  Customer: {adminUsers.filter((u) => u.role === 'customer').length}
                </span>
              </div>
            </div>

            {/* Search & Role Filter */}
            <div className="flex flex-col md:flex-row gap-2.5">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={userSearchQuery}
                  onChange={(e) => setUserSearchQuery(e.target.value)}
                  placeholder="Cari nama, alamat / tempat tgl lahir, email, No. HP, atau nomor plat motor..."
                  className="w-full min-h-[44px] pl-10 pr-9 rounded-xl border border-slate-300 text-xs sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
                {userSearchQuery && (
                  <button
                    type="button"
                    aria-label="Hapus pencarian"
                    onClick={() => setUserSearchQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-xl shrink-0">
                {(
                  [
                    { id: 'all', label: 'Semua' },
                    { id: 'driver', label: 'Driver' },
                    { id: 'customer', label: 'Customer' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setUserRoleFilter(item.id)}
                    className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-extrabold transition-colors ${
                      userRoleFilter === item.id
                        ? 'bg-white text-teal-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {(() => {
              const q = userSearchQuery.trim().toLowerCase();
              const filteredUsers = adminUsers.filter((u) => {
                if (userRoleFilter !== 'all' && u.role !== userRoleFilter) {
                  return false;
                }
                if (!q) return true;
                const haystack = [
                  u.fullName,
                  u.displayName,
                  u.birthPlaceDate,
                  u.address || '',
                  u.email,
                  u.phone,
                  u.plateNumber,
                  u.motorName,
                  u.motorColor,
                  u.role,
                  u.statusUser,
                ]
                  .join(' ')
                  .toLowerCase();
                return haystack.includes(q);
              });

              if (filteredUsers.length === 0) {
                return (
                  <div className="bg-slate-50 border border-slate-200 rounded-2xl p-8 text-center text-xs text-slate-500">
                    {adminUsers.length === 0
                      ? isCloudAdmin
                        ? 'Belum ada data user/driver yang terdaftar di Firestore (/users).'
                        : 'Hubungkan akun Google Admin untuk melihat seluruh data pendaftar.'
                      : 'Tidak ada data user/driver yang cocok dengan kata kunci pencarian Anda.'}
                  </div>
                );
              }

              return (
                <div className="space-y-3">
                  {filteredUsers.map((usr) => {
                    const hasSafeSelfie =
                      usr.selfiePhotoUrl && isSafeImageSrc(usr.selfiePhotoUrl);
                    return (
                      <article
                        key={`admin-user-${usr.uid}`}
                        className={`rounded-2xl p-4 border-2 flex flex-col lg:flex-row gap-4 ${
                          usr.isBlocked
                            ? 'bg-rose-50/70 border-rose-300'
                            : usr.role === 'driver'
                              ? 'bg-emerald-50/40 border-emerald-200'
                              : 'bg-slate-50 border-slate-200'
                        }`}
                      >
                        {/* Foto Selfie Wajah & Foto Kendaraan */}
                        <div className="shrink-0 flex flex-row lg:flex-col items-center gap-3">
                          {hasSafeSelfie ? (
                            <button
                              type="button"
                              onClick={() => setPreviewSelfieUser(usr)}
                              className="group relative w-20 h-20 sm:w-24 sm:h-24 rounded-2xl overflow-hidden border-2 border-teal-300 bg-white shadow-xs shrink-0"
                              title="Klik untuk perbesar foto selfie wajah"
                            >
                              <img
                                src={usr.selfiePhotoUrl}
                                alt={`Selfie ${usr.fullName}`}
                                className="w-full h-full object-cover"
                              />
                              <span className="absolute inset-x-0 bottom-0 bg-slate-900/75 text-white text-[9px] font-bold py-0.5 text-center">
                                Perbesar
                              </span>
                            </button>
                          ) : (
                            <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-2xl border border-slate-200 bg-white flex flex-col items-center justify-center text-slate-400 shrink-0">
                              <User className="w-7 h-7" />
                              <span className="text-[9px] font-bold mt-1">
                                Tanpa Foto
                              </span>
                            </div>
                          )}

                          {usr.vehiclePhotoUrl &&
                            isSafeImageSrc(usr.vehiclePhotoUrl) && (
                              <a
                                href={usr.vehiclePhotoUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="group relative w-20 h-16 sm:w-24 sm:h-16 rounded-xl overflow-hidden border border-emerald-300 bg-white shadow-xs shrink-0 block"
                                title="Lihat foto kendaraan driver"
                              >
                                <img
                                  src={usr.vehiclePhotoUrl}
                                  alt={`Kendaraan ${usr.fullName}`}
                                  className="w-full h-full object-cover"
                                />
                                <span className="absolute inset-x-0 bottom-0 bg-emerald-900/75 text-white text-[9px] font-bold py-0.5 text-center">
                                  Kendaraan
                                </span>
                              </a>
                            )}
                        </div>

                        {/* Complete Identity & Vehicle Grid */}
                        <div className="flex-1 min-w-0 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 pb-2">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <h3 className="text-sm sm:text-base font-extrabold text-slate-900">
                                  {usr.fullName}
                                </h3>
                                <span
                                  className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase ${
                                    usr.role === 'driver'
                                      ? 'bg-emerald-600 text-white'
                                      : 'bg-teal-700 text-white'
                                  }`}
                                >
                                  ROLE: {usr.role}
                                </span>
                                <span
                                  className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase ${
                                    usr.isBlocked
                                      ? 'bg-rose-600 text-white'
                                      : 'bg-white border border-slate-300 text-slate-800'
                                  }`}
                                >
                                  STATUS USER:{' '}
                                  {usr.isBlocked
                                    ? 'DIBLOKIR'
                                    : usr.statusUser || usr.role}
                                </span>
                              </div>
                              <p className="text-[11px] text-slate-500 mt-0.5 font-mono">
                                Nama User: {usr.displayName} · UID: {usr.uid}
                              </p>
                            </div>
                            <span className="text-[11px] font-bold text-slate-600 bg-white border border-slate-200 px-2.5 py-1 rounded-lg">
                              Daftar: {formatReportDateTime(usr.registeredAt)}
                            </span>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
                            <div className="bg-white rounded-xl p-2.5 border border-slate-200">
                              <p className="text-[10px] font-bold text-slate-500">
                                TEMPAT / TANGGAL LAHIR
                              </p>
                              <p className="font-bold text-slate-900 mt-0.5">
                                {usr.birthPlaceDate || '-'}
                              </p>
                            </div>
                            <div className="bg-white rounded-xl p-2.5 border border-slate-200">
                              <p className="text-[10px] font-bold text-slate-500">
                                NO. HP AKTIF
                              </p>
                              <p className="font-extrabold text-slate-900 mt-0.5 font-mono">
                                {usr.phone || '-'}
                              </p>
                            </div>
                            <div className="bg-white rounded-xl p-2.5 border border-slate-200">
                              <p className="text-[10px] font-bold text-slate-500">
                                EMAIL
                              </p>
                              <p className="font-bold text-slate-900 mt-0.5 break-all">
                                {usr.email || '-'}
                              </p>
                            </div>
                            <div className="bg-white rounded-xl p-2.5 border border-slate-200">
                              <p className="text-[10px] font-bold text-slate-500">
                                NOMOR PLAT MOTOR
                              </p>
                              <p className="font-extrabold text-teal-900 mt-0.5 font-mono">
                                {usr.plateNumber || '-'}
                              </p>
                            </div>
                            <div className="bg-white rounded-xl p-2.5 border border-slate-200">
                              <p className="text-[10px] font-bold text-slate-500">
                                NAMA MOTOR
                              </p>
                              <p className="font-bold text-slate-900 mt-0.5">
                                {usr.motorName || '-'}
                              </p>
                            </div>
                            <div className="bg-white rounded-xl p-2.5 border border-slate-200">
                              <p className="text-[10px] font-bold text-slate-500">
                                WARNA MOTOR
                              </p>
                              <p className="font-bold text-slate-900 mt-0.5">
                                {usr.motorColor || '-'}
                              </p>
                            </div>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              );
            })()}
          </section>
        </div>
      ) : adminMenuTab === 'drivers' ? (
        <div className="space-y-5">
          {!isCloudAdmin && (
            <div className="bg-amber-50 border-2 border-amber-300 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <p className="text-xs sm:text-sm font-extrabold text-amber-950">
                  Akun Google Admin Utama Belum Terhubung
                </p>
                <p className="text-xs text-amber-900">
                  Hubungkan akun Google Admin utama (<span className="font-mono font-bold">ferrypadly764@gmail.com</span>) untuk melihat seluruh driver, paket hemat aktif, dan riwayat pembelian paket di Firestore.
                </p>
              </div>
              {onSignInAdminGoogle && (
                <button
                  type="button"
                  onClick={() => void onSignInAdminGoogle()}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-extrabold whitespace-nowrap shrink-0"
                >
                  Hubungkan Google Admin
                </button>
              )}
            </div>
          )}

          {driverDirectMessage && (
            <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-xl p-3.5 text-xs font-bold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>{driverDirectMessage}</span>
            </div>
          )}

          {driverDirectError && (
            <div className="bg-rose-50 border border-rose-200 text-rose-900 rounded-xl p-3.5 text-xs font-bold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-700 shrink-0" />
              <span>{driverDirectError}</span>
            </div>
          )}

          {/* Katalog Paket Mitra Firestore (/driverPackages) */}
          <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base sm:text-lg font-extrabold text-slate-900 flex items-center gap-2">
                  <PackageCheck className="w-5 h-5 text-teal-700" />
                  <span>Katalog Paket Mitra di Firestore (/driverPackages)</span>
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  Paket MINI, Paket HEMAT, dan Paket JUARA tersimpan langsung di koleksi Firestore rational-net-4pjks.
                </p>
              </div>
              {onSaveDriverPackage && (
                <button
                  type="button"
                  disabled={!isCloudAdmin || packageSyncBusy}
                  onClick={async () => {
                    if (packageSyncBusy) return;
                    setDriverDirectError('');
                    setDriverDirectMessage('');
                    setPackageSyncBusy(true);
                    try {
                      await withFirestoreTimeout(
                        (async () => {
                          for (const pkg of DRIVER_MITRA_PACKAGES) {
                            await onSaveDriverPackage(pkg);
                          }
                        })(),
                        FIRESTORE_SAVE_TIMEOUT_MS
                      );
                      setDriverDirectMessage(
                        'Katalog Paket MINI, HEMAT, dan JUARA berhasil disinkronkan ke Firestore (/driverPackages).'
                      );
                      showToast('success', 'Berhasil disimpan');
                    } catch (err) {
                      const parsed = formatFirestoreSaveError(err);
                      setDriverDirectError(parsed.userMessage);
                      showToast('error', parsed.userMessage);
                    } finally {
                      setPackageSyncBusy(false);
                    }
                  }}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shrink-0"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>
                    {packageSyncBusy
                      ? 'Menyimpan...'
                      : 'Sinkronkan Katalog ke Firestore'}
                  </span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {driverPackages.map((pkg) => (
                <div
                  key={`admin-pkg-${pkg.id}`}
                  className="rounded-2xl bg-slate-50 border border-slate-200 p-4 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-extrabold text-slate-900">
                      {pkg.title}
                    </p>
                    <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-900 text-[10px] font-extrabold">
                      {pkg.active !== false ? 'AKTIF' : 'NONAKTIF'}
                    </span>
                  </div>
                  <p className="text-xs font-extrabold text-teal-800">
                    {formatRupiah(pkg.price)} · {pkg.durationLabel}
                  </p>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    {pkg.description}
                  </p>
                </div>
              ))}
            </div>
          </section>

          {/* Daftar Akun Driver Firestore (/drivers) */}
          <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 shadow-xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base sm:text-lg font-extrabold text-slate-900 flex items-center gap-2">
                  <Bike className="w-5 h-5 text-teal-700" />
                  <span>Akun Driver Terdaftar di Firestore ({adminDrivers.length})</span>
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  Pantau status Online, paket Mitra aktif, GPS live, dan kelola blokir akun driver secara realtime.
                </p>
              </div>
              <span className="px-3 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-900">
                Online: {adminDrivers.filter((d) => d.isOnline).length} · Paket Aktif:{' '}
                {adminDrivers.filter((d) => isDriverMitraAccessActive(d)).length}
              </span>
            </div>

            {adminDrivers.length === 0 ? (
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-8 text-center text-xs text-slate-500">
                {isCloudAdmin
                  ? 'Belum ada akun driver tersimpan di Firestore (/drivers).'
                  : 'Hubungkan akun Google Admin untuk melihat daftar driver Firestore.'}
              </div>
            ) : (
              <div className="space-y-3">
                {adminDrivers.map((drv) => {
                  const mitraAktif = isDriverMitraAccessActive(drv);
                  const isBusy = driverDirectBusyUid === drv.uid;
                  const pkgLabel =
                    drv.mitraPackageType === 'go_order_admin'
                      ? 'GO ORDER ADMIN'
                      : drv.mitraPackageType === 'paket_mini'
                        ? 'Paket MINI'
                        : drv.mitraPackageType === 'paket_hemat'
                          ? 'Paket HEMAT'
                          : drv.mitraPackageType === 'paket_juara'
                            ? 'Paket JUARA'
                            : 'Belum Beli Paket';

                  return (
                    <article
                      key={`admin-drv-${drv.uid}`}
                      className={`rounded-2xl p-4 border-2 flex flex-col md:flex-row md:items-center justify-between gap-4 ${
                        drv.isBlocked
                          ? 'bg-rose-50/60 border-rose-200'
                          : drv.isOnline
                            ? 'bg-emerald-50/50 border-emerald-200'
                            : 'bg-slate-50 border-slate-200'
                      }`}
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-extrabold text-slate-900">
                            {drv.displayName}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-md text-[11px] font-extrabold ${
                              drv.isBlocked
                                ? 'bg-rose-600 text-white'
                                : drv.isOnline
                                  ? 'bg-emerald-600 text-white'
                                  : 'bg-slate-200 text-slate-700'
                            }`}
                          >
                            {drv.isBlocked
                              ? 'DIBLOKIR PERMANEN'
                              : drv.isOnline
                                ? 'GO ONLINE'
                                : 'OFFLINE'}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-md text-[11px] font-extrabold ${
                              mitraAktif
                                ? 'bg-teal-700 text-white'
                                : 'bg-amber-100 text-amber-950 border border-amber-300'
                            }`}
                          >
                            {pkgLabel} ({mitraAktif ? 'Terbuka' : 'Terkunci'})
                          </span>
                        </div>

                        <p className="text-xs text-slate-700 font-mono">
                          HP: {drv.phone || '-'} · UID: {drv.uid}
                        </p>

                        <p className="text-[11px] text-slate-600">
                          {drv.mitraPackageExpiresAt
                            ? `Berakhir: ${formatReportDateTime(drv.mitraPackageExpiresAt)} · `
                            : ''}
                          {drv.driverLat !== undefined && drv.driverLng !== undefined
                            ? `GPS: ${drv.driverLat.toFixed(5)}, ${drv.driverLng.toFixed(5)}`
                            : 'GPS belum tercatat'}
                        </p>

                        {drv.bukti_pembayaran &&
                          isSafeImageSrc(drv.bukti_pembayaran) && (
                            <div className="pt-1">
                              <a
                                href={drv.bukti_pembayaran}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-[11px] font-bold text-teal-800 hover:underline"
                              >
                                <ExternalLink className="w-3 h-3" />
                                <span>Lihat Bukti Pembayaran (Cloudinary)</span>
                              </a>
                            </div>
                          )}
                      </div>

                      {onToggleDirectDriverBlock && (
                        <div className="shrink-0">
                          <button
                            type="button"
                            disabled={!isCloudAdmin || isBusy}
                            onClick={async () => {
                              setDriverDirectError('');
                              setDriverDirectMessage('');
                              setDriverDirectBusyUid(drv.uid);
                              try {
                                await onToggleDirectDriverBlock(drv.uid, {
                                  block: !drv.isBlocked,
                                  driverName: drv.displayName,
                                });
                                setDriverDirectMessage(
                                  !drv.isBlocked
                                    ? `Driver ${drv.displayName} berhasil DIBLOKIR PERMANEN di Firestore.`
                                    : `Blokir driver ${drv.displayName} berhasil dibuka kembali.`
                                );
                              } catch {
                                setDriverDirectError(
                                  `Gagal memperbarui status driver ${drv.displayName}.`
                                );
                              } finally {
                                setDriverDirectBusyUid(null);
                              }
                            }}
                            className={`min-h-[40px] px-3.5 py-2 rounded-xl text-white text-xs font-extrabold inline-flex items-center gap-1.5 ${
                              drv.isBlocked
                                ? 'bg-emerald-700 hover:bg-emerald-800'
                                : 'bg-rose-600 hover:bg-rose-700'
                            }`}
                          >
                            {drv.isBlocked ? (
                              <>
                                <Unlock className="w-3.5 h-3.5" />
                                <span>{isBusy ? 'Memproses...' : 'Buka Blokir'}</span>
                              </>
                            ) : (
                              <>
                                <Ban className="w-3.5 h-3.5" />
                                <span>{isBusy ? 'Memproses...' : 'Blokir Permanen'}</span>
                              </>
                            )}
                          </button>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          {/* Riwayat Pembelian Paket & GO ORDER di Firestore (/driverPackageOrders) */}
          <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 shadow-xs space-y-4">
            <div className="border-b border-slate-100 pb-3">
              <h2 className="text-base sm:text-lg font-extrabold text-slate-900">
                Riwayat Aktivasi Paket Hemat &amp; GO ORDER di Firestore ({adminPackageOrders.length})
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                Setiap pembelian paket MINI/HEMAT/JUARA dan aktivasi GO ORDER Admin tercatat permanen di koleksi /driverPackageOrders.
              </p>
            </div>

            {adminPackageOrders.length === 0 ? (
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-6 text-center text-xs text-slate-500">
                Belum ada transaksi pembelian paket atau aktivasi GO ORDER yang tercatat di Firestore.
              </div>
            ) : (
              <div className="flex flex-col gap-2.5 max-h-[380px] overflow-y-auto pr-1">
                {adminPackageOrders.map((rec) => (
                  <div
                    key={`pkg-ord-${rec.id}`}
                    className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div className="space-y-0.5">
                      <p className="font-extrabold text-slate-900">
                        {rec.driverName} · {rec.packageTitle}
                      </p>
                      <p className="text-slate-600">
                        Metode: {rec.paymentMethod} · {rec.durationLabel} · Aktif sejak{' '}
                        {formatReportDateTime(rec.purchasedAt)}
                      </p>
                      {rec.bukti_pembayaran &&
                        isSafeImageSrc(rec.bukti_pembayaran) && (
                          <a
                            href={rec.bukti_pembayaran}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] font-bold text-teal-800 hover:underline"
                          >
                            <ExternalLink className="w-3 h-3" />
                            <span>Lihat Bukti Pembayaran</span>
                          </a>
                        )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono font-extrabold text-teal-900">
                        {rec.price > 0 ? formatRupiah(rec.price) : 'GRATIS ADMIN'}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold ${
                          rec.status === 'active'
                            ? 'bg-emerald-600 text-white'
                            : 'bg-slate-200 text-slate-700'
                        }`}
                      >
                        {rec.status.toUpperCase()}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      ) : adminMenuTab === 'orders' ? (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base sm:text-lg font-extrabold text-slate-900">
                  Kelola Order &amp; Hapus Order Tes (Firebase Realtime)
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  Aturan Launching Nasional aktif: Order status mencari driver &gt; 15 menit otomatis batal, order diterima driver &gt; 3 jam otomatis selesai &amp; masuk riwayat.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={!isCloudAdmin || testDeleteBusy}
                  onClick={async () => {
                    if (!onDeleteTestOrders) return;
                    setOrderActionError('');
                    setOrderActionMessage('');
                    setTestDeleteBusy(true);
                    try {
                      const res = await onDeleteTestOrders(['MJ-1119', 'MJ-8691']);
                      if (res.deletedCount > 0) {
                        setOrderActionMessage(
                          `Berhasil menghapus ${res.deletedCount} data order tes (${res.matchedCodes.join(', ') || 'MJ-1119, MJ-8691'}) secara permanen dari Firebase!`
                        );
                      } else {
                        setOrderActionMessage(
                          'Order tes MJ-1119 & MJ-8691 sudah bersih / tidak ditemukan di Firebase.'
                        );
                      }
                    } catch {
                      setOrderActionError(
                        'Gagal menghapus order tes dari Firebase. Pastikan Anda login dengan Google Admin utama (ferrypadly764@gmail.com).'
                      );
                    } finally {
                      setTestDeleteBusy(false);
                    }
                  }}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-xs font-extrabold inline-flex items-center gap-2 shadow-xs transition-colors"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>
                    {testDeleteBusy
                      ? 'Menghapus Order Tes...'
                      : 'Hapus Order Tes (MJ-1119 & MJ-8691)'}
                  </span>
                </button>

                {onRunAutoCleanup && (
                  <button
                    type="button"
                    disabled={!isCloudAdmin || testDeleteBusy}
                    onClick={async () => {
                      setOrderActionError('');
                      setOrderActionMessage('');
                      setTestDeleteBusy(true);
                      try {
                        const updated = await onRunAutoCleanup();
                        setOrderActionMessage(
                          updated > 0
                            ? `${updated} order kadaluarsa (>15 menit menunggu / >3 jam aktif) berhasil dipindahkan otomatis ke riwayat.`
                            : 'Semua order aktif masih dalam batas waktu (<15 menit menunggu / <3 jam perjalanan).'
                        );
                      } catch {
                        setOrderActionError(
                          'Gagal menjalankan pembersihan otomatis order kadaluarsa.'
                        );
                      } finally {
                        setTestDeleteBusy(false);
                      }
                    }}
                    className="min-h-[44px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-extrabold inline-flex items-center gap-2 shadow-xs transition-colors"
                  >
                    <RefreshCw className="w-4 h-4" />
                    <span>Bersihkan Order Kadaluarsa</span>
                  </button>
                )}
              </div>
            </div>

            {!isCloudAdmin && (
              <div className="bg-amber-50 border-2 border-amber-300 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-xs sm:text-sm font-extrabold text-amber-950">
                    Akun Google Admin Utama Belum Terhubung
                  </p>
                  <p className="text-xs text-amber-900">
                    Hubungkan akun Google Admin utama (<span className="font-mono font-bold">ferrypadly764@gmail.com</span>) agar bisa menghapus order tes MJ-1119 &amp; MJ-8691 langsung dari Firebase Firestore.
                  </p>
                </div>
                {onSignInAdminGoogle && (
                  <button
                    type="button"
                    onClick={() => void onSignInAdminGoogle()}
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-extrabold whitespace-nowrap shrink-0"
                  >
                    Hubungkan Google Admin
                  </button>
                )}
              </div>
            )}

            {orderActionMessage && (
              <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-xl p-3.5 text-xs font-bold flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>{orderActionMessage}</span>
              </div>
            )}

            {orderActionError && (
              <div className="bg-rose-50 border border-rose-200 text-rose-900 rounded-xl p-3.5 text-xs font-bold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-700 shrink-0" />
                <span>{orderActionError}</span>
              </div>
            )}

            {adminOrders.length === 0 ? (
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-8 text-center space-y-2">
                <ClipboardList className="w-8 h-8 text-slate-400 mx-auto" />
                <p className="text-sm font-bold text-slate-800">
                  {isCloudAdmin
                    ? 'Belum ada data order di Firebase Firestore.'
                    : 'Hubungkan Google Admin untuk melihat semua order di Firebase.'}
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {adminOrders.map((ord) => {
                  const isTestOrder =
                    ord.orderCode === 'MJ-1119' || ord.orderCode === 'MJ-8691';
                  const waitExpired = isOrderWaitingExpired(ord);
                  const actExpired = isOrderActiveExpired(ord);
                  const isBusy = orderBusyId === ord.id;
                  return (
                    <article
                      key={ord.id}
                      className={`rounded-2xl p-4 border-2 flex flex-col md:flex-row md:items-center justify-between gap-4 ${
                        isTestOrder
                          ? 'bg-rose-50/70 border-rose-300'
                          : isWaitingOrderStatus(ord.status)
                            ? 'bg-amber-50/50 border-amber-200'
                            : isActiveOrderStatus(ord.status)
                              ? 'bg-emerald-50/50 border-emerald-200'
                              : 'bg-slate-50 border-slate-200'
                      }`}
                    >
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-extrabold text-slate-900 bg-white border border-slate-200 px-2.5 py-0.5 rounded-lg">
                            {ord.orderCode}
                          </span>
                          <span className="text-xs font-bold text-teal-800">
                            {ord.serviceType}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-md text-[11px] font-extrabold ${
                              ord.status === 'dibatalkan' || waitExpired
                                ? 'bg-rose-600 text-white'
                                : ord.status === 'selesai' || actExpired
                                  ? 'bg-emerald-600 text-white'
                                  : isActiveOrderStatus(ord.status)
                                    ? 'bg-teal-700 text-white'
                                    : 'bg-amber-200 text-amber-950'
                            }`}
                          >
                            {waitExpired
                              ? 'Kadaluarsa (>15m) -> Batal'
                              : actExpired
                                ? 'Kadaluarsa (>3j) -> Selesai'
                                : ord.status}
                          </span>
                          {isTestOrder && (
                            <span className="px-2 py-0.5 rounded-md bg-rose-100 border border-rose-300 text-rose-900 text-[11px] font-extrabold">
                              ORDER TES
                            </span>
                          )}
                          <span className="text-[11px] text-slate-500">
                            {formatReportDateTime(ord.createdAt)}
                          </span>
                        </div>

                        <p className="text-xs text-slate-800 font-semibold">
                          Customer: {ord.customerName}
                          {ord.driverName ? ` · Driver: ${ord.driverName}` : ''}
                          {' · '}
                          <span className="font-mono font-bold">
                            {formatRupiah(ord.fareAmount + (ord.foodTotalAmount || 0))}
                          </span>{' '}
                          ({ord.distanceKm} km)
                        </p>
                        <p className="text-xs text-slate-600">
                          {ord.pickupAddress} → {ord.destinationAddress}
                        </p>
                        {ord.cancelReason && (
                          <p className="text-[11px] text-rose-700 font-semibold">
                            Alasan: {ord.cancelReason}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={!isCloudAdmin || isBusy || !onDeleteOrder}
                          onClick={async () => {
                            if (!onDeleteOrder) return;
                            setOrderActionError('');
                            setOrderActionMessage('');
                            setOrderBusyId(ord.id);
                            try {
                              await onDeleteOrder(ord.id, ord.measurementId);
                              setOrderActionMessage(
                                `Order ${ord.orderCode} berhasil dihapus permanen dari Firebase.`
                              );
                            } catch {
                              setOrderActionError(
                                `Gagal menghapus order ${ord.orderCode} dari Firebase.`
                              );
                            } finally {
                              setOrderBusyId(null);
                            }
                          }}
                          className="min-h-[40px] px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-xs font-extrabold inline-flex items-center gap-1.5"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>
                            {isBusy ? 'Menghapus...' : 'Hapus Order'}
                          </span>
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      ) : adminMenuTab === 'reports' ? (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base sm:text-lg font-extrabold text-slate-900">
                  Menu Laporan Customer Terhadap Driver
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  Setiap laporan darurat/keluhan dari customer masuk ke daftar ini. Admin dapat meninjau detail driver, memblokir driver secara permanen di Firebase, atau membuka blokir jika salah blokir.
                </p>
              </div>
              <div className="flex items-center gap-2 text-xs font-bold shrink-0">
                <span className="px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900">
                  Belum ditindak: {pendingReportsCount}
                </span>
                <span className="px-3 py-1.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-900">
                  Sudah di BLOKIR:{' '}
                  {
                    customerReports.filter(
                      (r) => r.status === 'sudah di BLOKIR'
                    ).length
                  }
                </span>
              </div>
            </div>

            {!isCloudAdmin && (
              <div className="bg-amber-50 border-2 border-amber-300 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-xs sm:text-sm font-extrabold text-amber-950">
                    Akun Google Admin Utama Belum Terhubung
                  </p>
                  <p className="text-xs text-amber-900">
                    Hubungkan akun Google Admin utama (<span className="font-mono font-bold">ferrypadly764@gmail.com</span>) untuk memuat daftar laporan customer &amp; menjalankan blokir permanen di Firebase Firestore.
                  </p>
                </div>
                {onSignInAdminGoogle && (
                  <button
                    type="button"
                    onClick={() => void onSignInAdminGoogle()}
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-extrabold whitespace-nowrap shrink-0"
                  >
                    Hubungkan Google Admin
                  </button>
                )}
              </div>
            )}

            {reportActionMessage && (
              <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-xl p-3.5 text-xs font-bold flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>{reportActionMessage}</span>
              </div>
            )}

            {reportActionError && (
              <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-xl p-3.5 text-xs font-bold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-700 shrink-0" />
                <span>{reportActionError}</span>
              </div>
            )}

            {customerReports.length === 0 ? (
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-8 text-center space-y-2">
                <ShieldCheck className="w-8 h-8 text-teal-700 mx-auto" />
                <p className="text-sm font-bold text-slate-900">
                  Belum Ada Laporan Customer Masuk
                </p>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  Apabila customer menekan tombol &quot;Laporkan Driver ke Admin&quot; di halaman customer, laporan akan otomatis muncul di daftar ini secara realtime.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {customerReports.map((report) => {
                  const isBlocked = report.status === 'sudah di BLOKIR';
                  const isBusy = reportActionBusyId === report.id;

                  return (
                    <article
                      key={report.id}
                      className={`rounded-2xl p-4 sm:p-5 border-2 space-y-3 transition-all ${
                        isBlocked
                          ? 'bg-rose-50/40 border-rose-200'
                          : 'bg-white border-slate-200'
                      }`}
                    >
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2 border-b border-slate-100 pb-3">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-mono font-extrabold text-slate-900 bg-slate-100 px-2.5 py-1 rounded-lg">
                              Order: {report.orderCode}
                            </span>
                            <span className="text-slate-500 font-medium">
                              Waktu Laporan: {formatReportDateTime(report.createdAt)}
                            </span>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1 pt-1 text-xs sm:text-sm">
                            <p className="text-slate-700">
                              <span className="font-semibold text-slate-500">
                                Nama Customer:{' '}
                              </span>
                              <strong className="text-slate-900">
                                {report.customerName}
                              </strong>
                            </p>
                            <p className="text-slate-700">
                              <span className="font-semibold text-slate-500">
                                Nama Driver Dilaporkan:{' '}
                              </span>
                              <strong className="text-rose-900">
                                {report.driverName}
                              </strong>
                            </p>
                          </div>
                        </div>

                        <span
                          className={`px-3 py-1.5 rounded-xl text-xs font-extrabold whitespace-nowrap self-start border ${
                            isBlocked
                              ? 'bg-rose-600 text-white border-rose-700'
                              : 'bg-amber-100 text-amber-950 border-amber-300'
                          }`}
                        >
                          Status: {report.status}
                        </span>
                      </div>

                      <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs sm:text-sm text-slate-800 space-y-1">
                        <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wide">
                          Isi Laporan Customer
                        </p>
                        <p className="leading-relaxed whitespace-pre-wrap">
                          {report.reportContent}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
                        <button
                          type="button"
                          onClick={() => void handleOpenDriverDetail(report)}
                          className="min-h-[42px] px-4 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
                        >
                          <Eye className="w-4 h-4 text-teal-700" />
                          <span>Lihat detail driver</span>
                        </button>

                        {isBlocked ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              setConfirmBlockAction({
                                mode: 'unblock',
                                report,
                              })
                            }
                            className="min-h-[42px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs transition-colors"
                          >
                            <Unlock className="w-4 h-4" />
                            <span>
                              {isBusy ? 'Memproses...' : 'Buka Blokir'}
                            </span>
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                setConfirmBlockAction({
                                  mode: 'block',
                                  report,
                                })
                              }
                              className="min-h-[42px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs transition-colors"
                            >
                              <Ban className="w-4 h-4" />
                              <span>
                                {isBusy ? 'Memproses...' : 'BLOKIR PERMANEN'}
                              </span>
                            </button>

                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                setConfirmBlockAction({
                                  mode: 'unblock',
                                  report,
                                })
                              }
                              className="min-h-[42px] px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
                            >
                              <Unlock className="w-3.5 h-3.5" />
                              <span>Buka Blokir</span>
                            </button>
                          </>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      ) : (
        <>
          {!canSaveToFirestore && (
            <div className="bg-amber-50 border-2 border-amber-300 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <p className="text-xs sm:text-sm font-extrabold text-amber-950">
                  Login Firebase Terverifikasi Diperlukan untuk Menyimpan
                </p>
                <p className="text-xs text-amber-900 font-bold">
                  Login Firebase dulu dengan Google / Email yang sudah terverifikasi. PIN Admin saja tidak cukup untuk Simpan.
                </p>
              </div>
              {!firebaseUser && onSignInAdminGoogle && (
                <button
                  type="button"
                  onClick={() => void onSignInAdminGoogle()}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-extrabold whitespace-nowrap shrink-0"
                >
                  Login Google Admin
                </button>
              )}
            </div>
          )}

          {saveMessage && (
            <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-xl p-4 text-xs sm:text-sm font-semibold flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0" />
              <span>{saveMessage}</span>
            </div>
          )}

          {saveError && (
            <div className="bg-rose-50 border border-rose-200 text-rose-900 rounded-xl p-4 text-xs sm:text-sm font-semibold flex items-center gap-2">
              <AlertCircle className="w-5 h-5 text-rose-700 shrink-0" />
              <span>{saveError}</span>
            </div>
          )}

          <form onSubmit={handleSaveSettings} className="space-y-6">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* 1. Identitas & Logo */}
          <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
            <h2 className="text-base font-bold text-slate-900 border-b border-slate-100 pb-3">
              Identitas, Alamat Layanan &amp; Logo
            </h2>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nama Aplikasi
                </label>
                <input
                  type="text"
                  value={draft.appName}
                  onChange={(e) =>
                    setDraft((p) => ({ ...p, appName: e.target.value }))
                  }
                  className="w-full min-h-[44px] px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-900"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Wilayah / Alamat Layanan
                </label>
                <input
                  type="text"
                  value={draft.regionLabel}
                  onChange={(e) =>
                    setDraft((p) => ({ ...p, regionLabel: e.target.value }))
                  }
                  className="w-full min-h-[44px] px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-900"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Judul Layar Depan
                </label>
                <input
                  type="text"
                  value={draft.heroTitle}
                  onChange={(e) =>
                    setDraft((p) => ({ ...p, heroTitle: e.target.value }))
                  }
                  className="w-full min-h-[44px] px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-900"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Deskripsi Layar Depan
                </label>
                <textarea
                  rows={2}
                  value={draft.heroSubtitle}
                  onChange={(e) =>
                    setDraft((p) => ({ ...p, heroSubtitle: e.target.value }))
                  }
                  className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-900"
                />
              </div>

              <div className="pt-2 space-y-2">
                <label className="block text-xs font-semibold text-slate-700">
                  Foto Logo Aplikasi
                </label>
                <div className="flex items-center gap-4">
                  <img
                    src={
                      isSafeImageSrc(draft.logoUrl)
                        ? draft.logoUrl
                        : DEFAULT_LOGO_URL
                    }
                    alt="Preview Logo"
                    referrerPolicy="no-referrer"
                    className="w-16 h-16 rounded-full object-cover border border-slate-200 bg-white shrink-0"
                  />
                  <div className="flex flex-wrap gap-2">
                    <label
                      className={`min-h-[40px] px-3.5 py-2 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 ${
                        logoUploading
                          ? 'bg-slate-200 text-slate-600 border-slate-300 cursor-wait'
                          : 'bg-teal-50 hover:bg-teal-100 text-teal-900 border-teal-200 cursor-pointer'
                      }`}
                    >
                      {logoUploading ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <ImagePlus className="w-4 h-4" />
                      )}
                      <span>
                        {logoUploading ? 'Mengupload foto...' : 'Ganti Logo'}
                      </span>
                      <input
                        type="file"
                        accept="image/*"
                        disabled={logoUploading}
                        onChange={(e) => {
                          void handleUploadImage(e, 'logoUrl');
                        }}
                        className="sr-only"
                      />
                    </label>
                    <button
                      type="button"
                      disabled={logoUploading}
                      onClick={() => {
                        setLogoUploadError('');
                        setDraft((p) => ({ ...p, logoUrl: DEFAULT_LOGO_URL }));
                      }}
                      className="min-h-[40px] px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 disabled:opacity-60 text-slate-700 text-xs font-semibold"
                    >
                      Logo Asli
                    </button>
                  </div>
                </div>
                {logoUploadError && (
                  <p
                    role="alert"
                    className="text-xs font-semibold text-rose-700 flex items-center gap-1.5"
                  >
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>{logoUploadError}</span>
                  </p>
                )}
              </div>
            </div>
          </section>

          {/* 2. Harga & Biaya Layanan */}
          <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
            <h2 className="text-base font-bold text-slate-900 border-b border-slate-100 pb-3">
              Pengaturan Harga &amp; Biaya Layanan
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Tarif Dasar BIKE 0–1 km (Rp)
                </label>
                <input
                  type="number"
                  min={5000}
                  step={500}
                  value={draft.baseFare0To3Km}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      baseFare0To3Km: Math.max(5000, Number(e.target.value) || 5000),
                    }))
                  }
                  className="w-full min-h-[44px] px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm font-mono tabular-nums"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Tarif Dasar DELIVERY 0–1 km (Rp)
                </label>
                <input
                  type="number"
                  min={5000}
                  step={500}
                  value={draft.foodBaseFare0To3Km}
                  onChange={(e) => {
                    const nextVal = Math.max(5000, Number(e.target.value) || 5000);
                    setDraft((p) => ({
                      ...p,
                      foodBaseFare0To3Km: nextVal,
                      deliveryBaseFare0To3Km: nextVal,
                    }));
                  }}
                  className="w-full min-h-[44px] px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm font-mono tabular-nums"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Biaya Layanan 0–1 &amp; 1–2 km (Rp)
                </label>
                <input
                  type="number"
                  min={0}
                  step={1}
                  value={draft.serviceFee0To2Km}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      serviceFee0To2Km: Math.max(0, Math.round(Number(e.target.value) || 0)),
                    }))
                  }
                  className="w-full min-h-[44px] px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm font-mono tabular-nums"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Biaya Layanan 2–3,5 km (Rp)
                </label>
                <input
                  type="number"
                  min={0}
                  step={1}
                  value={draft.serviceFee2To3_5Km}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      serviceFee2To3_5Km: Math.max(0, Math.round(Number(e.target.value) || 0)),
                    }))
                  }
                  className="w-full min-h-[44px] px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm font-mono tabular-nums"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Biaya Layanan 3,5–5 &amp; 5–5,8 km (Rp)
                </label>
                <input
                  type="number"
                  min={0}
                  step={1}
                  value={draft.serviceFee3_5To5_8Km}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      serviceFee3_5To5_8Km: Math.max(0, Math.round(Number(e.target.value) || 0)),
                    }))
                  }
                  className="w-full min-h-[44px] px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm font-mono tabular-nums"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Biaya Layanan 5,8–12 &amp; 12–14 km (Rp)
                </label>
                <input
                  type="number"
                  min={0}
                  step={1}
                  value={draft.serviceFee5_8To14Km}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      serviceFee5_8To14Km: Math.max(0, Math.round(Number(e.target.value) || 0)),
                    }))
                  }
                  className="w-full min-h-[44px] px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm font-mono tabular-nums"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Biaya Layanan 14–15,9 &amp; 15,9–17 km (Rp)
                </label>
                <input
                  type="number"
                  min={0}
                  step={1}
                  value={draft.serviceFee14To17Km}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      serviceFee14To17Km: Math.max(0, Math.round(Number(e.target.value) || 0)),
                    }))
                  }
                  className="w-full min-h-[44px] px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm font-mono tabular-nums"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Biaya Layanan 17–18,6 km (Rp)
                </label>
                <input
                  type="number"
                  min={0}
                  step={1}
                  value={draft.serviceFee17To18_6Km}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      serviceFee17To18_6Km: Math.max(0, Math.round(Number(e.target.value) || 0)),
                    }))
                  }
                  className="w-full min-h-[44px] px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm font-mono tabular-nums"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Biaya Layanan 18,6 km keatas (Rp)
                </label>
                <input
                  type="number"
                  min={0}
                  step={1}
                  value={draft.serviceFeeAbove18_6Km}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      serviceFeeAbove18_6Km: Math.max(0, Math.round(Number(e.target.value) || 0)),
                    }))
                  }
                  className="w-full min-h-[44px] px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm font-mono tabular-nums"
                />
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    No. DANA Admin
                  </label>
                  <input
                    type="text"
                    value={draft.adminDanaNumber}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        adminDanaNumber: e.target.value,
                      }))
                    }
                    className="w-full min-h-[44px] px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Atas Nama Admin
                  </label>
                  <input
                    type="text"
                    value={draft.adminName}
                    onChange={(e) =>
                      setDraft((p) => ({ ...p, adminName: e.target.value }))
                    }
                    className="w-full min-h-[44px] px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Nama Bank (BRI)
                  </label>
                  <input
                    type="text"
                    value={draft.adminBriBankName}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        adminBriBankName: e.target.value,
                      }))
                    }
                    className="w-full min-h-[44px] px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    No. Rekening BRI Admin
                  </label>
                  <input
                    type="text"
                    value={draft.adminBriAccountNumber}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        adminBriAccountNumber: e.target.value,
                      }))
                    }
                    className="w-full min-h-[44px] px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm font-mono"
                  />
                </div>
              </div>
            </div>
          </section>
        </div>

        {/* 3. Daftar Alamat Cepat Sekayu */}
        <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
          <h2 className="text-base font-bold text-slate-900 border-b border-slate-100 pb-3">
            Daftar Alamat Jemput / Tujuan Cepat ({draft.landmarks.length})
          </h2>

          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={newLandmarkName}
              onChange={(e) => setNewLandmarkName(e.target.value)}
              placeholder="Nama Lokasi / Alamat baru di Sekayu"
              className="flex-1 min-h-[44px] px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm"
            />
            <input
              type="text"
              value={newLandmarkArea}
              onChange={(e) => setNewLandmarkArea(e.target.value)}
              placeholder="Kelurahan / Area"
              className="sm:w-44 min-h-[44px] px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm"
            />
            <button
              type="button"
              onClick={handleAddLandmark}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-teal-50 hover:bg-teal-100 text-teal-900 border border-teal-200 text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>Tambah Alamat</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {draft.landmarks.map((loc, idx) => (
              <div
                key={idx}
                className="flex items-center justify-between gap-2 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <input
                    type="text"
                    value={loc.name}
                    onChange={(e) =>
                      handleUpdateLandmark(idx, 'name', e.target.value)
                    }
                    aria-label={`Nama lokasi ${idx + 1}`}
                    className="w-full px-2 py-1 bg-white border border-slate-200 focus:border-teal-600 focus:outline-none rounded-lg font-semibold text-slate-900 text-xs"
                  />
                  <input
                    type="text"
                    value={loc.area}
                    onChange={(e) =>
                      handleUpdateLandmark(idx, 'area', e.target.value)
                    }
                    aria-label={`Area lokasi ${idx + 1}`}
                    className="w-full px-2 py-0.5 bg-white border border-slate-200 focus:border-teal-600 focus:outline-none rounded-lg text-[11px] text-slate-600"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => handleRemoveLandmark(idx)}
                  className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 shrink-0"
                  aria-label={`Hapus ${loc.name}`}
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        </section>

        {(saveMessage || saveError) && (
          <div
            role={saveError ? 'alert' : 'status'}
            className={`rounded-xl p-3.5 text-xs sm:text-sm font-semibold flex items-center gap-2 border ${
              saveError
                ? 'bg-rose-50 border-rose-200 text-rose-900'
                : 'bg-emerald-50 border-emerald-200 text-emerald-900'
            }`}
          >
            {saveError ? (
              <AlertCircle className="w-5 h-5 text-rose-700 shrink-0" />
            ) : (
              <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0" />
            )}
            <span>{saveError || saveMessage}</span>
          </div>
        )}

        {!canSaveToFirestore && (
          <div className="bg-rose-50 border border-rose-300 text-rose-900 rounded-xl p-3.5 text-xs sm:text-sm font-extrabold flex items-center gap-2">
            <AlertCircle className="w-5 h-5 text-rose-700 shrink-0" />
            <span>
              Login Firebase dulu dengan Google / Email yang sudah terverifikasi. PIN Admin saja tidak cukup untuk Simpan.
            </span>
          </div>
        )}

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
          <button
            type="button"
            disabled={isSaving || !canSaveToFirestore}
            onClick={async () => {
              if (isSaving) return;
              const activeUser = auth.currentUser;
              if (!activeUser) {
                const msg =
                  'Login Firebase dulu dengan Google / Email yang sudah terverifikasi. PIN Admin saja tidak cukup untuk Simpan.';
                setSaveError(msg);
                showToast('error', msg);
                return;
              }
              setSaveError('');
              setSaveMessage('');
              setIsSaving(true);
              try {
                await activeUser.reload().catch(() => {});
                await activeUser.getIdToken(true).catch(() => {});
                const verified = Boolean(activeUser.emailVerified);
                setFirebaseUser(auth.currentUser || activeUser);
                setFirebaseEmailVerified(verified);
                if (!verified) {
                  const msg = `Gagal Reset: Email belum terverifikasi (UID: ${activeUser.uid}, emailVerified: false).`;
                  setSaveError(msg);
                  showToast('error', msg);
                  return;
                }
                const ok = await withFirestoreTimeout(
                  Promise.resolve(onResetConfig()),
                  FIRESTORE_SAVE_TIMEOUT_MS
                );
                if (ok === false) {
                  const msg =
                    'Gagal mereset: sesi Admin tidak aktif. Buka ulang PIN Admin dan coba lagi.';
                  setSaveError(msg);
                  showToast('error', msg);
                  return;
                }
                setDraft(DEFAULT_APP_CONFIG);
                setSaveMessage('Berhasil Simpan');
                showToast('success', 'Berhasil Simpan');
              } catch (err) {
                const parsed = formatFirestoreSaveError(err);
                const cur = auth.currentUser;
                const msg = `${parsed.rawMessage || parsed.userMessage} (UID: ${cur?.uid || '-'}, emailVerified: ${String(Boolean(cur?.emailVerified))})`;
                setSaveError(msg);
                showToast('error', msg);
              } finally {
                setIsSaving(false);
              }
            }}
            className="min-h-[46px] px-4 py-2.5 rounded-xl bg-white hover:bg-slate-100 disabled:opacity-50 disabled:cursor-not-allowed text-slate-700 border border-slate-200 text-xs font-bold inline-flex items-center justify-center gap-2"
          >
            <RotateCcw className="w-4 h-4" />
            <span>Reset ke Bawaan</span>
          </button>

          <button
            type="submit"
            disabled={isSaving || !canSaveToFirestore}
            className="min-h-[48px] px-6 py-3 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold text-sm inline-flex items-center justify-center gap-2 shadow-sm"
          >
            {isSaving ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Save className="w-4 h-4" />
            )}
            <span>
              {isSaving
                ? 'Menyimpan...'
                : !canSaveToFirestore
                  ? 'Login Firebase Verified Dulu untuk Simpan'
                  : 'Simpan ke Firebase Firestore'}
            </span>
          </button>
        </div>
      </form>

      {/* 4. Ganti PIN Admin */}
      <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="border-b border-slate-100 pb-3">
          <h2 className="text-base font-bold text-slate-900">
            Ubah Password PIN Admin
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Hanya Anda yang mengetahui PIN saat ini dan login Firebase terverifikasi yang dapat mengganti PIN baru.
          </p>
        </div>

        <form
          onSubmit={handleChangePin}
          className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end"
        >
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              PIN Lama
            </label>
            <input
              type="password"
              inputMode="numeric"
              autoComplete="off"
              value={currentPin}
              onChange={(e) => setCurrentPin(e.target.value)}
              placeholder="••••••••"
              className="w-full min-h-[44px] px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm font-mono"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              PIN Baru
            </label>
            <input
              type="password"
              inputMode="numeric"
              autoComplete="off"
              value={newPin}
              onChange={(e) => setNewPin(e.target.value)}
              placeholder="••••••••"
              className="w-full min-h-[44px] px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm font-mono"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Konfirmasi PIN Baru
            </label>
            <input
              type="password"
              inputMode="numeric"
              autoComplete="off"
              value={confirmNewPin}
              onChange={(e) => setConfirmNewPin(e.target.value)}
              placeholder="••••••••"
              className="w-full min-h-[44px] px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm font-mono"
            />
          </div>

          <div className="sm:col-span-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
            <div className="text-xs">
              {pinChangeErr && (
                <span className="text-rose-700 font-semibold">
                  {pinChangeErr}
                </span>
              )}
              {pinChangeMsg && (
                <span className="text-emerald-700 font-semibold">
                  {pinChangeMsg}
                </span>
              )}
            </div>
            <button
              type="submit"
              disabled={pinChangeBusy || !canSaveToFirestore}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold whitespace-nowrap"
            >
              {pinChangeBusy ? 'Menyimpan...' : 'Perbarui PIN Admin'}
            </button>
          </div>
        </form>
      </section>
        </>
      )}

      {/* Driver Detail Modal */}
      {detailModalOpen && selectedReportForDetail && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Detail Driver Dilaporkan"
        >
          <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-5 sm:p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <User className="w-5 h-5 text-teal-700" />
                <h3 className="text-base font-extrabold text-slate-900">
                  Detail Akun Driver
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDetailModalOpen(false)}
                className="w-8 h-8 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center"
                aria-label="Tutup detail driver"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {detailLoading ? (
              <p className="text-xs text-slate-600 py-6 text-center font-semibold">
                Memuat data akun driver dari Firebase...
              </p>
            ) : (
              <div className="space-y-3 text-xs">
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 font-semibold">
                      Nama Driver
                    </span>
                    <span className="font-extrabold text-slate-900">
                      {driverDetail?.displayName ||
                        selectedReportForDetail.driverName}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 font-semibold">
                      UID Driver Firebase
                    </span>
                    <span className="font-mono text-[11px] text-slate-700 break-all">
                      {driverDetail?.uid ||
                        selectedReportForDetail.driverUid ||
                        '-'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 font-semibold inline-flex items-center gap-1">
                      <Phone className="w-3.5 h-3.5" />
                      <span>No. HP / WA</span>
                    </span>
                    <span className="font-mono font-bold text-slate-900">
                      {driverDetail?.phone ||
                        selectedReportForDetail.driverPhone ||
                        '-'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 font-semibold">
                      Status Akun Firebase
                    </span>
                    <span
                      className={`px-2.5 py-1 rounded-lg font-extrabold ${
                        driverDetail?.isBlocked
                          ? 'bg-rose-600 text-white'
                          : 'bg-emerald-100 text-emerald-900'
                      }`}
                    >
                      {driverDetail?.isBlocked
                        ? 'DIBLOKIR PERMANEN'
                        : 'Aktif'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 font-semibold">
                      Status Online Driver
                    </span>
                    <span className="font-bold text-slate-800">
                      {driverDetail?.isOnline ? 'Sedang Online' : 'Offline'}
                    </span>
                  </div>
                  {driverDetail?.driverLat !== undefined &&
                    driverDetail?.driverLng !== undefined && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-500 font-semibold inline-flex items-center gap-1">
                          <MapPin className="w-3.5 h-3.5" />
                          <span>GPS Terakhir</span>
                        </span>
                        <span className="font-mono text-[11px] text-slate-700 tabular-nums">
                          {driverDetail.driverLat.toFixed(5)},{' '}
                          {driverDetail.driverLng.toFixed(5)}
                        </span>
                      </div>
                    )}
                  {driverDetail?.blockedReason && (
                    <div className="pt-2 border-t border-slate-200">
                      <p className="text-[11px] font-bold text-rose-800">
                        Alasan Blokir Tersimpan:
                      </p>
                      <p className="text-xs text-rose-900 mt-0.5">
                        {driverDetail.blockedReason}
                      </p>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setDetailModalOpen(false)}
                    className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold"
                  >
                    Tutup
                  </button>
                  {driverDetail?.isBlocked ||
                  selectedReportForDetail.status === 'sudah di BLOKIR' ? (
                    <button
                      type="button"
                      onClick={() => {
                        setDetailModalOpen(false);
                        setConfirmBlockAction({
                          mode: 'unblock',
                          report: selectedReportForDetail,
                        });
                      }}
                      className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-extrabold inline-flex items-center gap-1.5"
                    >
                      <Unlock className="w-3.5 h-3.5" />
                      <span>Buka Blokir Driver</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setDetailModalOpen(false);
                        setConfirmBlockAction({
                          mode: 'block',
                          report: selectedReportForDetail,
                        });
                      }}
                      className="min-h-[40px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5"
                    >
                      <Ban className="w-3.5 h-3.5" />
                      <span>BLOKIR PERMANEN</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Confirmation Modal for Permanent Block / Unblock */}
      {confirmBlockAction && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Konfirmasi Blokir Driver"
        >
          <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-5 sm:p-6 shadow-xl space-y-4">
            <div className="flex items-start gap-3">
              <div
                className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${
                  confirmBlockAction.mode === 'block'
                    ? 'bg-rose-100 text-rose-700'
                    : 'bg-emerald-100 text-emerald-700'
                }`}
              >
                {confirmBlockAction.mode === 'block' ? (
                  <ShieldAlert className="w-6 h-6" />
                ) : (
                  <Unlock className="w-6 h-6" />
                )}
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-extrabold text-slate-900">
                  {confirmBlockAction.mode === 'block'
                    ? 'Apakah yakin blokir driver ini secara permanen?'
                    : 'Buka blokir akun driver ini?'}
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {confirmBlockAction.mode === 'block' ? (
                    <>
                      Jika Ya, status akun driver{' '}
                      <strong className="text-slate-900">
                        {confirmBlockAction.report.driverName}
                      </strong>{' '}
                      di Firebase diubah menjadi diblokir permanen. Driver tidak bisa Login dan tidak bisa menerima orderan lagi selamanya, serta status laporan berubah menjadi{' '}
                      <strong>sudah di BLOKIR</strong>.
                    </>
                  ) : (
                    <>
                      Akun driver{' '}
                      <strong className="text-slate-900">
                        {confirmBlockAction.report.driverName}
                      </strong>{' '}
                      akan diaktifkan kembali di Firebase untuk jaga-jaga jika sebelumnya salah blokir, dan status laporan dikembalikan ke{' '}
                      <strong>belum di tindak</strong>.
                    </>
                  )}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={reportActionBusyId !== null}
                onClick={() => setConfirmBlockAction(null)}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={reportActionBusyId !== null}
                onClick={() => void handleExecuteBlockOrUnblock()}
                className={`min-h-[42px] px-4 py-2 rounded-xl text-white text-xs font-extrabold shadow-xs ${
                  confirmBlockAction.mode === 'block'
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : 'bg-emerald-700 hover:bg-emerald-800'
                }`}
              >
                {reportActionBusyId
                  ? 'Memproses Firebase...'
                  : confirmBlockAction.mode === 'block'
                    ? 'Ya, BLOKIR PERMANEN'
                    : 'Ya, Buka Blokir'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Selfie Preview Modal for Admin */}
      {previewSelfieUser && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/75 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Foto Selfie Wajah User"
        >
          <div className="bg-white border border-slate-200 rounded-3xl max-w-md w-full p-5 shadow-xl space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-extrabold text-slate-900 truncate">
                  Foto Selfie: {previewSelfieUser.fullName}
                </h3>
                <p className="text-[11px] text-slate-500 truncate">
                  {previewSelfieUser.plateNumber || '-'} ·{' '}
                  {previewSelfieUser.phone || '-'}
                </p>
              </div>
              <button
                type="button"
                aria-label="Tutup foto"
                onClick={() => setPreviewSelfieUser(null)}
                className="w-9 h-9 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {previewSelfieUser.selfiePhotoUrl &&
              isSafeImageSrc(previewSelfieUser.selfiePhotoUrl) && (
                <img
                  src={previewSelfieUser.selfiePhotoUrl}
                  alt={previewSelfieUser.fullName}
                  className="w-full max-h-[65vh] object-contain rounded-2xl border border-slate-200 bg-slate-50"
                />
              )}
          </div>
        </div>
      )}
      {/* Payment Proof Preview Modal for Admin */}
      {previewPaymentProof && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/75 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Foto Bukti Pembayaran Driver"
        >
          <div className="bg-white border border-slate-200 rounded-3xl max-w-lg w-full p-5 shadow-xl space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-extrabold text-slate-900 truncate">
                  Bukti Pembayaran ·{' '}
                  {formatRupiah(previewPaymentProof.item.expectedAmount)}
                </h3>
                <p className="text-[11px] text-slate-500 truncate">
                  {formatPaymentDateFull(previewPaymentProof.item)} · Status:{' '}
                  {previewPaymentProof.item.status}
                </p>
              </div>
              <button
                type="button"
                aria-label="Tutup foto bukti"
                onClick={() => setPreviewPaymentProof(null)}
                className="w-9 h-9 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {previewPaymentProof.imageUrl &&
              isSafeImageSrc(previewPaymentProof.imageUrl) && (
                <img
                  src={previewPaymentProof.imageUrl}
                  alt={`Bukti ${previewPaymentProof.item.id}`}
                  className="w-full max-h-[70vh] object-contain rounded-2xl border border-slate-200 bg-slate-50"
                />
              )}
          </div>
        </div>
      )}
    </div>
  );
}
