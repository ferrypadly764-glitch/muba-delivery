import { ChangeEvent, FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  AlertCircle,
  BadgeCheck,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  KeyRound,
  Lock,
  Power,
  ShieldCheck,
  Sparkles,
  Unlock,
  UploadCloud,
  X,
} from 'lucide-react';
import {
  checkPaymentReuseInFirestore,
  completePaymentVerificationInFirestore,
  computeImageProofHash,
  DriverCloudProfile,
  DUPLICATE_PROOF_REJECTION_MESSAGE,
  normalizeTransactionKey,
  recordPaymentVerificationToFirestore,
  subscribeDriverPaymentVerifications,
} from '../services/firestoreSync';
import {
  AppConfig,
  DRIVER_MITRA_PACKAGES,
  DriverMitraPackageDefinition,
  formatTimeWib,
  isDriverMitraAccessActive,
  PaidDriverMitraPackageId,
  PaymentMethodChoice,
  PaymentVerificationRecord,
} from '../types/order';
import { uploadToCloudinary } from '../utils/cloudinary';
import {
  isDateMatchingIndonesiaToday,
  matchesAdminAccountDigits,
  PaymentOcrResult,
  runPaymentProofOcr,
} from '../utils/paymentOcr';

interface DriverMitraPackagesCardProps {
  config: AppConfig;
  firebaseUser: User | null;
  driverProfile: DriverCloudProfile | null;
  driverPackages?: DriverMitraPackageDefinition[];
  nowMs: number;
  goOrderModalOpen: boolean;
  onCloseGoOrderModal: () => void;
  onOpenGoOrderModal: () => void;
  onSignInGoogle: () => Promise<User | null>;
  onActivateDriverPackage: (payload: {
    packageId: PaidDriverMitraPackageId;
    paymentId: string;
    paymentMethod?: PaymentMethodChoice;
    packageTitle?: string;
    price?: number;
    durationLabel?: string;
    purchasedAt: string;
    expiresAt: string;
    expiresAtMs: number;
    buktiPembayaranUrl?: string;
  }) => Promise<void>;
  onActivateGoOrderAdmin: (payload: {
    activatedAt: string;
    goOrderProofSig: string;
  }) => Promise<void>;
  isDriverOnline?: boolean;
  onToggleDriverOnline?: () => void;
  onDeactivateGoOrderAdmin?: () => Promise<void>;
}

type DriverPaymentChannel = 'NO. DANA' | 'REK. BRI';

interface PackageVerifyApiResponse {
  valid?: boolean;
  errorCode?: string;
  rejectionCode?: string;
  message?: string;
  mismatchDetails?: string;
  proofHash?: string;
  packageId?: PaidDriverMitraPackageId;
  packageTitle?: string;
  packagePrice?: number;
  durationMs?: number;
  durationLabel?: string;
  purchasedAt?: string;
  expiresAt?: string;
  expiresAtMs?: number;
  paymentProofStatus?: string;
  receiptTimestampText?: string;
  verifiedServerAt?: string;
  detectedTransactionId?: string;
  verifiedPaymentMethod?: DriverPaymentChannel;
  verifiedAccountDigits?: string;
  verifiedReceiptDate?: {
    year?: number;
    month?: number;
    day?: number;
  };
  successMessage?: string;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatRemainingDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0 menit';
  const totalMinutes = Math.floor(ms / 60000);
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const mins = totalMinutes % 60;
  if (days > 0) {
    return `${days} hari ${hours} jam ${mins} menit`;
  }
  if (hours > 0) {
    return `${hours} jam ${mins} menit`;
  }
  return `${Math.max(1, mins)} menit`;
}

async function prepareProofDataUrl(file: File): Promise<string> {
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Gagal membaca file gambar.'));
      }
    };
    reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
    reader.readAsDataURL(file);
  });

  const isSupportedMime = /^data:image\/(jpeg|jpg|png|webp);base64,/i.test(
    rawDataUrl
  );
  if (file.size <= 1_800_000 && isSupportedMime) {
    return rawDataUrl;
  }

  return new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 1600;
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(rawDataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/jpeg', 0.92));
    };
    img.onerror = () => resolve(rawDataUrl);
    img.src = rawDataUrl;
  });
}

export function DriverMitraPackagesCard({
  config,
  firebaseUser,
  driverProfile,
  driverPackages,
  nowMs,
  goOrderModalOpen,
  onCloseGoOrderModal,
  onOpenGoOrderModal,
  onSignInGoogle,
  onActivateDriverPackage,
  onActivateGoOrderAdmin,
  isDriverOnline,
  onToggleDriverOnline,
  onDeactivateGoOrderAdmin,
}: DriverMitraPackagesCardProps) {
  const [selectedPackageId, setSelectedPackageId] =
    useState<PaidDriverMitraPackageId>('paket_mini');
  const [selectedMethod, setSelectedMethod] =
    useState<DriverPaymentChannel>('NO. DANA');
  const [copiedChannel, setCopiedChannel] =
    useState<DriverPaymentChannel | null>(null);

  const [proofPreviewUrl, setProofPreviewUrl] = useState<string>('');
  const [proofFileName, setProofFileName] = useState<string>('');
  const [ocrSummary, setOcrSummary] = useState<{
    dateText: string;
    accountText: string;
  } | null>(null);
  const [verifyBusy, setVerifyBusy] = useState<boolean>(false);
  const [uploadStatusText, setUploadStatusText] = useState<string>('');
  const [verifyError, setVerifyError] = useState<string>('');
  const [verifyDetail, setVerifyDetail] = useState<string>('');
  const [verifyPendingNotice, setVerifyPendingNotice] = useState<string>('');
  const [verifySuccessBanner, setVerifySuccessBanner] = useState<string>('');
  const [latestVerification, setLatestVerification] =
    useState<PaymentVerificationRecord | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!firebaseUser?.uid) {
      setLatestVerification(null);
      return;
    }
    const unsub = subscribeDriverPaymentVerifications(
      firebaseUser.uid,
      (items) => {
        setLatestVerification(items[0] || null);
      }
    );
    return () => unsub();
  }, [firebaseUser?.uid]);

  const [goOrderPinInput, setGoOrderPinInput] = useState<string>('');
  const [goOrderBusy, setGoOrderBusy] = useState<boolean>(false);
  const [goOrderError, setGoOrderError] = useState<string>('');
  const [deactivateBusy, setDeactivateBusy] = useState<boolean>(false);

  const packagesList = useMemo(() => {
    if (driverPackages && driverPackages.length > 0) {
      const activeOnly = driverPackages.filter((p) => p.active !== false);
      if (activeOnly.length > 0) return activeOnly;
    }
    return DRIVER_MITRA_PACKAGES;
  }, [driverPackages]);

  const isMitraActive = isDriverMitraAccessActive(driverProfile, nowMs);
  const isEffectiveOnline = isDriverOnline ?? driverProfile?.isOnline ?? false;
  const isGoOrderAdmin =
    isMitraActive &&
    isEffectiveOnline &&
    driverProfile?.mitraPackageType === 'go_order_admin';
  const isPaidPackageActive =
    isMitraActive &&
    (driverProfile?.mitraPackageType === 'paket_mini' ||
      driverProfile?.mitraPackageType === 'paket_hemat' ||
      driverProfile?.mitraPackageType === 'paket_juara');

  const activePackageDef = useMemo(() => {
    if (!driverProfile?.mitraPackageType) return null;
    return (
      packagesList.find(
        (p) => p.id === driverProfile.mitraPackageType
      ) || null
    );
  }, [driverProfile?.mitraPackageType, packagesList]);

  const remainingMs = useMemo(() => {
    if (!isPaidPackageActive || !driverProfile) return 0;
    const expMs =
      typeof driverProfile.mitraPackageExpiresAtMs === 'number' &&
      driverProfile.mitraPackageExpiresAtMs > 0
        ? driverProfile.mitraPackageExpiresAtMs
        : driverProfile.mitraPackageExpiresAt
          ? Date.parse(driverProfile.mitraPackageExpiresAt)
          : 0;
    return Math.max(0, expMs - nowMs);
  }, [isPaidPackageActive, driverProfile, nowMs]);

  const selectedPackage = useMemo(
    () =>
      packagesList.find((p) => p.id === selectedPackageId) ||
      packagesList[0],
    [selectedPackageId, packagesList]
  );

  const handleCopyAccount = async (
    channel: DriverPaymentChannel,
    value: string
  ) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedChannel(channel);
      window.setTimeout(() => {
        setCopiedChannel((prev) => (prev === channel ? null : prev));
      }, 2200);
    } catch {
      // Fallback ignored cleanly
    }
  };

  const handleUploadProof = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setVerifyError('');
    setVerifyDetail('');
    setVerifyPendingNotice('');
    setVerifySuccessBanner('');
    setProofPreviewUrl('');
    setProofFileName('');
    setOcrSummary(null);

    if (!file.type.startsWith('image/')) {
      setVerifyError(
        '× Format file tidak valid. Unggah foto JPG, PNG, atau WebP (struk kasir/EDC/ATM atau screenshot HP).'
      );
      return;
    }

    setVerifyBusy(true);
    setUploadStatusText('Mengupload foto...');
    try {
      let activeUser = firebaseUser;
      if (!activeUser) {
        activeUser = await onSignInGoogle();
      }
      if (!activeUser) {
        setVerifyError(
          'Silakan login akun Google terlebih dahulu sebelum mengirim bukti pembayaran.'
        );
        return;
      }

      let uploadedCloudinaryUrl = '';
      // 1. Upload foto bukti pembayaran ke Cloudinary terlebih dahulu
      const cloudinarySecureUrl = await uploadToCloudinary(file);
      uploadedCloudinaryUrl = cloudinarySecureUrl;

      // 2. Siapkan image data URL di memori (tidak menyimpan base64 ke Firestore)
      const dataUrl = await prepareProofDataUrl(file);
      const clientHash = await computeImageProofHash(dataUrl);

      const preReuseCheck = await checkPaymentReuseInFirestore(
        null,
        clientHash
      );
      if (preReuseCheck.reused) {
        setVerifyError(DUPLICATE_PROOF_REJECTION_MESSAGE);
        setVerifyDetail(
          'Foto bukti pembayaran ini sudah pernah dipakai sebelumnya dan terkunci permanen di Firebase.'
        );
        void recordPaymentVerificationToFirestore(activeUser, {
          paymentMethod: selectedMethod,
          expectedAmount: selectedPackage.price,
          status: 'rejected',
          reason: DUPLICATE_PROOF_REJECTION_MESSAGE,
          proofHash: clientHash,
          rejectionCode: 'DUPLICATE_PROOF_IMAGE',
          buktiPembayaranUrl: cloudinarySecureUrl,
        });
        return;
      }

      // 3. Jalankan OCR (Text Recognition) di aplikasi driver untuk membaca tanggal & nomor tujuan
      setUploadStatusText('Menjalankan OCR (Text Recognition)...');
      const clientOcr: PaymentOcrResult = await runPaymentProofOcr(
        dataUrl,
        config.adminDanaNumber,
        config.adminBriAccountNumber,
        (pct) => {
          setUploadStatusText(`Menjalankan OCR (${pct}%)...`);
        }
      );

      // 4. Verifikasi teks OCR, tanggal hari ini, & nomor DANA/BRI admin (tanpa Admin SDK / tanpa IAM)
      setUploadStatusText('Memverifikasi Tanggal & Nomor Admin...');
      let res: Response | null = null;
      let data: PackageVerifyApiResponse = {};
      let aiTransportError = false;
      try {
        res = await fetch('/api/driver/verify-package-proof', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            imageBase64DataUrl: dataUrl,
            packageId: selectedPackageId,
            paymentMethod: selectedMethod,
            expectedAdminName: config.adminName,
            expectedDanaNumber: config.adminDanaNumber,
            expectedBriBankName: config.adminBriBankName,
            expectedBriAccountNumber: config.adminBriAccountNumber,
            clientOcr: {
              succeeded: clientOcr.succeeded,
              rawText: clientOcr.rawText.slice(0, 2500),
              confidence: clientOcr.confidence,
              extractedDates: clientOcr.extractedDates.map((d) => ({
                year: d.year,
                month: d.month,
                day: d.day,
              })),
              extractedAccountNumbers: clientOcr.extractedAccountNumbers.slice(0, 20),
            },
          }),
        });
        data = (await res.json().catch(() => ({}))) as PackageVerifyApiResponse;
      } catch {
        aiTransportError = true;
      }

      const isAiBusyOrServerError =
        aiTransportError ||
        !res ||
        res.status >= 500 ||
        data.errorCode === 'GEMINI_KEY_UNAVAILABLE' ||
        data.errorCode === 'GEMINI_VERIFICATION_FAILED' ||
        data.errorCode === 'EMPTY_AI_VERIFICATION' ||
        data.rejectionCode === 'SERVER_VERIFICATION_ERROR';

      if (isAiBusyOrServerError) {
        const ocrDateFallback =
          clientOcr.extractedDates.length > 0
            ? `${pad2(clientOcr.extractedDates[0].day)}/${pad2(clientOcr.extractedDates[0].month)}/${clientOcr.extractedDates[0].year}`
            : undefined;
        await recordPaymentVerificationToFirestore(activeUser, {
          paymentMethod: selectedMethod,
          expectedAmount: selectedPackage.price,
          status: 'pending',
          reason:
            'Menunggu verifikasi manual Admin (verifikasi otomatis AI sedang sibuk/error).',
          proofHash: data.proofHash || clientHash,
          rejectionCode: data.errorCode || 'AI_BUSY_PENDING_ADMIN',
          receiptTimestampText: data.receiptTimestampText || ocrDateFallback,
          buktiPembayaranUrl: uploadedCloudinaryUrl,
        });
        setProofPreviewUrl(uploadedCloudinaryUrl);
        setProofFileName(file.name);
        setVerifyPendingNotice(
          'Bukti pembayaran berhasil diupload dan masuk status PENDING untuk dicek manual oleh Admin (verifikasi AI sedang sibuk/gangguan). Tombol akan terbuka otomatis setelah Admin menekan Setujui.'
        );
        return;
      }

      if (!res || !res.ok || data.valid !== true) {
        const ocrFailedBoth =
          !clientOcr.succeeded &&
          (!data.verifiedReceiptDate?.day || !data.verifiedAccountDigits);
        const rejectionMsg = ocrFailedBoth
          ? '× OCR GAGAL MEMBACA BUKTI PEMBAYARAN: Tanggal atau nomor tujuan tidak terbaca jelas. Tombol terkunci sistem tetap terkunci.'
          : data.message ||
            '× Bukti pembayaran ditolak. Pastikan nomor tujuan, tanggal hari ini, dan keaslian struk/screenshot sesuai.';
        const localOcrHint = clientOcr.succeeded
          ? ` [OCR Aplikasi: ${
              clientOcr.extractedDates.length > 0
                ? `Tanggal terbaca ${clientOcr.extractedDates.map((d) => `${pad2(d.day)}/${pad2(d.month)}/${d.year}`).join(', ')}`
                : 'Tanggal tidak terbaca'
            }, ${
              clientOcr.matchedAdminAccountDigits
                ? `No. tujuan cocok (${clientOcr.matchedAdminAccountDigits})`
                : 'No. tujuan admin tidak ditemukan'
            }]`
          : '';
        setVerifyError(rejectionMsg);
        setVerifyDetail(`${data.mismatchDetails || ''}${localOcrHint}`.trim());

        void recordPaymentVerificationToFirestore(activeUser, {
          paymentMethod: selectedMethod,
          expectedAmount: selectedPackage.price,
          status: 'rejected',
          reason: rejectionMsg,
          proofHash: data.proofHash || clientHash,
          rejectionCode: ocrFailedBoth
            ? 'OCR_READ_FAILED'
            : data.rejectionCode || 'INVALID_PAYMENT_PROOF',
          receiptTimestampText: data.receiptTimestampText,
          buktiPembayaranUrl: uploadedCloudinaryUrl,
        });
        return;
      }

      // 5. Validasi ketat di aplikasi: tanggal hari ini + nomor DANA/BRI admin yang tampil di aplikasi wajib sama persis
      const checkNowMs = Date.now();
      const rDate = data.verifiedReceiptDate;
      const dateMatchesTodayInApp = Boolean(
        rDate &&
          typeof rDate.year === 'number' &&
          typeof rDate.month === 'number' &&
          typeof rDate.day === 'number' &&
          isDateMatchingIndonesiaToday(
            { year: rDate.year, month: rDate.month, day: rDate.day },
            checkNowMs
          )
      );

      const accountCheck = matchesAdminAccountDigits(
        data.verifiedAccountDigits || '',
        config.adminDanaNumber,
        config.adminBriAccountNumber
      );
      const accountMatchesAppAdmin = accountCheck.matched;

      if (!dateMatchesTodayInApp || !accountMatchesAppAdmin) {
        const fraudMsg = !accountMatchesAppAdmin
          ? selectedMethod === 'REK. BRI'
            ? '× INI BUKAN NOMOR REKENING ADMIN, DATA ANDA TIDAK VALID, SISTEM TOMBOL PEMBAYARAN AKAN TETAP TERKUNCI DENGAN SANGAT KETAT JIKA ANDA MELAKUKAN TINDAKAN PENIPUAN'
            : '× YANG ANDA KIRIM INI BUKAN NOMOR DANA ADMIN, DATA ANDA TIDAK VALID, SISTEM TOMBOL PEMBAYARAN AKAN TETAP TERKUNCI DENGAN SANGAT KETAT JIKA ANDA MELAKUKAN TINDAKAN PENIPUAN'
          : '× BUKTI DITOLAK (KEDALUARSA / PENIPUAN): Tanggal, bulan, atau tahun pada bukti tidak sama dengan hari ini. Tombol terkunci sistem tetap terkunci.';
        setVerifyError(fraudMsg);
        setVerifyDetail(
          !accountMatchesAppAdmin
            ? `Nomor tujuan dari OCR harus sama persis dengan DANA Admin (${config.adminDanaNumber}) atau Rekening BRI Admin (${config.adminBriAccountNumber}) yang tertera di aplikasi.`
            : 'Tanggal, bulan, dan tahun dari OCR bukti pembayaran wajib sama dengan hari ini.'
        );
        void recordPaymentVerificationToFirestore(activeUser, {
          paymentMethod: selectedMethod,
          expectedAmount: selectedPackage.price,
          status: 'rejected',
          reason: fraudMsg,
          proofHash: data.proofHash || clientHash,
          rejectionCode: !accountMatchesAppAdmin
            ? 'APP_ACCOUNT_MISMATCH'
            : 'APP_DATE_MISMATCH',
          receiptTimestampText: data.receiptTimestampText,
          buktiPembayaranUrl: uploadedCloudinaryUrl,
        });
        return;
      }

      const verifiedProofHash = data.proofHash || clientHash;
      const detectedTxId = (data.detectedTransactionId || '').trim();
      const txKey = detectedTxId
        ? await normalizeTransactionKey(detectedTxId)
        : undefined;

      const reuseCheck = await checkPaymentReuseInFirestore(
        txKey,
        verifiedProofHash
      );
      if (reuseCheck.reused) {
        setVerifyError(DUPLICATE_PROOF_REJECTION_MESSAGE);
        setVerifyDetail(
          'ID Transaksi atau foto bukti ini sudah terdaftar dipakai sebelumnya di Firebase.'
        );
        void recordPaymentVerificationToFirestore(activeUser, {
          paymentMethod: selectedMethod,
          expectedAmount: selectedPackage.price,
          status: 'rejected',
          reason: DUPLICATE_PROOF_REJECTION_MESSAGE,
          proofHash: verifiedProofHash,
          rejectionCode: 'DUPLICATE_PROOF_OR_TX',
          receiptTimestampText: data.receiptTimestampText,
          buktiPembayaranUrl: uploadedCloudinaryUrl,
        });
        return;
      }

      const resolvedPaymentMethod: DriverPaymentChannel =
        accountCheck.method ||
        (data.verifiedPaymentMethod === 'REK. BRI' ||
        data.verifiedPaymentMethod === 'NO. DANA'
          ? data.verifiedPaymentMethod
          : selectedMethod);

      // 6. Semua cocok -> simpan via Client Firebase SDK ke collection payments (verified + verifiedAt + updatedAt)
      const paymentId = await completePaymentVerificationInFirestore(
        activeUser,
        {
          expectedAmount: selectedPackage.price,
          transactionId: detectedTxId || undefined,
          txKey,
          proofHash: verifiedProofHash,
          proofFileName: file.name,
          paymentMethod: resolvedPaymentMethod,
          buktiPembayaranUrl: cloudinarySecureUrl,
          receiptTimestampText: data.receiptTimestampText,
          verifiedServerAt: data.verifiedServerAt,
        }
      );

      await recordPaymentVerificationToFirestore(activeUser, {
        paymentMethod: resolvedPaymentMethod,
        expectedAmount: selectedPackage.price,
        status: 'verified',
        reason: `Terverifikasi OCR otomatis (${selectedPackage.title})`,
        proofHash: verifiedProofHash,
        receiptTimestampText: data.receiptTimestampText,
        buktiPembayaranUrl: cloudinarySecureUrl,
      });

      const purchasedAt = data.purchasedAt || new Date().toISOString();
      const expiresAtMs =
        typeof data.expiresAtMs === 'number' && data.expiresAtMs > 0
          ? data.expiresAtMs
          : Date.now() + selectedPackage.durationMs;
      const expiresAt = data.expiresAt || new Date(expiresAtMs).toISOString();

      setProofPreviewUrl(cloudinarySecureUrl);
      setProofFileName(file.name);
      if (rDate && rDate.day && rDate.month && rDate.year) {
        setOcrSummary({
          dateText: `${pad2(rDate.day)}/${pad2(rDate.month)}/${rDate.year}`,
          accountText: data.verifiedAccountDigits || '-',
        });
      }

      // 7. Otomatis buka Tombol Terkunci Sistem & tombol Go Online / Offline tanpa refresh manual
      await onActivateDriverPackage({
        packageId: selectedPackageId,
        paymentId,
        paymentMethod: resolvedPaymentMethod,
        packageTitle: data.packageTitle || selectedPackage.title,
        price:
          typeof data.packagePrice === 'number'
            ? data.packagePrice
            : selectedPackage.price,
        durationLabel: data.durationLabel || selectedPackage.durationLabel,
        purchasedAt,
        expiresAt,
        expiresAtMs,
        buktiPembayaranUrl: cloudinarySecureUrl,
      });

      setVerifySuccessBanner(
        data.successMessage ||
          'Selamat.! ANDA sudah resmi sebagai MITRA MUBA.JEK.'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'PROOF_OR_TX_ALREADY_USED') {
        setVerifyError(DUPLICATE_PROOF_REJECTION_MESSAGE);
      } else {
        setVerifyError(
          msg ||
            'Gagal mengupload atau memverifikasi bukti pembayaran. Tombol terkunci sistem tetap terkunci.'
        );
      }
    } finally {
      setVerifyBusy(false);
      setUploadStatusText('');
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleSubmitGoOrderPin = async (e: FormEvent) => {
    e.preventDefault();
    setGoOrderError('');
    const cleanPin = goOrderPinInput.trim();
    if (!cleanPin) {
      setGoOrderError('Masukkan PIN password Admin terlebih dahulu.');
      return;
    }

    setGoOrderBusy(true);
    try {
      let activeUser = firebaseUser;
      if (!activeUser) {
        activeUser = await onSignInGoogle();
      }
      if (!activeUser) {
        setGoOrderError('Login Google diperlukan untuk mengaktifkan GO ORDER.');
        return;
      }

      const res = await fetch('/api/driver/verify-go-order-pin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pin: cleanPin,
          driverUid: activeUser.uid,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        activatedAt?: string;
        goOrderProofSig?: string;
      };

      if (!res.ok || !data.ok || !data.activatedAt || !data.goOrderProofSig) {
        setGoOrderError(
          data.error ||
            'PIN Admin GO ORDER tidak valid. Fitur ini khusus untuk Admin MUBA.JEK.'
        );
        return;
      }

      await onActivateGoOrderAdmin({
        activatedAt: data.activatedAt,
        goOrderProofSig: data.goOrderProofSig,
      });

      setGoOrderPinInput('');
      setVerifyError('');
      setVerifyDetail('');
      setVerifySuccessBanner(
        'GO ORDER ADMIN AKTIF — Tombol GO ONLINE terbuka gratis tanpa membeli paket hemat!'
      );
      onCloseGoOrderModal();
    } catch {
      setGoOrderError('Gagal mengaktifkan mode GO ORDER Admin ke Firebase.');
    } finally {
      setGoOrderBusy(false);
    }
  };

  const handleDeactivateGoOrder = async () => {
    if (!onDeactivateGoOrderAdmin) return;
    setDeactivateBusy(true);
    setGoOrderError('');
    try {
      await onDeactivateGoOrderAdmin();
      setVerifySuccessBanner('');
      onCloseGoOrderModal();
    } catch {
      setGoOrderError('Gagal menonaktifkan GO ORDER. Coba lagi.');
    } finally {
      setDeactivateBusy(false);
    }
  };

  return (
    <>
      <section
        id="driver-mitra-packages-section"
        aria-label="Registrasi Mitra Driver MUBA.JEK & Paket Hemat"
        className="bg-white border-2 border-teal-700/20 rounded-2xl p-5 sm:p-6 shadow-xs space-y-5"
      >
        {/* Top Banner + Exact User Prompt Copy */}
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-4 border-b border-slate-100">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-lg bg-teal-50 border border-teal-200 text-teal-900 text-[11px] font-extrabold tracking-wide">
              <BadgeCheck className="w-4 h-4 text-teal-700" />
              <span>KEMITRAAN RESMI DRIVER {config.appName}</span>
            </div>
            <h2 className="text-sm sm:text-base font-extrabold text-slate-900 leading-snug">
              MARI BERGABUNG MENJADI MITRA MUBA.JEK SECARA RESMI, DENGAN
              MEMBELI PAKET HEMAT SEBAGAI JASA PENYEDIA LAYANAN DARI APLIKASI :
            </h2>
          </div>

          <button
            type="button"
            onClick={onOpenGoOrderModal}
            className={`min-h-[42px] px-4 py-2 rounded-xl font-extrabold text-xs inline-flex items-center justify-center gap-2 shrink-0 transition-all border-2 cursor-pointer ${
              isGoOrderAdmin
                ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-500 shadow-sm'
                : 'bg-slate-200 hover:bg-slate-300 text-slate-700 border-slate-300 shadow-xs'
            }`}
          >
            <KeyRound
              className={`w-4 h-4 shrink-0 ${
                isGoOrderAdmin ? 'text-white' : 'text-slate-600'
              }`}
            />
            <span>
              {isGoOrderAdmin ? 'GO ORDER ADMIN AKTIF' : 'GO ORDER (admin nonaktif)'}
            </span>
          </button>
        </div>

        {/* Active Mitra / Expired Status Banner */}
        {isMitraActive ? (
          <div className="rounded-2xl bg-emerald-50 border-2 border-emerald-400 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                <Unlock className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-extrabold text-emerald-950">
                  {isGoOrderAdmin
                    ? 'GO ORDER ADMIN AKTIF — Akses Terima Order Gratis Tanpa Paket Hemat'
                    : verifySuccessBanner ||
                      driverProfile?.mitraVerificationMessage ||
                      'Selamat.! ANDA sudah resmi sebagai MITRA MUBA.JEK.'}
                </p>
                {isPaidPackageActive && activePackageDef && (
                  <p className="text-xs text-emerald-900 font-semibold">
                    Paket aktif:{' '}
                    <span className="font-extrabold">
                      {activePackageDef.title} ({activePackageDef.durationLabel})
                    </span>
                    {driverProfile?.mitraPackageExpiresAt
                      ? ` · Berakhir ${formatTimeWib(driverProfile.mitraPackageExpiresAt)} WIB`
                      : ''}
                    {remainingMs > 0
                      ? ` · Sisa waktu: ${formatRemainingDuration(remainingMs)}`
                      : ''}
                  </p>
                )}
              </div>
            </div>
            <span className="px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-extrabold whitespace-nowrap self-start sm:self-center">
              Tombol GO ONLINE Terbuka
            </span>
          </div>
        ) : (
          <div className="rounded-2xl bg-amber-50 border-2 border-amber-300 p-4 flex items-start gap-3">
            <Lock className="w-5 h-5 text-amber-800 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="text-xs sm:text-sm font-extrabold text-amber-950">
                {driverProfile?.mitraPackageStatus === 'expired'
                  ? 'Masa Aktif Paket Hemat Anda Telah Berakhir — Tombol GO ONLINE Terkunci Otomatis'
                  : 'Tombol GO OFFLINE / GO ONLINE Terkunci Otomatis Sampai Anda Membeli Paket Hemat'}
              </p>
              <p className="text-xs text-amber-900 leading-relaxed">
                Pilih salah satu paket hemat di bawah ini, transfer ke Nomor DANA
                atau Rekening BRI Admin, lalu unggah foto bukti pembayaran sah
                untuk membuka <strong>&quot;Tombol Terkunci Sistem&quot;</strong>{' '}
                secara otomatis.
              </p>
            </div>
          </div>
        )}

        {/* 3 Selectable Paket Hemat Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
          {packagesList.map((pkg) => {
            const isSelected = selectedPackageId === pkg.id;
            const isCurrentActivePkg =
              isPaidPackageActive && driverProfile?.mitraPackageType === pkg.id;

            return (
              <button
                key={pkg.id}
                type="button"
                onClick={() => {
                  setSelectedPackageId(pkg.id);
                  setVerifyError('');
                  setVerifyDetail('');
                }}
                className={`text-left rounded-2xl p-4 border-2 transition-all flex flex-col justify-between gap-3 ${
                  isSelected
                    ? 'bg-teal-50/80 border-teal-700 ring-2 ring-teal-200 shadow-xs'
                    : 'bg-slate-50 border-slate-200 hover:border-teal-300 hover:bg-white'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-extrabold text-slate-900">
                        {pkg.title}
                      </p>
                      <p className="text-xs font-extrabold text-teal-800 mt-0.5">
                        - {pkg.priceLabel}
                      </p>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-lg text-[10px] font-extrabold shrink-0 ${
                        isCurrentActivePkg
                          ? 'bg-emerald-600 text-white'
                          : isSelected
                            ? 'bg-teal-700 text-white'
                            : 'bg-white border border-slate-200 text-slate-600'
                      }`}
                    >
                      {isCurrentActivePkg ? 'AKTIF' : pkg.durationLabel}
                    </span>
                  </div>
                  <p className="text-xs text-slate-700 leading-relaxed">
                    {pkg.description}
                  </p>
                </div>

                <div className="pt-2 border-t border-slate-200/70 flex items-center justify-between text-[11px] font-bold">
                  <span className="inline-flex items-center gap-1 text-slate-600">
                    <Clock className="w-3.5 h-3.5 text-teal-700" />
                    <span>{pkg.durationLabel}</span>
                  </span>
                  <span
                    className={
                      isSelected ? 'text-teal-800' : 'text-slate-500'
                    }
                  >
                    {isSelected ? 'Dipilih ✓' : 'Pilih Paket'}
                  </span>
                </div>
              </button>
            );
          })}
        </div>

        {/* Admin Payment Destinations (NO. DANA & REK. BRI) */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs sm:text-sm font-extrabold text-slate-900">
              Pilih Rekening Tujuan Transfer Paket ({selectedPackage.title} ·{' '}
              {selectedPackage.durationLabel})
            </h3>
            <span className="text-[11px] font-bold text-teal-800 bg-teal-50 border border-teal-200 px-2.5 py-1 rounded-lg">
              Nominal bebas · Tanpa kode unik · Wajib tanggal hari ini
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {/* NO. DANA */}
            <div
              onClick={() => {
                setSelectedMethod('NO. DANA');
                setVerifyError('');
                setVerifyDetail('');
              }}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setSelectedMethod('NO. DANA');
                }
              }}
              className={`rounded-2xl p-4 border-2 cursor-pointer transition-all space-y-2 ${
                selectedMethod === 'NO. DANA'
                  ? 'bg-sky-50 border-sky-600 ring-2 ring-sky-200'
                  : 'bg-slate-50 border-slate-200 hover:border-sky-300'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-extrabold text-sky-950">
                    NO. DANA ADMIN MUBA.JEK
                  </p>
                  <p className="text-base sm:text-lg font-mono font-extrabold text-slate-900 tracking-wide mt-0.5">
                    {config.adminDanaNumber}
                  </p>
                  <p className="text-[11px] font-bold text-slate-600">
                    a.n. {config.adminName}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleCopyAccount('NO. DANA', config.adminDanaNumber);
                  }}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl bg-white hover:bg-sky-100 border border-sky-300 text-xs font-bold text-sky-900 inline-flex items-center gap-1.5 shrink-0"
                >
                  {copiedChannel === 'NO. DANA' ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-700" />
                      <span>Tersalin</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Salin</span>
                    </>
                  )}
                </button>
              </div>
              <p className="text-[11px] text-sky-950/85 leading-relaxed">
                Nama penerima di DANA boleh berbeda-beda, namun{' '}
                <strong>
                  seluruh digit nomor DANA ({config.adminDanaNumber}) wajib sama
                  persis tanpa 1 angka pun salah
                </strong>
                .
              </p>
            </div>

            {/* REK. BRI */}
            <div
              onClick={() => {
                setSelectedMethod('REK. BRI');
                setVerifyError('');
                setVerifyDetail('');
              }}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setSelectedMethod('REK. BRI');
                }
              }}
              className={`rounded-2xl p-4 border-2 cursor-pointer transition-all space-y-2 ${
                selectedMethod === 'REK. BRI'
                  ? 'bg-indigo-50 border-indigo-600 ring-2 ring-indigo-200'
                  : 'bg-slate-50 border-slate-200 hover:border-indigo-300'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-extrabold text-indigo-950">
                    NO. REK {config.adminBriBankName} ADMIN MUBA.JEK
                  </p>
                  <p className="text-base sm:text-lg font-mono font-extrabold text-slate-900 tracking-wide mt-0.5">
                    {config.adminBriAccountNumber}
                  </p>
                  <p className="text-[11px] font-bold text-indigo-900">
                    Wajib a.n. {config.adminName}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleCopyAccount(
                      'REK. BRI',
                      config.adminBriAccountNumber
                    );
                  }}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl bg-white hover:bg-indigo-100 border border-indigo-300 text-xs font-bold text-indigo-900 inline-flex items-center gap-1.5 shrink-0"
                >
                  {copiedChannel === 'REK. BRI' ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-700" />
                      <span>Tersalin</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Salin</span>
                    </>
                  )}
                </button>
              </div>
              <p className="text-[11px] text-indigo-950/85 leading-relaxed">
                Transfer ke REK. BRI{' '}
                <strong>
                  wajib persis No. Rekening {config.adminBriAccountNumber} DAN
                  Nama Penerima {config.adminName}
                </strong>
                .
              </p>
            </div>
          </div>
        </div>

        {/* Upload Proof + "Tombol Terkunci Sistem" */}
        <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <h3 className="text-sm font-extrabold text-slate-900">
                Upload Foto Bukti Pembayaran ({selectedMethod} ·{' '}
                {selectedPackage.title})
              </h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                Unggah foto asli struk kertas kasir/EDC/ATM/BRILink atau
                screenshot HP transaksi berhasil bertanggal{' '}
                <strong>hari ini</strong>. Nota tulis tangan tinta/pulpen atau
                gambar editan otomatis ditolak sistem.
              </p>
            </div>

            <label className="shrink-0">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                disabled={verifyBusy}
                onChange={handleUploadProof}
                className="sr-only"
              />
              <span
                className={`min-h-[46px] px-5 py-2.5 rounded-xl font-extrabold text-xs sm:text-sm inline-flex items-center justify-center gap-2 cursor-pointer transition-all shadow-xs ${
                  verifyBusy
                    ? 'bg-slate-300 text-slate-600 cursor-wait'
                    : 'bg-teal-700 hover:bg-teal-800 text-white'
                }`}
              >
                <UploadCloud className="w-4 h-4 shrink-0" />
                <span>
                  {verifyBusy
                    ? uploadStatusText || 'Mengupload foto...'
                    : 'Upload Foto Bukti Pembayaran'}
                </span>
              </span>
            </label>
          </div>

          {proofPreviewUrl && (
            <div className="flex items-center gap-3 bg-white border border-slate-200 rounded-xl p-2.5">
              <img
                src={proofPreviewUrl}
                alt="Pratinjau bukti pembayaran paket driver"
                className="w-16 h-16 object-cover rounded-lg border border-slate-200 shrink-0"
              />
              <div className="min-w-0 text-xs space-y-0.5">
                <p className="font-bold text-slate-900 truncate">
                  {proofFileName || 'Bukti transfer driver'}
                </p>
                <p className="text-slate-500">
                  Metode: {selectedMethod} · Paket: {selectedPackage.title}
                </p>
                {ocrSummary && (
                  <p className="text-emerald-700 font-bold">
                    OCR Cocok: Tgl {ocrSummary.dateText} · Tujuan {ocrSummary.accountText}
                  </p>
                )}
              </div>
            </div>
          )}

          {(verifyPendingNotice ||
            (!isMitraActive && latestVerification?.status === 'pending')) && (
            <div
              role="status"
              className="bg-amber-50 border-2 border-amber-400 rounded-xl p-3.5 space-y-1 text-amber-950"
            >
              <div className="flex items-start gap-2 text-xs sm:text-sm font-extrabold text-amber-900">
                <Clock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <span>
                  Status Pembayaran: PENDING (Menunggu Persetujuan Admin)
                </span>
              </div>
              <p className="text-xs text-amber-900 pl-6 leading-relaxed">
                {verifyPendingNotice ||
                  latestVerification?.reason ||
                  'Bukti pembayaran Anda sudah masuk antrean Admin. Tombol akan terbuka otomatis begitu Admin menekan Setujui.'}
              </p>
            </div>
          )}

          {verifyError && (
            <div
              role="alert"
              className="bg-rose-50 border-2 border-rose-400 rounded-xl p-3.5 space-y-1 text-rose-950"
            >
              <div className="flex items-start gap-2 text-xs sm:text-sm font-extrabold text-rose-900">
                <AlertCircle className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
                <span>{verifyError}</span>
              </div>
              {verifyDetail && (
                <p className="text-xs text-rose-800 pl-6 leading-relaxed">
                  {verifyDetail}
                </p>
              )}
            </div>
          )}

          {/* Tombol Terkunci Sistem */}
          <div className="pt-1">
            {isMitraActive ? (
              <button
                type="button"
                onClick={() => {
                  if (!isEffectiveOnline && onToggleDriverOnline) {
                    onToggleDriverOnline();
                  } else {
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }
                }}
                className="w-full min-h-[60px] px-5 py-3.5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white border-2 border-emerald-500 shadow-md flex flex-col sm:flex-row items-center justify-center gap-2 text-center cursor-pointer transition-colors"
              >
                <div className="inline-flex items-center gap-2 font-extrabold text-sm sm:text-base">
                  <CheckCircle2 className="w-5 h-5 shrink-0" />
                  <span>
                    Tombol Terkunci Sistem Terbuka —{' '}
                    {isGoOrderAdmin
                      ? 'GO ORDER ADMIN AKTIF'
                      : 'Selamat.! ANDA sudah resmi sebagai MITRA MUBA.JEK.'}
                  </span>
                </div>
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-white/20 text-[11px] font-bold">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>GO ONLINE Otomatis Terbuka</span>
                </span>
              </button>
            ) : (
              <button
                type="button"
                disabled
                aria-disabled="true"
                className="w-full min-h-[58px] px-5 py-3.5 rounded-2xl bg-slate-200 text-slate-600 border-2 border-slate-300 font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2.5 cursor-not-allowed"
              >
                <Lock className="w-4 h-4 shrink-0 text-slate-600" />
                <span>
                  Tombol Terkunci Sistem (Otomatis Terbuka Setelah Bukti Pembayaran Sah Terpenuhi)
                </span>
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Admin-Only GO ORDER PIN Modal (Zero backdrop-blur, includes X button) */}
      {goOrderModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Aktivasi GO ORDER Khusus Admin"
        >
          <form
            onSubmit={handleSubmitGoOrderPin}
            className="bg-white w-full max-w-md rounded-2xl p-5 sm:p-6 shadow-2xl border border-slate-200 space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-teal-50 text-teal-700 flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-slate-900">
                    GO ORDER — Khusus Admin {config.appName}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Masukkan PIN password Admin permanen untuk menerima orderan
                    customer secara gratis tanpa membeli paket hemat.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setGoOrderError('');
                  onCloseGoOrderModal();
                }}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
                aria-label="Tutup"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {isGoOrderAdmin ? (
              <div className="space-y-4">
                <div className="bg-emerald-50 border-2 border-emerald-400 rounded-xl p-4 space-y-2">
                  <div className="flex items-center gap-2 text-emerald-900 font-extrabold text-sm">
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                    <span>Mode GO ORDER Admin Sedang AKTIF</span>
                  </div>
                  <p className="text-xs text-emerald-800 leading-relaxed">
                    Mode GO ORDER khusus Admin saat ini sedang aktif (isOnline = true). Anda dapat mematikan (menonaktifkan) fitur ini kapan saja untuk mengembalikan driver ke status offline dan mengunci kembali sistem.
                  </p>
                </div>

                {goOrderError && (
                  <p
                    role="alert"
                    className="text-xs font-semibold text-rose-800 bg-rose-50 border border-rose-200 rounded-xl px-3.5 py-2.5"
                  >
                    {goOrderError}
                  </p>
                )}

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setGoOrderError('');
                      onCloseGoOrderModal();
                    }}
                    className="min-h-[44px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
                  >
                    Tutup
                  </button>
                  <button
                    type="button"
                    disabled={deactivateBusy}
                    onClick={handleDeactivateGoOrder}
                    className="min-h-[44px] px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold inline-flex items-center gap-2 shadow-xs cursor-pointer disabled:opacity-60"
                  >
                    <Power className="w-4 h-4" />
                    <span>
                      {deactivateBusy ? 'Mematikan...' : 'Matikan GO ORDER (Nonaktifkan)'}
                    </span>
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="space-y-1.5">
                  <label
                    htmlFor="go-order-admin-pin-input"
                    className="block text-xs font-bold text-slate-700"
                  >
                    PIN Password Admin (Rahasia)
                  </label>
                  <input
                    id="go-order-admin-pin-input"
                    type="password"
                    inputMode="numeric"
                    autoComplete="off"
                    autoFocus
                    value={goOrderPinInput}
                    onChange={(e) => {
                      setGoOrderPinInput(e.target.value);
                      setGoOrderError('');
                    }}
                    placeholder="Masukkan PIN Admin"
                    className="w-full min-h-[46px] px-4 py-2.5 bg-slate-50 border border-slate-300 focus:bg-white focus:border-teal-700 focus:outline-none rounded-xl text-sm font-mono tracking-widest text-slate-900"
                  />
                </div>

                {goOrderError && (
                  <p
                    role="alert"
                    className="text-xs font-semibold text-rose-800 bg-rose-50 border border-rose-200 rounded-xl px-3.5 py-2.5"
                  >
                    {goOrderError}
                  </p>
                )}

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setGoOrderError('');
                      onCloseGoOrderModal();
                    }}
                    className="min-h-[44px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={goOrderBusy}
                    className="min-h-[44px] px-5 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-extrabold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
                  >
                    <KeyRound className="w-4 h-4" />
                    <span>{goOrderBusy ? 'Memverifikasi...' : 'Aktifkan GO ORDER'}</span>
                  </button>
                </div>
              </>
            )}
          </form>
        </div>
      )}
    </>
  );
}
