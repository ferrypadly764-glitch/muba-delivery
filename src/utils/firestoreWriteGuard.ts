import { AppConfig } from '../types/order';

export const FIRESTORE_SAVE_TIMEOUT_MS = 10_000;
export const FIRESTORE_TIMEOUT_MESSAGE =
  'Gagal menyimpan, cek internet / kuota Firestore';

export class FirestoreTimeoutError extends Error {
  constructor(message = FIRESTORE_TIMEOUT_MESSAGE) {
    super(message);
    this.name = 'FirestoreTimeoutError';
  }
}

export async function withFirestoreTimeout<T>(
  promise: Promise<T>,
  timeoutMs = FIRESTORE_SAVE_TIMEOUT_MS,
  timeoutMessage = FIRESTORE_TIMEOUT_MESSAGE
): Promise<T> {
  let timerId: number | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timerId = window.setTimeout(() => {
          reject(new FirestoreTimeoutError(timeoutMessage));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timerId !== undefined) {
      window.clearTimeout(timerId);
    }
  }
}

export interface ParsedFirestoreError {
  errorCode: string;
  rawMessage: string;
  userMessage: string;
  isPermissionDenied: boolean;
  isQuotaExceeded: boolean;
  isOfflineOrTimeout: boolean;
}

export function formatFirestoreSaveError(err: unknown): ParsedFirestoreError {
  if (err instanceof FirestoreTimeoutError) {
    console.error('[Firestore Timeout]', err.message);
    return {
      errorCode: 'deadline-exceeded',
      rawMessage: err.message,
      userMessage: err.message,
      isPermissionDenied: false,
      isQuotaExceeded: false,
      isOfflineOrTimeout: true,
    };
  }

  let rawMessage = '';
  let firebaseCode = '';

  if (err && typeof err === 'object') {
    const maybeCode = (err as { code?: unknown }).code;
    if (typeof maybeCode === 'string') {
      firebaseCode = maybeCode;
    }
  }

  if (err instanceof Error && err.message) {
    const trimmed = err.message.trim();
    if (trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed) as { error?: string; path?: string };
        rawMessage = parsed.error || trimmed;
      } catch {
        rawMessage = trimmed;
      }
    } else {
      rawMessage = trimmed;
    }
  } else if (typeof err === 'string') {
    rawMessage = err;
  }

  const combined = `${firebaseCode} ${rawMessage}`.toLowerCase();

  const isPermissionDenied =
    combined.includes('permission-denied') ||
    combined.includes('permission_denied') ||
    combined.includes('missing or insufficient permissions');

  const isQuotaExceeded =
    combined.includes('resource-exhausted') ||
    combined.includes('quota exceeded') ||
    combined.includes('quota');

  const isOfflineOrTimeout =
    combined.includes('client is offline') ||
    combined.includes('offline') ||
    combined.includes('unavailable') ||
    combined.includes('failed-precondition') ||
    combined.includes('network') ||
    combined.includes('timeout') ||
    combined.includes('aborted');

  if (isPermissionDenied) {
    console.error(
      '[Firestore Permission Denied] Firestore Rules menolak operasi simpan:',
      rawMessage || firebaseCode
    );
    return {
      errorCode: firebaseCode || 'permission-denied',
      rawMessage,
      userMessage: `Gagal menyimpan: Permission Denied (${rawMessage || 'Izin Firestore Rules ditolak'}).`,
      isPermissionDenied: true,
      isQuotaExceeded: false,
      isOfflineOrTimeout: false,
    };
  }

  if (isQuotaExceeded) {
    console.error(
      '[Firestore Quota Exceeded]',
      rawMessage || firebaseCode
    );
    return {
      errorCode: firebaseCode || 'resource-exhausted',
      rawMessage,
      userMessage: `Gagal menyimpan: Quota Exceeded (${rawMessage || 'Kuota Firestore habis'}).`,
      isPermissionDenied: false,
      isQuotaExceeded: true,
      isOfflineOrTimeout: false,
    };
  }

  if (isOfflineOrTimeout) {
    console.error(
      '[Firestore Offline/Network]',
      rawMessage || firebaseCode
    );
    return {
      errorCode: firebaseCode || 'unavailable',
      rawMessage,
      userMessage: `Gagal menyimpan: Offline / Koneksi terputus (${rawMessage || 'cek internet / kuota Firestore'}).`,
      isPermissionDenied: false,
      isQuotaExceeded: false,
      isOfflineOrTimeout: true,
    };
  }

  console.error('[Firestore Save Error]', err);
  return {
    errorCode: firebaseCode || 'firestore-error',
    rawMessage,
    userMessage: rawMessage
      ? `Gagal menyimpan ke Firestore: ${rawMessage}`
      : 'Gagal menyimpan ke Firestore. Cek internet atau izin akun Anda.',
    isPermissionDenied: false,
    isQuotaExceeded: false,
    isOfflineOrTimeout: false,
  };
}

export function areAppConfigsEqual(a: AppConfig, b: AppConfig): boolean {
  const normalize = (c: AppConfig) => ({
    appName: (c.appName || '').trim(),
    regionLabel: (c.regionLabel || '').trim(),
    heroTitle: (c.heroTitle || '').trim(),
    heroSubtitle: (c.heroSubtitle || '').trim(),
    logoUrl: (c.logoUrl || '').trim(),
    qrisImageUrl: (c.qrisImageUrl || '').trim(),
    adminDanaNumber: (c.adminDanaNumber || '').trim(),
    adminBriBankName: (c.adminBriBankName || '').trim(),
    adminBriAccountNumber: (c.adminBriAccountNumber || '').trim(),
    adminName: (c.adminName || '').trim(),
    adminRole: (c.adminRole || '').trim(),
    baseFare0To3Km: Number(c.baseFare0To3Km) || 0,
    extraFarePerKm: Number(c.extraFarePerKm) || 0,
    foodBaseFare0To3Km: Number(c.foodBaseFare0To3Km) || 0,
    foodExtraFarePerKm: Number(c.foodExtraFarePerKm) || 0,
    deliveryBaseFare0To3Km: Number(c.deliveryBaseFare0To3Km) || 0,
    deliveryExtraFarePerKm: Number(c.deliveryExtraFarePerKm) || 0,
    serviceFee0To2Km: Number(c.serviceFee0To2Km) || 0,
    serviceFee2To3_5Km: Number(c.serviceFee2To3_5Km) || 0,
    serviceFee3_5To5_8Km: Number(c.serviceFee3_5To5_8Km) || 0,
    serviceFee5_8To14Km: Number(c.serviceFee5_8To14Km) || 0,
    serviceFee14To17Km: Number(c.serviceFee14To17Km) || 0,
    serviceFee17To18_6Km: Number(c.serviceFee17To18_6Km) || 0,
    serviceFeeAbove18_6Km: Number(c.serviceFeeAbove18_6Km) || 0,
    landmarks: (c.landmarks || []).map((l) => ({
      name: (l.name || '').trim(),
      area: (l.area || '').trim(),
      lat: Number(l.lat) || 0,
      lng: Number(l.lng) || 0,
    })),
    foodMenu: (c.foodMenu || []).map((f) => ({
      id: (f.id || '').trim(),
      name: (f.name || '').trim(),
      category: (f.category || '').trim(),
      price: Number(f.price) || 0,
      description: (f.description || '').trim(),
      imageUrl: (f.imageUrl || '').trim(),
      storeName: (f.storeName || '').trim(),
      location: f.location
        ? {
            village: (f.location.village || '').trim(),
            district: (f.location.district || '').trim(),
            cityRegency: (f.location.cityRegency || '').trim(),
            province: (f.location.province || '').trim(),
            lat: typeof f.location.lat === 'number' ? f.location.lat : null,
            lng: typeof f.location.lng === 'number' ? f.location.lng : null,
          }
        : null,
    })),
  });

  return JSON.stringify(normalize(a)) === JSON.stringify(normalize(b));
}
