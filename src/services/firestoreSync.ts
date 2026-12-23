import { FirebaseError } from 'firebase/app';
import { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import {
  AdminPaymentRecord,
  AdminPaymentStatus,
  AdminShareLink,
  AppConfig,
  calculateHaversineDistanceMeters,
  CustomerReport,
  CustomerReportStatus,
  DEFAULT_APP_CONFIG,
  DEFAULT_FOOD_MENU,
  DistanceMeasurementSource,
  DRIVER_MITRA_PACKAGES,
  DRIVER_TURN_TIMEOUT_MS,
  DriverAccountDetail,
  DriverAccountStatus,
  DriverMitraPackageDefinition,
  DriverMitraPackageStatus,
  DriverMitraPackageType,
  DriverPackageOrderRecord,
  FoodMenuItem,
  getMaxAllowedFareForDistance,
  isDriverMitraAccessActive,
  isFareWithinAutomaticCap,
  isOrderActiveExpired,
  isOrderWaitingExpired,
  isWithinIndonesia,
  LatLngPoint,
  MapProviderChoice,
  MAX_DRIVER_DISPATCH_RADIUS_METERS,
  MAX_ROUTE_DISTANCE_KM,
  OnlineDriverPresence,
  Order,
  OrderedFoodItem,
  OrderStatus,
  OUT_OF_RANGE_MESSAGE,
  PaidDriverMitraPackageId,
  PATOKAN_MAX_LENGTH,
  PatokanFieldKey,
  PaymentMethodChoice,
  PaymentVerificationRecord,
  PaymentVerificationStatus,
  PesanNamaMakananMinumanItem,
  RegisteredUserRecord,
  sanitizePatokanForSave,
  SavedCustomerLocation,
  SekayuLandmark,
  ServiceType,
  ShareLinkType,
} from '../types/order';
import { calculateFare } from '../utils/fare';

export interface DriverCloudProfile {
  isOnline: boolean;
  displayName: string;
  phone: string;
  accountStatus?: DriverAccountStatus;
  isBlocked?: boolean;
  blockedAt?: string;
  blockedReason?: string;
  driverLat?: number;
  driverLng?: number;
  gpsUpdatedAt?: string;
  systemButtonUnlocked?: boolean;
  mitraPackageType?: DriverMitraPackageType;
  mitraPackageStatus?: DriverMitraPackageStatus;
  mitraPackagePurchasedAt?: string;
  mitraPackageExpiresAt?: string;
  mitraPackageExpiresAtMs?: number;
  mitraPaymentId?: string;
  bukti_pembayaran?: string;
  selfiePhotoUrl?: string;
  vehiclePhotoUrl?: string;
  goOrderProofSig?: string;
  mitraVerificationMessage?: string;
}

export interface OpenDispatchSnapshotResult {
  openOrders: Order[];
  takenByOthers: Order[];
}

function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_\-]/g, '');
  return cleaned.slice(0, 128) || `id_${Date.now()}`;
}

function clampStr(val: unknown, maxLen: number, fallback = ''): string {
  const trimmed = typeof val === 'string' ? val.trim() : '';
  const s = trimmed || fallback.trim();
  return s.slice(0, maxLen);
}

function toIsoString(val: unknown): string {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (typeof val === 'string' && val) {
    return val;
  }
  return new Date().toISOString();
}

function isRemoteOrAssetUrl(url: string): boolean {
  return (
    url.startsWith('/') ||
    url.startsWith('https://') ||
    url.startsWith('http://')
  );
}

export function subscribeAppSettings(
  onSettings: (partial: Partial<AppConfig>) => void
): () => void {
  const path = 'appSettings/public';
  return onSnapshot(
    doc(db, 'appSettings', 'public'),
    (snap) => {
      if (!snap.exists()) return;
      const d = snap.data() as Partial<AppConfig>;
      onSettings({
        ...(d.appName ? { appName: d.appName } : {}),
        ...(d.regionLabel ? { regionLabel: d.regionLabel } : {}),
        ...(d.heroTitle ? { heroTitle: d.heroTitle } : {}),
        ...(d.heroSubtitle ? { heroSubtitle: d.heroSubtitle } : {}),
        ...(d.logoUrl ? { logoUrl: d.logoUrl } : {}),
        ...(d.qrisImageUrl ? { qrisImageUrl: d.qrisImageUrl } : {}),
        ...(d.adminDanaNumber ? { adminDanaNumber: d.adminDanaNumber } : {}),
        ...(d.adminBriBankName ? { adminBriBankName: d.adminBriBankName } : {}),
        ...(d.adminBriAccountNumber
          ? { adminBriAccountNumber: d.adminBriAccountNumber }
          : {}),
        ...(d.adminName ? { adminName: d.adminName } : {}),
        ...(d.adminRole ? { adminRole: d.adminRole } : {}),
        ...(typeof d.baseFare0To3Km === 'number'
          ? { baseFare0To3Km: Math.max(5000, d.baseFare0To3Km) }
          : {}),
        ...(typeof d.extraFarePerKm === 'number'
          ? { extraFarePerKm: d.extraFarePerKm }
          : {}),
        ...(typeof d.foodBaseFare0To3Km === 'number'
          ? { foodBaseFare0To3Km: Math.max(5000, d.foodBaseFare0To3Km) }
          : {}),
        ...(typeof d.foodExtraFarePerKm === 'number'
          ? { foodExtraFarePerKm: d.foodExtraFarePerKm }
          : {}),
        ...(typeof d.deliveryBaseFare0To3Km === 'number'
          ? { deliveryBaseFare0To3Km: Math.max(5000, d.deliveryBaseFare0To3Km) }
          : {}),
        ...(typeof d.deliveryExtraFarePerKm === 'number'
          ? { deliveryExtraFarePerKm: d.deliveryExtraFarePerKm }
          : {}),
        ...(typeof d.feeTier1Max3Km === 'number'
          ? { feeTier1Max3Km: Math.max(0, d.feeTier1Max3Km) }
          : {}),
        ...(typeof d.feeTier2Max7Km === 'number'
          ? { feeTier2Max7Km: Math.max(0, d.feeTier2Max7Km) }
          : {}),
        ...(typeof d.feeTier3Under12Km === 'number'
          ? { feeTier3Under12Km: Math.max(0, d.feeTier3Under12Km) }
          : {}),
        ...(typeof d.feeTier4Above12Km === 'number'
          ? { feeTier4Above12Km: Math.max(0, d.feeTier4Above12Km) }
          : {}),
        ...(typeof d.serviceFee0To2Km === 'number'
          ? { serviceFee0To2Km: Math.max(0, d.serviceFee0To2Km) }
          : {}),
        ...(typeof d.serviceFee2To3_5Km === 'number'
          ? { serviceFee2To3_5Km: Math.max(0, d.serviceFee2To3_5Km) }
          : {}),
        ...(typeof d.serviceFee3_5To5_8Km === 'number'
          ? { serviceFee3_5To5_8Km: Math.max(0, d.serviceFee3_5To5_8Km) }
          : {}),
        ...(typeof d.serviceFee5_8To14Km === 'number'
          ? { serviceFee5_8To14Km: Math.max(0, d.serviceFee5_8To14Km) }
          : {}),
        ...(typeof d.serviceFee14To17Km === 'number'
          ? { serviceFee14To17Km: Math.max(0, d.serviceFee14To17Km) }
          : {}),
        ...(typeof d.serviceFee17To18_6Km === 'number'
          ? { serviceFee17To18_6Km: Math.max(0, d.serviceFee17To18_6Km) }
          : {}),
        ...(typeof d.serviceFeeAbove18_6Km === 'number'
          ? { serviceFeeAbove18_6Km: Math.max(0, d.serviceFeeAbove18_6Km) }
          : {}),
        ...(Array.isArray(d.landmarks)
          ? {
              landmarks: d.landmarks
                .filter(
                  (l): l is SekayuLandmark =>
                    Boolean(l) &&
                    typeof l.name === 'string' &&
                    typeof l.area === 'string' &&
                    typeof l.lat === 'number' &&
                    typeof l.lng === 'number'
                )
                .slice(0, 50),
            }
          : {}),
        ...(Array.isArray(d.foodMenu) && d.foodMenu.length > 0
          ? {
              foodMenu: d.foodMenu
                .filter(
                  (f): f is FoodMenuItem =>
                    Boolean(f) &&
                    typeof f.id === 'string' &&
                    typeof f.name === 'string' &&
                    typeof f.price === 'number'
                )
                .map((item) => {
                  const fallback = DEFAULT_FOOD_MENU.find((df) => df.id === item.id);
                  return {
                    ...fallback,
                    ...item,
                    imageUrl: item.imageUrl || fallback?.imageUrl,
                    storeName: item.storeName || fallback?.storeName,
                    location: item.location || fallback?.location,
                  };
                })
                .slice(0, 50),
            }
          : {}),
        ...(typeof d.adminPin === 'string' && d.adminPin.trim()
          ? { adminPin: d.adminPin.trim() }
          : {}),
      });
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, path);
    }
  );
}

export async function saveAppSettingsToFirestore(
  user: User,
  config: AppConfig
): Promise<AppConfig> {
  const path = 'appSettings/public';
  const uid = sanitizeId(auth.currentUser?.uid || user.uid);
  const clampFee = (v: unknown, fallback: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(0, Math.round(n)) : fallback;
  };
  const clampMinNumber = (v: unknown, min: number, fallback: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(min, n) : fallback;
  };

  const cleanLandmarks = (config.landmarks || [])
    .slice(0, 50)
    .map((l) => {
      const rawLat = Number(l?.lat);
      const rawLng = Number(l?.lng);
      const lat =
        Number.isFinite(rawLat) && isWithinIndonesia(rawLat, rawLng)
          ? rawLat
          : -2.8886;
      const lng =
        Number.isFinite(rawLng) && isWithinIndonesia(lat, rawLng)
          ? rawLng
          : 103.8414;
      return {
        name: clampStr(l?.name, 120, 'Sekayu'),
        area: clampStr(l?.area, 120, 'Sekayu'),
        lat,
        lng,
      };
    });

  const cleanFoodMenu = (config.foodMenu || []).slice(0, 50).map((f, idx) => {
    const item: Record<string, unknown> = {
      id: clampStr(f?.id, 80, `menu_${idx + 1}`),
      name: clampStr(f?.name, 140, 'Menu MUBA.JEK'),
      category: clampStr(f?.category, 80, 'Kuliner'),
      price: clampFee(f?.price, 0),
      description: clampStr(f?.description, 500, ''),
    };
    if (
      typeof f?.imageUrl === 'string' &&
      isRemoteOrAssetUrl(f.imageUrl) &&
      f.imageUrl.length <= 500
    ) {
      item.imageUrl = f.imageUrl;
    }
    if (typeof f?.storeName === 'string' && f.storeName.trim()) {
      item.storeName = clampStr(f.storeName, 140);
    }
    if (f?.location && typeof f.location === 'object') {
      const locLat = Number(f.location.lat);
      const locLng = Number(f.location.lng);
      item.location = {
        village: clampStr(f.location.village, 100),
        district: clampStr(f.location.district, 100),
        cityRegency: clampStr(f.location.cityRegency, 100),
        province: clampStr(f.location.province, 100),
        ...(Number.isFinite(locLat) ? { lat: locLat } : {}),
        ...(Number.isFinite(locLng) ? { lng: locLng } : {}),
      };
    }
    return item;
  });

  const payload: Record<string, unknown> = {
    appName: clampStr(config.appName, 60, 'MUBA.JEK'),
    regionLabel: clampStr(config.regionLabel, 120, 'Sekayu, Musi Banyuasin'),
    heroTitle: clampStr(config.heroTitle, 140, 'Ojek Online Indonesia — MUBA.JEK'),
    heroSubtitle: clampStr(config.heroSubtitle, 400, 'Layanan BIKE dan DELIVERY.'),
    adminDanaNumber: clampStr(config.adminDanaNumber, 32, '083801600285'),
    adminBriBankName: clampStr(config.adminBriBankName, 32, 'BRI'),
    adminBriAccountNumber: clampStr(config.adminBriAccountNumber, 40, '016401161749503'),
    adminName: clampStr(config.adminName, 80, 'FERRY PADLI'),
    adminRole: clampStr(config.adminRole, 60, 'ADMIN MUBA.JEK'),
    baseFare0To3Km: clampMinNumber(config.baseFare0To3Km, 5000, 5000),
    extraFarePerKm: clampMinNumber(config.extraFarePerKm, 0, 2000),
    foodBaseFare0To3Km: clampMinNumber(config.foodBaseFare0To3Km, 5000, 5000),
    foodExtraFarePerKm: clampMinNumber(config.foodExtraFarePerKm, 0, 2000),
    deliveryBaseFare0To3Km: clampMinNumber(config.deliveryBaseFare0To3Km, 5000, 5000),
    deliveryExtraFarePerKm: clampMinNumber(config.deliveryExtraFarePerKm, 0, 2000),
    feeTier1Max3Km: clampFee(config.serviceFee0To2Km, 1000),
    feeTier2Max7Km: clampFee(config.serviceFee2To3_5Km, 2000),
    feeTier3Under12Km: clampFee(config.serviceFee3_5To5_8Km, 3000),
    feeTier4Above12Km: clampFee(config.serviceFeeAbove18_6Km, 10000),
    serviceFee0To2Km: clampFee(config.serviceFee0To2Km, 1000),
    serviceFee2To3_5Km: clampFee(config.serviceFee2To3_5Km, 2000),
    serviceFee3_5To5_8Km: clampFee(config.serviceFee3_5To5_8Km, 3000),
    serviceFee5_8To14Km: clampFee(config.serviceFee5_8To14Km, 5000),
    serviceFee14To17Km: clampFee(config.serviceFee14To17Km, 6000),
    serviceFee17To18_6Km: clampFee(config.serviceFee17To18_6Km, 7000),
    serviceFeeAbove18_6Km: clampFee(config.serviceFeeAbove18_6Km, 10000),
    landmarks: cleanLandmarks,
    foodMenu: cleanFoodMenu,
    updatedByUid: uid,
    updatedAt: serverTimestamp(),
  };

  if (
    typeof config.logoUrl === 'string' &&
    isRemoteOrAssetUrl(config.logoUrl) &&
    config.logoUrl.length <= 500
  ) {
    payload.logoUrl = config.logoUrl;
  }
  if (
    typeof config.qrisImageUrl === 'string' &&
    isRemoteOrAssetUrl(config.qrisImageUrl) &&
    config.qrisImageUrl.length <= 500
  ) {
    payload.qrisImageUrl = config.qrisImageUrl;
  }
  if (typeof config.adminPin === 'string' && config.adminPin.trim()) {
    payload.adminPin = clampStr(config.adminPin, 64);
  }

  try {
    const settingsRef = doc(db, 'appSettings', 'public');
    await setDoc(settingsRef, payload, { merge: true });
    const refetched = await getDoc(settingsRef).catch(() => null);
    if (refetched && refetched.exists()) {
      const d = refetched.data() as Partial<AppConfig>;
      return {
        ...config,
        ...d,
        landmarks: Array.isArray(d.landmarks) ? d.landmarks : cleanLandmarks,
      };
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
  return {
    ...config,
    landmarks: cleanLandmarks,
  };
}

export async function readAdminPinFromFirestore(): Promise<{
  exists: boolean;
  adminPin: string;
}> {
  const path = 'appSettings/public';
  try {
    const snap = await getDoc(doc(db, 'appSettings', 'public'));
    if (!snap.exists()) {
      return { exists: false, adminPin: '' };
    }
    const data = snap.data() as { adminPin?: unknown };
    const adminPin =
      typeof data?.adminPin === 'string' ? data.adminPin.trim() : '';
    return { exists: true, adminPin };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveAdminPinToFirestore(
  user: User,
  newPin: string
): Promise<string> {
  const path = 'appSettings/public';
  const uid = sanitizeId(auth.currentUser?.uid || user.uid);
  const cleanPin = clampStr(newPin, 64);
  const settingsRef = doc(db, 'appSettings', 'public');

  try {
    const snap = await getDoc(settingsRef);
    const requiredKeys = [
      'appName',
      'regionLabel',
      'heroTitle',
      'heroSubtitle',
      'adminDanaNumber',
      'adminBriBankName',
      'adminBriAccountNumber',
      'adminName',
      'adminRole',
      'baseFare0To3Km',
      'extraFarePerKm',
      'foodBaseFare0To3Km',
      'foodExtraFarePerKm',
      'deliveryBaseFare0To3Km',
      'deliveryExtraFarePerKm',
      'feeTier1Max3Km',
      'feeTier2Max7Km',
      'feeTier3Under12Km',
      'feeTier4Above12Km',
    ];
    const existingData = snap.exists()
      ? (snap.data() as Record<string, unknown>)
      : null;
    const hasAllRequired =
      existingData !== null &&
      requiredKeys.every((key) => existingData[key] !== undefined);

    if (hasAllRequired) {
      await setDoc(
        settingsRef,
        {
          adminPin: cleanPin,
          updatedByUid: uid,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      return cleanPin;
    }

    await saveAppSettingsToFirestore(user, {
      ...DEFAULT_APP_CONFIG,
      ...(existingData ? (existingData as Partial<AppConfig>) : {}),
      adminPin: cleanPin,
    });
    return cleanPin;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function ensureDefaultAppSettingsInFirestore(
  adminUser: User,
  defaults: AppConfig = DEFAULT_APP_CONFIG
): Promise<void> {
  try {
    const snap = await getDoc(doc(db, 'appSettings', 'public'));
    if (!snap.exists()) {
      await saveAppSettingsToFirestore(adminUser, defaults);
      return;
    }
    const existing = snap.data() as Partial<AppConfig>;
    if (
      !Array.isArray(existing.landmarks) ||
      existing.landmarks.length === 0 ||
      !Array.isArray(existing.foodMenu) ||
      existing.foodMenu.length === 0
    ) {
      await saveAppSettingsToFirestore(adminUser, {
        ...defaults,
        ...existing,
        appName: clampStr(existing.appName, 60, defaults.appName),
        regionLabel: clampStr(existing.regionLabel, 120, defaults.regionLabel),
        heroTitle: clampStr(existing.heroTitle, 140, defaults.heroTitle),
        heroSubtitle: clampStr(existing.heroSubtitle, 400, defaults.heroSubtitle),
        adminDanaNumber: clampStr(existing.adminDanaNumber, 32, defaults.adminDanaNumber),
        adminBriBankName: clampStr(existing.adminBriBankName, 32, defaults.adminBriBankName),
        adminBriAccountNumber: clampStr(existing.adminBriAccountNumber, 40, defaults.adminBriAccountNumber),
        adminName: clampStr(existing.adminName, 80, defaults.adminName),
        adminRole: clampStr(existing.adminRole, 60, defaults.adminRole),
        landmarks:
          Array.isArray(existing.landmarks) && existing.landmarks.length > 0
            ? existing.landmarks
            : defaults.landmarks,
        foodMenu:
          Array.isArray(existing.foodMenu) && existing.foodMenu.length > 0
            ? existing.foodMenu
            : defaults.foodMenu,
      });
    }
  } catch {
    // Non-fatal auto-bootstrap
  }
}

function compactFotoMenuForFirestore(rawUrl: unknown): string {
  if (typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 350) return '';
  if (
    trimmed.startsWith('/') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://')
  ) {
    return trimmed;
  }
  return '';
}

function sanitizePesanColumnItems(
  items: PesanNamaMakananMinumanItem[] | undefined
): PesanNamaMakananMinumanItem[] {
  if (!Array.isArray(items)) return [];
  return items.slice(0, 25).map((item) => {
    const qty = Math.max(1, Math.min(100, Math.round(Number(item.qty) || 1)));
    const hargaMenu = Math.max(0, Math.round(Number(item.hargaMenu) || 0));
    const fotoMenu = compactFotoMenuForFirestore(item.fotoMenu);
    return {
      ...(item.id ? { id: clampStr(item.id, 80, 'item') } : {}),
      namaMenu: clampStr(item.namaMenu, 140, 'Menu'),
      fotoMenu,
      hargaMenu,
      qty,
      catatan: clampStr(item.catatan || '', 220),
      subtotal: hargaMenu * qty,
      ...(item.isManual === true ? { isManual: true } : {}),
      ...(item.isOfficialPrice === true ? { isOfficialPrice: true } : {}),
      ...(item.storeName ? { storeName: clampStr(item.storeName, 120) } : {}),
    };
  });
}

function mapPesanColumnItemsFromDoc(
  raw: unknown
): PesanNamaMakananMinumanItem[] {
  if (!Array.isArray(raw)) return [];
  const out: PesanNamaMakananMinumanItem[] = [];
  raw.forEach((entry) => {
    if (!entry || typeof entry !== 'object') return;
    const obj = entry as Record<string, unknown>;
    const namaMenu =
      typeof obj.namaMenu === 'string' ? obj.namaMenu.trim() : '';
    if (!namaMenu) return;
    const qty = Math.max(1, Math.min(100, Math.round(Number(obj.qty) || 1)));
    const hargaMenu = Math.max(0, Math.round(Number(obj.hargaMenu) || 0));
    const subtotal =
      typeof obj.subtotal === 'number' && Number.isFinite(obj.subtotal)
        ? Math.max(0, Math.round(obj.subtotal))
        : hargaMenu * qty;
    out.push({
      id: typeof obj.id === 'string' ? obj.id : undefined,
      namaMenu,
      fotoMenu: typeof obj.fotoMenu === 'string' ? obj.fotoMenu : '',
      hargaMenu,
      qty,
      catatan: typeof obj.catatan === 'string' ? obj.catatan : '',
      subtotal,
      isManual: obj.isManual === true,
      isOfficialPrice: obj.isOfficialPrice === true,
      storeName:
        typeof obj.storeName === 'string' ? obj.storeName : undefined,
    });
  });
  return out;
}

function convertPesanItemsToOrderedFoodItems(
  items: PesanNamaMakananMinumanItem[]
): OrderedFoodItem[] {
  return items.map((it, idx) => ({
    id: it.id || `pesan-${idx}`,
    name: it.namaMenu,
    price: it.hargaMenu,
    quantity: it.qty,
    storeName: it.storeName,
    imageUrl: it.fotoMenu || undefined,
    note: it.catatan || undefined,
    isManual: it.isManual,
  }));
}

function mapOrderDoc(data: Record<string, unknown>, docId: string): Order {
  const pickupLat = typeof data.pickupLat === 'number' ? data.pickupLat : undefined;
  const pickupLng = typeof data.pickupLng === 'number' ? data.pickupLng : undefined;
  const destLat = typeof data.destLat === 'number' ? data.destLat : undefined;
  const destLng = typeof data.destLng === 'number' ? data.destLng : undefined;
  const customerLat =
    typeof data.customerLat === 'number' ? data.customerLat : undefined;
  const customerLng =
    typeof data.customerLng === 'number' ? data.customerLng : undefined;

  const safeDistanceKm = Math.max(
    0.1,
    Number(data.distanceKM ?? data.distanceKm ?? 1) || 1
  );
  const resolvedFare =
    typeof data.price === 'number' && data.price >= 5000
      ? data.price
      : typeof data.fareAmount === 'number' && data.fareAmount >= 5000
        ? data.fareAmount
        : calculateFare(safeDistanceKm);

  return {
    id: String(data.id || docId),
    orderCode: String(data.orderCode || 'MJ-0000'),
    customerUid: typeof data.customerUid === 'string' ? data.customerUid : undefined,
    customerId:
      typeof data.customerId === 'string'
        ? data.customerId
        : typeof data.customerUid === 'string'
          ? data.customerUid
          : undefined,
    driverUid: typeof data.driverUid === 'string' ? data.driverUid : undefined,
    driverId:
      typeof data.driverId === 'string'
        ? data.driverId
        : typeof data.driverUid === 'string' && data.driverUid
          ? data.driverUid
          : null,
    driverName: typeof data.driverName === 'string' ? data.driverName : undefined,
    driverPhone: typeof data.driverPhone === 'string' ? data.driverPhone : undefined,
    driverDistanceMeters:
      typeof data.driverDistanceMeters === 'number'
        ? data.driverDistanceMeters
        : undefined,
    serviceType: data.serviceType === 'DELIVERY' ? 'DELIVERY' : 'BIKE',
    cityName: String(data.cityName || 'Sekayu'),
    customerName: String(data.customerName || 'Penumpang'),
    customerPhone: String(data.customerPhone || ''),
    pickupAddress: String(data.pickupAddress || ''),
    destinationAddress: String(data.destinationAddress || data.destAddress || ''),
    destAddress:
      typeof data.destAddress === 'string' && data.destAddress
        ? data.destAddress
        : String(data.destinationAddress || ''),
    pickupCoords:
      pickupLat !== undefined && pickupLng !== undefined
        ? { lat: pickupLat, lng: pickupLng }
        : undefined,
    destinationCoords:
      destLat !== undefined && destLng !== undefined
        ? { lat: destLat, lng: destLng }
        : undefined,
    customerCoords:
      customerLat !== undefined && customerLng !== undefined
        ? { lat: customerLat, lng: customerLng }
        : undefined,
    distanceKm: safeDistanceKm,
    distanceKM: safeDistanceKm,
    distanceSource:
      data.distanceSource === 'osrm_openstreetmap' ||
      data.distanceSource === 'google_distance_matrix' ||
      data.distanceSource === 'google_routes' ||
      data.distanceSource === 'haversine_gps'
        ? data.distanceSource
        : undefined,
    mapyangdipakai:
      data.mapProvider === 'Google' || data.mapyangdipakai === 'Google'
        ? 'Google'
        : 'osm',
    mapProvider:
      data.mapProvider === 'Google' || data.mapyangdipakai === 'Google'
        ? 'Google'
        : 'osm',
    measurementId:
      typeof data.measurementId === 'string' ? data.measurementId : undefined,
    distanceProof:
      typeof data.distanceProof === 'string' ? data.distanceProof : undefined,
    fareAmount: resolvedFare,
    price: resolvedFare,
    priceLocked: data.priceLocked === true,
    foodItems: Array.isArray(data.foodItems)
      ? (data.foodItems as OrderedFoodItem[])
      : [],
    foodTotalAmount: Number(data.foodTotalAmount || 0),
    foodItemsSummary:
      typeof data.foodItemsSummary === 'string'
        ? data.foodItemsSummary
        : undefined,
    pesanNamaMakananMinuman: mapPesanColumnItemsFromDoc(
      data.pesanNamaMakananMinuman
    ),
    pesanManual:
      typeof data.pesanManual === 'string' ? data.pesanManual : undefined,
    restoLat: typeof data.restoLat === 'number' ? data.restoLat : pickupLat,
    restoLng: typeof data.restoLng === 'number' ? data.restoLng : pickupLng,
    jarakKM: safeDistanceKm,
    ongkosKirim:
      typeof data.ongkosKirim === 'number' ? data.ongkosKirim : resolvedFare,
    totalBayar:
      typeof data.totalBayar === 'number'
        ? data.totalBayar
        : resolvedFare + Number(data.foodTotalAmount || 0),
    statusOrder:
      typeof data.statusOrder === 'string' ? data.statusOrder : undefined,
    sourceMenu:
      typeof data.sourceMenu === 'string' ? data.sourceMenu : undefined,
    customerNama:
      typeof data.customerNama === 'string'
        ? data.customerNama
        : String(data.customerName || 'Penumpang'),
    deliveryNote:
      typeof data.deliveryNote === 'string' ? data.deliveryNote : undefined,
    serviceFeeAmount:
      typeof data.serviceFeeAmount === 'number' && Number.isFinite(data.serviceFeeAmount)
        ? Math.max(0, data.serviceFeeAmount)
        : 0,
    serviceFeePaid: Boolean(data.serviceFeePaid),
    paymentProofUrl: '',
    paymentProofStatus:
      typeof data.paymentProofStatus === 'string' ? data.paymentProofStatus : undefined,
    paymentMethod: (data.paymentMethod as PaymentMethodChoice) || 'QRIS DANA',
    mencariPesan: data.mencariPesan === 'sekarang' ? 'sekarang' : undefined,
    status: (data.status as OrderStatus) || 'mencari-driver',
    createdAt: toIsoString(data.createdAt),
    updatedAt: data.updatedAt ? toIsoString(data.updatedAt) : undefined,
    acceptedAt:
      typeof data.acceptedAt === 'string' && data.acceptedAt
        ? data.acceptedAt
        : undefined,
    completedAt:
      typeof data.completedAt === 'string' && data.completedAt
        ? data.completedAt
        : undefined,
    cancelledAt:
      typeof data.cancelledAt === 'string' && data.cancelledAt
        ? data.cancelledAt
        : undefined,
    cancelReason:
      typeof data.cancelReason === 'string' && data.cancelReason
        ? data.cancelReason
        : undefined,
    patokanJemputBike:
      typeof data.patokanJemputBike === 'string' && data.patokanJemputBike.trim()
        ? sanitizePatokanForSave(data.patokanJemputBike)
        : undefined,
    patokanJemputBikeUpdatedAt: data.patokanJemputBikeUpdatedAt
      ? toIsoString(data.patokanJemputBikeUpdatedAt)
      : undefined,
    patokanTujuanBike:
      typeof data.patokanTujuanBike === 'string' && data.patokanTujuanBike.trim()
        ? sanitizePatokanForSave(data.patokanTujuanBike)
        : undefined,
    patokanTujuanBikeUpdatedAt: data.patokanTujuanBikeUpdatedAt
      ? toIsoString(data.patokanTujuanBikeUpdatedAt)
      : undefined,
    patokanRestoGoFood:
      typeof data.patokanRestoGoFood === 'string' && data.patokanRestoGoFood.trim()
        ? sanitizePatokanForSave(data.patokanRestoGoFood)
        : undefined,
    patokanRestoGoFoodUpdatedAt: data.patokanRestoGoFoodUpdatedAt
      ? toIsoString(data.patokanRestoGoFoodUpdatedAt)
      : undefined,
    patokanTujuanGoFood:
      typeof data.patokanTujuanGoFood === 'string' && data.patokanTujuanGoFood.trim()
        ? sanitizePatokanForSave(data.patokanTujuanGoFood)
        : undefined,
    patokanTujuanGoFoodUpdatedAt: data.patokanTujuanGoFoodUpdatedAt
      ? toIsoString(data.patokanTujuanGoFoodUpdatedAt)
      : undefined,
  };
}

export function subscribeCustomerOrders(
  uid: string,
  onOrders: (orders: Order[]) => void
): () => void {
  const path = 'orders';
  const q = query(collection(db, 'orders'), where('customerUid', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) =>
        mapOrderDoc(d.data() as Record<string, unknown>, d.id)
      );
      items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      onOrders(items);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

const syncedLegacyDriverOrderIds = new Set<string>();

async function syncLegacyOrderDriverFieldsToFirestore(
  orderIdRaw: string,
  rawData: Record<string, unknown>,
  preferredUid?: string
): Promise<void> {
  const orderId = sanitizeId(orderIdRaw);
  const rawDriverUid =
    typeof rawData.driverUid === 'string' ? rawData.driverUid.trim() : '';
  const rawDriverId =
    typeof rawData.driverId === 'string' ? rawData.driverId.trim() : '';

  let canonicalUid = '';
  if (
    preferredUid &&
    (rawDriverUid === preferredUid || rawDriverId === preferredUid)
  ) {
    canonicalUid = preferredUid;
  } else if (rawDriverUid) {
    canonicalUid = rawDriverUid;
  } else if (rawDriverId && !rawDriverId.includes(' ')) {
    canonicalUid = rawDriverId;
  }

  if (!canonicalUid) return;

  const dedupeKey = `${orderId}:${canonicalUid}`;
  if (syncedLegacyDriverOrderIds.has(dedupeKey)) return;
  syncedLegacyDriverOrderIds.add(dedupeKey);

  try {
    if (rawDriverUid !== canonicalUid || rawDriverId !== canonicalUid) {
      await updateDoc(doc(db, 'orders', orderId), {
        driverUid: canonicalUid,
        driverId: canonicalUid,
        updatedAt: serverTimestamp(),
      });
    }
    const dispatchRef = doc(db, 'openDispatch', orderId);
    const dispatchSnap = await getDoc(dispatchRef);
    if (dispatchSnap.exists()) {
      const dispatchData = dispatchSnap.data() as Record<string, unknown>;
      const dispatchStatus = String(dispatchData.status || '');
      const dUid =
        typeof dispatchData.driverUid === 'string'
          ? dispatchData.driverUid.trim()
          : '';
      const dId =
        typeof dispatchData.driverId === 'string'
          ? dispatchData.driverId.trim()
          : '';
      if (
        dispatchStatus !== 'dibatalkan' &&
        (dUid !== canonicalUid || dId !== canonicalUid)
      ) {
        await updateDoc(dispatchRef, {
          driverUid: canonicalUid,
          driverId: canonicalUid,
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch {
    // Best-effort legacy backfill; retry if needed on explicit completion
    syncedLegacyDriverOrderIds.delete(dedupeKey);
  }
}

export function subscribeDriverAssignedOrders(
  uid: string,
  onOrders: (orders: Order[]) => void
): () => void {
  const path = 'orders';
  const byDriverUid = new Map<string, Order>();
  const byDriverId = new Map<string, Order>();

  const emitMerged = () => {
    const merged = new Map<string, Order>();
    byDriverId.forEach((order, id) => merged.set(id, order));
    byDriverUid.forEach((order, id) => merged.set(id, order));
    const items = Array.from(merged.values());
    items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    onOrders(items);
  };

  const qByUid = query(collection(db, 'orders'), where('driverUid', '==', uid));
  const qById = query(collection(db, 'orders'), where('driverId', '==', uid));

  const unsubUid = onSnapshot(
    qByUid,
    (snap) => {
      byDriverUid.clear();
      snap.docs.forEach((d) => {
        const raw = d.data() as Record<string, unknown>;
        void syncLegacyOrderDriverFieldsToFirestore(d.id, raw, uid);
        const mapped = mapOrderDoc(raw, d.id);
        byDriverUid.set(mapped.id, mapped);
      });
      emitMerged();
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );

  const unsubId = onSnapshot(
    qById,
    (snap) => {
      byDriverId.clear();
      snap.docs.forEach((d) => {
        const raw = d.data() as Record<string, unknown>;
        void syncLegacyOrderDriverFieldsToFirestore(d.id, raw, uid);
        const mapped = mapOrderDoc(raw, d.id);
        byDriverId.set(mapped.id, mapped);
      });
      emitMerged();
    },
    () => {
      // Non-fatal fallback if only driverUid query returns results
    }
  );

  return () => {
    unsubUid();
    unsubId();
  };
}

export function subscribeSingleOpenDispatch(
  orderIdRaw: string,
  onDispatch: (order: Order | null) => void
): () => void {
  const orderId = sanitizeId(orderIdRaw);
  const path = `openDispatch/${orderId}`;
  return onSnapshot(
    doc(db, 'openDispatch', orderId),
    (snap) => {
      if (!snap.exists()) {
        onDispatch(null);
        return;
      }
      const data = snap.data() as Record<string, unknown>;
      const pickupLat =
        typeof data.pickupLat === 'number' ? data.pickupLat : undefined;
      const pickupLng =
        typeof data.pickupLng === 'number' ? data.pickupLng : undefined;
      const customerLat =
        typeof data.customerLat === 'number' ? data.customerLat : undefined;
      const customerLng =
        typeof data.customerLng === 'number' ? data.customerLng : undefined;

      const safeDistKm = Math.max(
        0.1,
        Number(data.distanceKM ?? data.distanceKm ?? 1) || 1
      );
      const lockedFare =
        typeof data.price === 'number' && data.price >= 5000
          ? data.price
          : typeof data.fareAmount === 'number' && data.fareAmount >= 5000
            ? data.fareAmount
            : calculateFare(safeDistKm);

      onDispatch({
        id: String(data.orderId || snap.id),
        orderCode: String(data.orderCode || 'MJ-0000'),
        customerUid:
          typeof data.customerUid === 'string' ? data.customerUid : undefined,
        customerId:
          typeof data.customerId === 'string'
            ? data.customerId
            : typeof data.customerUid === 'string'
              ? data.customerUid
              : undefined,
        driverUid:
          typeof data.driverUid === 'string' ? data.driverUid : '',
        driverId:
          typeof data.driverId === 'string'
            ? data.driverId
            : typeof data.driverUid === 'string' && data.driverUid
              ? data.driverUid
              : null,
        assignedDriverName:
          typeof data.assignedDriverName === 'string'
            ? data.assignedDriverName
            : undefined,
        priorityDriverUid:
          typeof data.priorityDriverUid === 'string'
            ? data.priorityDriverUid
            : '',
        priorityDriverName:
          typeof data.priorityDriverName === 'string'
            ? data.priorityDriverName
            : '',
        turnStartedAt: data.turnStartedAt
          ? toIsoString(data.turnStartedAt)
          : undefined,
        skippedDriverUids: Array.isArray(data.skippedDriverUids)
          ? data.skippedDriverUids.filter(
              (v): v is string => typeof v === 'string'
            )
          : [],
        serviceType: data.serviceType === 'DELIVERY' ? 'DELIVERY' : 'BIKE',
        cityName: String(data.cityName || 'Sekayu'),
        customerName: 'Penumpang MUBA.JEK',
        customerPhone: '',
        pickupAddress: String(data.pickupAddress || ''),
        destinationAddress: String(
          data.destinationAddress || data.destAddress || ''
        ),
        destAddress:
          typeof data.destAddress === 'string' && data.destAddress
            ? data.destAddress
            : String(data.destinationAddress || ''),
        pickupCoords:
          pickupLat !== undefined && pickupLng !== undefined
            ? { lat: pickupLat, lng: pickupLng }
            : undefined,
        customerCoords:
          customerLat !== undefined && customerLng !== undefined
            ? { lat: customerLat, lng: customerLng }
            : undefined,
        distanceKm: safeDistKm,
        distanceKM: safeDistKm,
        distanceSource:
          data.distanceSource === 'osrm_openstreetmap' ||
          data.distanceSource === 'google_distance_matrix' ||
          data.distanceSource === 'google_routes' ||
          data.distanceSource === 'haversine_gps'
            ? data.distanceSource
            : undefined,
        mapyangdipakai:
          data.mapProvider === 'Google' || data.mapyangdipakai === 'Google'
            ? 'Google'
            : 'osm',
        mapProvider:
          data.mapProvider === 'Google' || data.mapyangdipakai === 'Google'
            ? 'Google'
            : 'osm',
        fareAmount: lockedFare,
        price: lockedFare,
        priceLocked: data.priceLocked === true,
        foodItems: (() => {
          const mappedPesan = mapPesanColumnItemsFromDoc(
            data.pesanNamaMakananMinuman
          );
          if (Array.isArray(data.foodItems) && data.foodItems.length > 0) {
            return data.foodItems as OrderedFoodItem[];
          }
          return mappedPesan.length > 0
            ? convertPesanItemsToOrderedFoodItems(mappedPesan)
            : [];
        })(),
        foodItemsSummary:
          typeof data.foodItemsSummary === 'string'
            ? data.foodItemsSummary
            : undefined,
        pesanNamaMakananMinuman: mapPesanColumnItemsFromDoc(
          data.pesanNamaMakananMinuman
        ),
        pesanManual:
          typeof data.pesanManual === 'string' ? data.pesanManual : undefined,
        jarakKM: safeDistKm,
        ongkosKirim: lockedFare,
        totalBayar:
          typeof data.totalBayar === 'number'
            ? data.totalBayar
            : lockedFare + Number(data.foodTotalAmount || 0),
        statusOrder:
          typeof data.statusOrder === 'string' ? data.statusOrder : undefined,
        foodTotalAmount: Number(data.foodTotalAmount || 0),
        serviceFeeAmount:
          typeof data.serviceFeeAmount === 'number' && Number.isFinite(data.serviceFeeAmount)
            ? Math.max(0, data.serviceFeeAmount)
            : 0,
        serviceFeePaid: true,
        paymentProofUrl: '',
        paymentMethod:
          (data.paymentMethod as PaymentMethodChoice) || 'QRIS DANA',
        status: (data.status as OrderStatus) || 'mencari-driver',
        createdAt: toIsoString(data.createdAt),
        updatedAt: data.updatedAt ? toIsoString(data.updatedAt) : undefined,
        completedAt:
          typeof data.completedAt === 'string' && data.completedAt
            ? data.completedAt
            : undefined,
        cancelledAt:
          typeof data.cancelledAt === 'string' && data.cancelledAt
            ? data.cancelledAt
            : undefined,
        cancelReason:
          typeof data.cancelReason === 'string' && data.cancelReason
            ? data.cancelReason
            : undefined,
        patokanJemputBike:
          typeof data.patokanJemputBike === 'string' && data.patokanJemputBike.trim()
            ? sanitizePatokanForSave(data.patokanJemputBike)
            : undefined,
        patokanJemputBikeUpdatedAt: data.patokanJemputBikeUpdatedAt
          ? toIsoString(data.patokanJemputBikeUpdatedAt)
          : undefined,
        patokanTujuanBike:
          typeof data.patokanTujuanBike === 'string' && data.patokanTujuanBike.trim()
            ? sanitizePatokanForSave(data.patokanTujuanBike)
            : undefined,
        patokanTujuanBikeUpdatedAt: data.patokanTujuanBikeUpdatedAt
          ? toIsoString(data.patokanTujuanBikeUpdatedAt)
          : undefined,
        patokanRestoGoFood:
          typeof data.patokanRestoGoFood === 'string' && data.patokanRestoGoFood.trim()
            ? sanitizePatokanForSave(data.patokanRestoGoFood)
            : undefined,
        patokanRestoGoFoodUpdatedAt: data.patokanRestoGoFoodUpdatedAt
          ? toIsoString(data.patokanRestoGoFoodUpdatedAt)
          : undefined,
        patokanTujuanGoFood:
          typeof data.patokanTujuanGoFood === 'string' && data.patokanTujuanGoFood.trim()
            ? sanitizePatokanForSave(data.patokanTujuanGoFood)
            : undefined,
        patokanTujuanGoFoodUpdatedAt: data.patokanTujuanGoFoodUpdatedAt
          ? toIsoString(data.patokanTujuanGoFoodUpdatedAt)
          : undefined,
        isOpenDispatchOnly: true,
      });
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, path);
    }
  );
}

export function subscribeDriverOpenDispatch(
  currentUserUid: string,
  onResult: (result: OpenDispatchSnapshotResult) => void
): () => void {
  const path = 'openDispatch';
  const q = query(
    collection(db, 'openDispatch'),
    where('status', 'in', ['mencari-driver', 'menunggu', 'diterima driver'])
  );
  return onSnapshot(
    q,
    (snap) => {
      const openOrders: Order[] = [];
      const takenByOthers: Order[] = [];

      snap.docs.forEach((d) => {
        const data = d.data() as Record<string, unknown>;
        const pickupLat =
          typeof data.pickupLat === 'number' ? data.pickupLat : undefined;
        const pickupLng =
          typeof data.pickupLng === 'number' ? data.pickupLng : undefined;
        const destLat =
          typeof data.destLat === 'number' ? data.destLat : undefined;
        const destLng =
          typeof data.destLng === 'number' ? data.destLng : undefined;
        const customerLat =
          typeof data.customerLat === 'number' ? data.customerLat : undefined;
        const customerLng =
          typeof data.customerLng === 'number' ? data.customerLng : undefined;

        const status = (data.status as OrderStatus) || 'mencari-driver';
        const assignedUid =
          typeof data.driverUid === 'string' ? data.driverUid : '';

        const safeDistKm = Math.max(
          0.1,
          Number(data.distanceKM ?? data.distanceKm ?? 1) || 1
        );
        const lockedFare =
          typeof data.price === 'number' && data.price >= 5000
            ? data.price
            : typeof data.fareAmount === 'number' && data.fareAmount >= 5000
              ? data.fareAmount
              : calculateFare(safeDistKm);

        const mapped: Order = {
          id: String(data.orderId || d.id),
          orderCode: String(data.orderCode || 'MJ-0000'),
          customerUid:
            typeof data.customerUid === 'string' ? data.customerUid : undefined,
          customerId:
            typeof data.customerId === 'string'
              ? data.customerId
              : typeof data.customerUid === 'string'
                ? data.customerUid
                : undefined,
          driverUid: assignedUid,
          driverId:
            typeof data.driverId === 'string'
              ? data.driverId
              : assignedUid || null,
          assignedDriverName:
            typeof data.assignedDriverName === 'string'
              ? data.assignedDriverName
              : undefined,
          priorityDriverUid:
            typeof data.priorityDriverUid === 'string'
              ? data.priorityDriverUid
              : '',
          priorityDriverName:
            typeof data.priorityDriverName === 'string'
              ? data.priorityDriverName
              : '',
          turnStartedAt: data.turnStartedAt
            ? toIsoString(data.turnStartedAt)
            : undefined,
          skippedDriverUids: Array.isArray(data.skippedDriverUids)
            ? data.skippedDriverUids.filter(
                (v): v is string => typeof v === 'string'
              )
            : [],
          serviceType: data.serviceType === 'DELIVERY' ? 'DELIVERY' : 'BIKE',
          cityName: String(data.cityName || 'Sekayu'),
          customerName: 'Penumpang MUBA.JEK',
          customerPhone: 'Kontak terbuka setelah Terima Order',
          pickupAddress: String(
            data.pickupAddress || data.areaSummary || data.cityName || ''
          ),
          destinationAddress: String(
            data.destinationAddress || data.destAddress || 'Tujuan terkonfirmasi'
          ),
          destAddress:
            typeof data.destAddress === 'string' && data.destAddress
              ? data.destAddress
              : String(data.destinationAddress || 'Tujuan terkonfirmasi'),
          pickupCoords:
            pickupLat !== undefined && pickupLng !== undefined
              ? { lat: pickupLat, lng: pickupLng }
              : undefined,
          destinationCoords:
            destLat !== undefined && destLng !== undefined
              ? { lat: destLat, lng: destLng }
              : undefined,
          customerCoords:
            customerLat !== undefined && customerLng !== undefined
              ? { lat: customerLat, lng: customerLng }
              : undefined,
          distanceKm: safeDistKm,
          distanceKM: safeDistKm,
          distanceSource:
            data.distanceSource === 'osrm_openstreetmap' ||
            data.distanceSource === 'google_distance_matrix' ||
            data.distanceSource === 'google_routes' ||
            data.distanceSource === 'haversine_gps'
              ? data.distanceSource
              : undefined,
          mapyangdipakai:
            data.mapProvider === 'Google' || data.mapyangdipakai === 'Google'
              ? 'Google'
              : 'osm',
          mapProvider:
            data.mapProvider === 'Google' || data.mapyangdipakai === 'Google'
              ? 'Google'
              : 'osm',
          fareAmount: lockedFare,
          price: lockedFare,
          priceLocked: data.priceLocked === true,
          foodItems: (() => {
            const mappedPesan = mapPesanColumnItemsFromDoc(
              data.pesanNamaMakananMinuman
            );
            if (Array.isArray(data.foodItems) && data.foodItems.length > 0) {
              return data.foodItems as OrderedFoodItem[];
            }
            return mappedPesan.length > 0
              ? convertPesanItemsToOrderedFoodItems(mappedPesan)
              : [];
          })(),
          foodItemsSummary:
            typeof data.foodItemsSummary === 'string'
              ? data.foodItemsSummary
              : undefined,
          pesanNamaMakananMinuman: mapPesanColumnItemsFromDoc(
            data.pesanNamaMakananMinuman
          ),
          pesanManual:
            typeof data.pesanManual === 'string' ? data.pesanManual : undefined,
          jarakKM: safeDistKm,
          ongkosKirim: lockedFare,
          totalBayar:
            typeof data.totalBayar === 'number'
              ? data.totalBayar
              : lockedFare + Number(data.foodTotalAmount || 0),
          statusOrder:
            typeof data.statusOrder === 'string' ? data.statusOrder : undefined,
          foodTotalAmount: Number(data.foodTotalAmount || 0),
          deliveryNote:
            typeof data.deliveryNote === 'string'
              ? data.deliveryNote
              : undefined,
          serviceFeeAmount:
            typeof data.serviceFeeAmount === 'number' && Number.isFinite(data.serviceFeeAmount)
              ? Math.max(0, data.serviceFeeAmount)
              : 0,
          serviceFeePaid: true,
          paymentProofUrl: '',
          paymentMethod:
            (data.paymentMethod as PaymentMethodChoice) || 'QRIS DANA',
          status,
          createdAt: toIsoString(data.createdAt),
          updatedAt: data.updatedAt ? toIsoString(data.updatedAt) : undefined,
          completedAt:
            typeof data.completedAt === 'string' && data.completedAt
              ? data.completedAt
              : undefined,
          cancelledAt:
            typeof data.cancelledAt === 'string' && data.cancelledAt
              ? data.cancelledAt
              : undefined,
          cancelReason:
            typeof data.cancelReason === 'string' && data.cancelReason
              ? data.cancelReason
              : undefined,
          patokanJemputBike:
            typeof data.patokanJemputBike === 'string' && data.patokanJemputBike.trim()
              ? sanitizePatokanForSave(data.patokanJemputBike)
              : undefined,
          patokanJemputBikeUpdatedAt: data.patokanJemputBikeUpdatedAt
            ? toIsoString(data.patokanJemputBikeUpdatedAt)
            : undefined,
          patokanTujuanBike:
            typeof data.patokanTujuanBike === 'string' && data.patokanTujuanBike.trim()
              ? sanitizePatokanForSave(data.patokanTujuanBike)
              : undefined,
          patokanTujuanBikeUpdatedAt: data.patokanTujuanBikeUpdatedAt
            ? toIsoString(data.patokanTujuanBikeUpdatedAt)
            : undefined,
          patokanRestoGoFood:
            typeof data.patokanRestoGoFood === 'string' && data.patokanRestoGoFood.trim()
              ? sanitizePatokanForSave(data.patokanRestoGoFood)
              : undefined,
          patokanRestoGoFoodUpdatedAt: data.patokanRestoGoFoodUpdatedAt
            ? toIsoString(data.patokanRestoGoFoodUpdatedAt)
            : undefined,
          patokanTujuanGoFood:
            typeof data.patokanTujuanGoFood === 'string' && data.patokanTujuanGoFood.trim()
              ? sanitizePatokanForSave(data.patokanTujuanGoFood)
              : undefined,
          patokanTujuanGoFoodUpdatedAt: data.patokanTujuanGoFoodUpdatedAt
            ? toIsoString(data.patokanTujuanGoFoodUpdatedAt)
            : undefined,
          isOpenDispatchOnly: true,
        };

        if (status === 'diterima driver') {
          if (assignedUid && assignedUid !== currentUserUid) {
            takenByOthers.push(mapped);
          }
        } else if (status === 'dibatalkan') {
          if (!assignedUid || assignedUid === currentUserUid) {
            openOrders.push(mapped);
          }
        } else {
          openOrders.push(mapped);
        }
      });

      openOrders.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      takenByOthers.sort((a, b) =>
        (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt)
      );
      onResult({ openOrders, takenByOthers });
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export function subscribeDriverCancelledDispatch(
  currentUserUid: string,
  onCancelled: (orders: Order[]) => void
): () => void {
  const path = 'openDispatch';
  const q = query(
    collection(db, 'openDispatch'),
    where('status', '==', 'dibatalkan')
  );
  return onSnapshot(
    q,
    (snap) => {
      const items: Order[] = [];
      snap.docs.forEach((d) => {
        const data = d.data() as Record<string, unknown>;
        const assignedUid =
          typeof data.driverUid === 'string' ? data.driverUid : '';
        if (assignedUid && assignedUid !== currentUserUid) return;

        const safeDistKm = Math.max(
          0.1,
          Number(data.distanceKM ?? data.distanceKm ?? 1) || 1
        );
        const lockedFare =
          typeof data.price === 'number' && data.price >= 5000
            ? data.price
            : typeof data.fareAmount === 'number' && data.fareAmount >= 5000
              ? data.fareAmount
              : calculateFare(safeDistKm);

        items.push({
          id: String(data.orderId || d.id),
          orderCode: String(data.orderCode || 'MJ-0000'),
          customerUid:
            typeof data.customerUid === 'string' ? data.customerUid : undefined,
          customerId:
            typeof data.customerId === 'string'
              ? data.customerId
              : typeof data.customerUid === 'string'
                ? data.customerUid
                : undefined,
          driverUid: assignedUid,
          driverId:
            typeof data.driverId === 'string'
              ? data.driverId
              : assignedUid || null,
          assignedDriverName:
            typeof data.assignedDriverName === 'string'
              ? data.assignedDriverName
              : undefined,
          serviceType: data.serviceType === 'DELIVERY' ? 'DELIVERY' : 'BIKE',
          cityName: String(data.cityName || 'Sekayu'),
          customerName: 'Penumpang MUBA.JEK',
          customerPhone: '',
          pickupAddress: String(
            data.pickupAddress || data.areaSummary || data.cityName || ''
          ),
          destinationAddress: String(
            data.destinationAddress || data.destAddress || 'Tujuan terkonfirmasi'
          ),
          destAddress:
            typeof data.destAddress === 'string' && data.destAddress
              ? data.destAddress
              : String(data.destinationAddress || 'Tujuan terkonfirmasi'),
          distanceKm: safeDistKm,
          distanceKM: safeDistKm,
          mapyangdipakai:
            data.mapProvider === 'Google' || data.mapyangdipakai === 'Google'
              ? 'Google'
              : 'osm',
          mapProvider:
            data.mapProvider === 'Google' || data.mapyangdipakai === 'Google'
              ? 'Google'
              : 'osm',
          fareAmount: lockedFare,
          price: lockedFare,
          priceLocked: data.priceLocked === true,
          foodItems: (() => {
            const mappedPesan = mapPesanColumnItemsFromDoc(
              data.pesanNamaMakananMinuman
            );
            if (Array.isArray(data.foodItems) && data.foodItems.length > 0) {
              return data.foodItems as OrderedFoodItem[];
            }
            return mappedPesan.length > 0
              ? convertPesanItemsToOrderedFoodItems(mappedPesan)
              : [];
          })(),
          foodItemsSummary:
            typeof data.foodItemsSummary === 'string'
              ? data.foodItemsSummary
              : undefined,
          pesanNamaMakananMinuman: mapPesanColumnItemsFromDoc(
            data.pesanNamaMakananMinuman
          ),
          pesanManual:
            typeof data.pesanManual === 'string' ? data.pesanManual : undefined,
          jarakKM: safeDistKm,
          ongkosKirim: lockedFare,
          totalBayar:
            typeof data.totalBayar === 'number'
              ? data.totalBayar
              : lockedFare + Number(data.foodTotalAmount || 0),
          statusOrder:
            typeof data.statusOrder === 'string' ? data.statusOrder : undefined,
          foodTotalAmount: Number(data.foodTotalAmount || 0),
          deliveryNote:
            typeof data.deliveryNote === 'string'
              ? data.deliveryNote
              : undefined,
          serviceFeeAmount:
            typeof data.serviceFeeAmount === 'number' &&
            Number.isFinite(data.serviceFeeAmount)
              ? Math.max(0, data.serviceFeeAmount)
              : 0,
          serviceFeePaid: true,
          paymentProofUrl: '',
          paymentMethod:
            (data.paymentMethod as PaymentMethodChoice) || 'QRIS DANA',
          status: 'dibatalkan',
          createdAt: toIsoString(data.createdAt),
          updatedAt: data.updatedAt ? toIsoString(data.updatedAt) : undefined,
          cancelledAt:
            typeof data.cancelledAt === 'string' && data.cancelledAt
              ? data.cancelledAt
              : undefined,
          cancelReason:
            typeof data.cancelReason === 'string' && data.cancelReason
              ? data.cancelReason
              : 'Dibatalkan oleh customer',
          patokanJemputBike:
            typeof data.patokanJemputBike === 'string' && data.patokanJemputBike.trim()
              ? sanitizePatokanForSave(data.patokanJemputBike)
              : undefined,
          patokanJemputBikeUpdatedAt: data.patokanJemputBikeUpdatedAt
            ? toIsoString(data.patokanJemputBikeUpdatedAt)
            : undefined,
          patokanTujuanBike:
            typeof data.patokanTujuanBike === 'string' && data.patokanTujuanBike.trim()
              ? sanitizePatokanForSave(data.patokanTujuanBike)
              : undefined,
          patokanTujuanBikeUpdatedAt: data.patokanTujuanBikeUpdatedAt
            ? toIsoString(data.patokanTujuanBikeUpdatedAt)
            : undefined,
          patokanRestoGoFood:
            typeof data.patokanRestoGoFood === 'string' && data.patokanRestoGoFood.trim()
              ? sanitizePatokanForSave(data.patokanRestoGoFood)
              : undefined,
          patokanRestoGoFoodUpdatedAt: data.patokanRestoGoFoodUpdatedAt
            ? toIsoString(data.patokanRestoGoFoodUpdatedAt)
            : undefined,
          patokanTujuanGoFood:
            typeof data.patokanTujuanGoFood === 'string' && data.patokanTujuanGoFood.trim()
              ? sanitizePatokanForSave(data.patokanTujuanGoFood)
              : undefined,
          patokanTujuanGoFoodUpdatedAt: data.patokanTujuanGoFoodUpdatedAt
            ? toIsoString(data.patokanTujuanGoFoodUpdatedAt)
            : undefined,
          isOpenDispatchOnly: true,
        });
      });

      items.sort((a, b) =>
        (b.cancelledAt || b.updatedAt || b.createdAt).localeCompare(
          a.cancelledAt || a.updatedAt || a.createdAt
        )
      );
      onCancelled(items.slice(0, 30));
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export function subscribeOnlineDriversPresence(
  onDrivers: (drivers: OnlineDriverPresence[]) => void
): () => void {
  const path = 'driverPresence';
  const q = query(
    collection(db, 'driverPresence'),
    where('isOnline', '==', true)
  );
  return onSnapshot(
    q,
    (snap) => {
      const freshThresholdMs = Date.now() - 10 * 60 * 1000;
      const items: OnlineDriverPresence[] = snap.docs
        .map((d) => {
          const data = d.data() as Record<string, unknown>;
          return {
            uid: String(data.uid || d.id),
            displayName: String(data.displayName || 'Driver MUBA.JEK'),
            isOnline: data.isOnline === true,
            lat: Number(data.lat),
            lng: Number(data.lng),
            gpsUpdatedAt: toIsoString(data.gpsUpdatedAt),
          };
        })
        .filter((p) => {
          if (
            !p.isOnline ||
            !Number.isFinite(p.lat) ||
            !Number.isFinite(p.lng) ||
            (p.lat === 0 && p.lng === 0)
          ) {
            return false;
          }
          const ts = Date.parse(p.gpsUpdatedAt);
          return !Number.isFinite(ts) || ts >= freshThresholdMs;
        });
      onDrivers(items);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export function pickNextPriorityDriver(options: {
  orderCoords?: LatLngPoint;
  onlineDrivers: OnlineDriverPresence[];
  skippedUids?: string[];
  excludeUid?: string;
}): { uid: string; displayName: string } | null {
  const skipped = new Set(options.skippedUids || []);
  if (options.excludeUid) {
    skipped.add(options.excludeUid);
  }

  const freshThresholdMs = Date.now() - 10 * 60 * 1000;
  const eligible = options.onlineDrivers.filter((d) => {
    if (!d.isOnline || skipped.has(d.uid)) return false;
    const gpsTs = Date.parse(d.gpsUpdatedAt);
    if (Number.isFinite(gpsTs) && gpsTs < freshThresholdMs) {
      return false;
    }
    if (options.orderCoords) {
      const distMeters = calculateHaversineDistanceMeters(
        { lat: d.lat, lng: d.lng },
        options.orderCoords
      );
      return distMeters <= MAX_DRIVER_DISPATCH_RADIUS_METERS;
    }
    return true;
  });

  if (eligible.length === 0) return null;

  eligible.sort((a, b) => {
    if (options.orderCoords) {
      const distA = calculateHaversineDistanceMeters(
        { lat: a.lat, lng: a.lng },
        options.orderCoords
      );
      const distB = calculateHaversineDistanceMeters(
        { lat: b.lat, lng: b.lng },
        options.orderCoords
      );
      if (Math.abs(distA - distB) > 1) {
        return distA - distB;
      }
    }
    return a.uid.localeCompare(b.uid);
  });

  return {
    uid: eligible[0].uid,
    displayName: eligible[0].displayName,
  };
}

export async function createFirestoreOrderAtomic(
  user: User,
  order: Order,
  priorityDriver?: { uid: string; displayName: string } | null
): Promise<void> {
  const orderId = sanitizeId(order.id);
  const customerUid = sanitizeId(user.uid);
  const safeOrderCode = /^MJ-[0-9]{4,8}$/.test(order.orderCode)
    ? order.orderCode
    : `MJ-${Math.floor(1000 + Math.random() * 9000)}`;

  const boundedFoodItems = (order.foodItems || []).slice(0, 20).map((fi) => ({
    id: clampStr(fi.id, 80, 'item'),
    name: clampStr(fi.name, 140, 'Menu'),
    price: Math.max(0, Number(fi.price) || 0),
    quantity: Math.max(1, Math.min(100, Math.round(Number(fi.quantity) || 1))),
    ...(fi.storeName ? { storeName: clampStr(fi.storeName, 120) } : {}),
    ...(fi.note ? { note: clampStr(fi.note, 220) } : {}),
    ...(compactFotoMenuForFirestore(fi.imageUrl)
      ? { imageUrl: compactFotoMenuForFirestore(fi.imageUrl) }
      : {}),
    ...(fi.isManual === true ? { isManual: true } : {}),
  }));

  const normalizedPesanColumn =
    order.pesanNamaMakananMinuman && order.pesanNamaMakananMinuman.length > 0
      ? sanitizePesanColumnItems(order.pesanNamaMakananMinuman)
      : sanitizePesanColumnItems(
          boundedFoodItems.map((fi) => ({
            id: fi.id,
            namaMenu: fi.name,
            fotoMenu: fi.imageUrl || '',
            hargaMenu: fi.price,
            qty: fi.quantity,
            catatan: fi.note || '',
            subtotal: fi.price * fi.quantity,
            isManual: fi.isManual,
            storeName: fi.storeName,
          }))
        );
  const safePesanManual = clampStr(order.pesanManual || '', 600);

  if (!order.pickupCoords || !order.destinationCoords) {
    throw new Error('ROUTE_COORDS_REQUIRED');
  }

  if (
    !isWithinIndonesia(order.pickupCoords.lat, order.pickupCoords.lng) ||
    !isWithinIndonesia(order.destinationCoords.lat, order.destinationCoords.lng)
  ) {
    throw new Error(OUT_OF_RANGE_MESSAGE);
  }

  const rawKm = Number(order.distanceKm);
  if (!Number.isFinite(rawKm) || rawKm <= 0 || rawKm > MAX_ROUTE_DISTANCE_KM) {
    throw new Error(OUT_OF_RANGE_MESSAGE);
  }
  if (
    typeof order.durationSeconds === 'number' &&
    order.durationSeconds > 3 * 3600
  ) {
    throw new Error(OUT_OF_RANGE_MESSAGE);
  }

  const normalizedMethod: PaymentMethodChoice =
    order.paymentMethod === 'NO. DANA'
      ? 'NO. DANA'
      : order.paymentMethod === 'REK. BRI'
        ? 'REK. BRI'
        : 'QRIS DANA';

  const rawServiceFee = Number(order.serviceFeeAmount);
  const clampedServiceFee = Number.isFinite(rawServiceFee)
    ? Math.max(0, Math.round(rawServiceFee))
    : 0;
  const safeDistanceKm = Math.max(
    0.1,
    Math.round(rawKm * 100) / 100
  );
  // Authoritative fare from the single shared calculateFare(distanceKM) formula + automatic distance cap
  const safeFareAmount = calculateFare(safeDistanceKm);
  const maxAllowedFare = getMaxAllowedFareForDistance(safeDistanceKm);
  if (
    !isFareWithinAutomaticCap(safeDistanceKm, safeFareAmount) ||
    (Number.isFinite(order.fareAmount) && order.fareAmount > maxAllowedFare)
  ) {
    throw new Error('FARE_EXCEEDS_AUTOMATIC_CAP');
  }

  const pickupAddr = clampStr(order.pickupAddress, 300, 'Indonesia');
  const destAddr = clampStr(order.destAddress || order.destinationAddress, 300, 'Indonesia');
  const resolvedCity = clampStr(order.cityName, 100, 'Indonesia');

  const effectiveCustomerCoords =
    order.customerCoords &&
    isWithinIndonesia(order.customerCoords.lat, order.customerCoords.lng)
      ? order.customerCoords
      : order.pickupCoords;
  const measurementId = sanitizeId(order.measurementId || `meas_${orderId}`);
  const distanceSource: DistanceMeasurementSource =
    order.distanceSource === 'osrm_openstreetmap'
      ? 'osrm_openstreetmap'
      : order.distanceSource === 'google_routes'
        ? 'google_routes'
        : order.distanceSource === 'google_distance_matrix'
          ? 'google_distance_matrix'
          : 'haversine_gps';
  const mapUsed: MapProviderChoice =
    order.mapProvider === 'Google' || order.mapyangdipakai === 'Google'
      ? 'Google'
      : 'osm';
  const distanceProof = clampStr(order.distanceProof, 128, '');

  const computedFoodTotal =
    normalizedPesanColumn.length > 0
      ? normalizedPesanColumn.reduce((sum, item) => sum + item.subtotal, 0)
      : Math.max(0, Number(order.foodTotalAmount) || 0);
  const resolvedTotalBayar = computedFoodTotal + safeFareAmount;
  const safeCustomerName = clampStr(order.customerName, 100, 'Penumpang');

  const foodSummaryParts = boundedFoodItems.map(
    (f) => `${f.quantity}x ${f.name}${f.note ? ` (${f.note})` : ''}`
  );
  if (safePesanManual && foodSummaryParts.length === 0) {
    foodSummaryParts.push(safePesanManual);
  }
  const foodSummaryText = foodSummaryParts.join(', ');

  const orderPayload: Record<string, unknown> = {
    id: orderId,
    orderId,
    orderCode: safeOrderCode,
    customerUid,
    customerId: customerUid,
    customerNama: safeCustomerName,
    driverUid: '',
    driverId: null,
    driverName: '',
    driverPhone: '',
    serviceType: order.serviceType,
    cityName: resolvedCity,
    customerName: safeCustomerName,
    customerPhone: clampStr(order.customerPhone, 32, ''),
    pickupAddress: pickupAddr,
    destinationAddress: destAddr,
    destAddress: destAddr,
    pickupLat: order.pickupCoords.lat,
    pickupLng: order.pickupCoords.lng,
    restoLat: order.restoLat ?? order.pickupCoords.lat,
    restoLng: order.restoLng ?? order.pickupCoords.lng,
    destLat: order.destinationCoords.lat,
    destLng: order.destinationCoords.lng,
    distanceKm: safeDistanceKm,
    distanceKM: safeDistanceKm,
    jarakKM: safeDistanceKm,
    distanceSource,
    mapyangdipakai: mapUsed,
    mapProvider: mapUsed,
    measurementId,
    fareAmount: safeFareAmount,
    price: safeFareAmount,
    ongkosKirim: safeFareAmount,
    priceLocked: true,
    foodItems: boundedFoodItems,
    foodTotalAmount: computedFoodTotal,
    totalBayar: resolvedTotalBayar,
    pesanNamaMakananMinuman: normalizedPesanColumn,
    ...(safePesanManual ? { pesanManual: safePesanManual } : {}),
    ...(foodSummaryText
      ? { foodItemsSummary: clampStr(foodSummaryText, 300) }
      : {}),
    ...(order.sourceMenu
      ? { sourceMenu: clampStr(order.sourceMenu, 80) }
      : {}),
    serviceFeeAmount: clampedServiceFee,
    serviceFeePaid: true,
    paymentMethod: normalizedMethod,
    paymentProofStatus: clampStr(
      order.paymentProofStatus ||
        (order.paymentProofUrl ? 'verified-strict' : 'verified'),
      64,
      'verified-strict'
    ),
    mencariPesan: 'sekarang',
    status: 'mencari-driver',
    statusOrder: 'menunggu',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (distanceProof) {
    orderPayload.distanceProof = distanceProof;
  }
  if (effectiveCustomerCoords) {
    orderPayload.customerLat = effectiveCustomerCoords.lat;
    orderPayload.customerLng = effectiveCustomerCoords.lng;
  }
  if (order.deliveryNote && order.deliveryNote.trim()) {
    orderPayload.deliveryNote = clampStr(order.deliveryNote, 300);
  }
  const cleanPatokanJemputBike = sanitizePatokanForSave(order.patokanJemputBike);
  const cleanPatokanTujuanBike = sanitizePatokanForSave(order.patokanTujuanBike);
  const cleanPatokanRestoGoFood = sanitizePatokanForSave(order.patokanRestoGoFood);
  const cleanPatokanTujuanGoFood = sanitizePatokanForSave(order.patokanTujuanGoFood);
  if (cleanPatokanJemputBike) {
    orderPayload.patokanJemputBike = cleanPatokanJemputBike;
    orderPayload.patokanJemputBikeUpdatedAt = serverTimestamp();
  }
  if (cleanPatokanTujuanBike) {
    orderPayload.patokanTujuanBike = cleanPatokanTujuanBike;
    orderPayload.patokanTujuanBikeUpdatedAt = serverTimestamp();
  }
  if (cleanPatokanRestoGoFood) {
    orderPayload.patokanRestoGoFood = cleanPatokanRestoGoFood;
    orderPayload.patokanRestoGoFoodUpdatedAt = serverTimestamp();
  }
  if (cleanPatokanTujuanGoFood) {
    orderPayload.patokanTujuanGoFood = cleanPatokanTujuanGoFood;
    orderPayload.patokanTujuanGoFoodUpdatedAt = serverTimestamp();
  }

  const dispatchPayload: Record<string, unknown> = {
    orderId,
    orderCode: safeOrderCode,
    customerUid,
    customerId: customerUid,
    customerNama: safeCustomerName,
    driverUid: '',
    driverId: null,
    serviceType: order.serviceType,
    cityName: resolvedCity,
    areaSummary: clampStr(
      `${resolvedCity} · ${safeDistanceKm} km`,
      160,
      'Order MUBA.JEK'
    ),
    pickupAddress: pickupAddr,
    destinationAddress: destAddr,
    destAddress: destAddr,
    pickupLat: order.pickupCoords.lat,
    pickupLng: order.pickupCoords.lng,
    restoLat: order.restoLat ?? order.pickupCoords.lat,
    restoLng: order.restoLng ?? order.pickupCoords.lng,
    destLat: order.destinationCoords.lat,
    destLng: order.destinationCoords.lng,
    distanceKm: safeDistanceKm,
    distanceKM: safeDistanceKm,
    jarakKM: safeDistanceKm,
    distanceSource,
    mapyangdipakai: mapUsed,
    mapProvider: mapUsed,
    measurementId,
    fareAmount: safeFareAmount,
    price: safeFareAmount,
    ongkosKirim: safeFareAmount,
    priceLocked: true,
    foodItems: boundedFoodItems,
    foodTotalAmount: computedFoodTotal,
    totalBayar: resolvedTotalBayar,
    pesanNamaMakananMinuman: normalizedPesanColumn,
    ...(safePesanManual ? { pesanManual: safePesanManual } : {}),
    serviceFeeAmount: clampedServiceFee,
    paymentMethod: normalizedMethod,
    assignedDriverName: '',
    priorityDriverUid: priorityDriver?.uid ? sanitizeId(priorityDriver.uid) : '',
    priorityDriverName: priorityDriver?.displayName
      ? clampStr(priorityDriver.displayName, 100)
      : '',
    turnStartedAt: serverTimestamp(),
    skippedDriverUids: [],
    status: 'mencari-driver',
    statusOrder: 'menunggu',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (effectiveCustomerCoords) {
    dispatchPayload.customerLat = effectiveCustomerCoords.lat;
    dispatchPayload.customerLng = effectiveCustomerCoords.lng;
  }
  if (foodSummaryText) {
    dispatchPayload.foodItemsSummary = clampStr(foodSummaryText, 300);
  }
  if (order.deliveryNote && order.deliveryNote.trim()) {
    dispatchPayload.deliveryNote = clampStr(order.deliveryNote, 300);
  }
  if (cleanPatokanJemputBike) {
    dispatchPayload.patokanJemputBike = cleanPatokanJemputBike;
    dispatchPayload.patokanJemputBikeUpdatedAt = serverTimestamp();
  }
  if (cleanPatokanTujuanBike) {
    dispatchPayload.patokanTujuanBike = cleanPatokanTujuanBike;
    dispatchPayload.patokanTujuanBikeUpdatedAt = serverTimestamp();
  }
  if (cleanPatokanRestoGoFood) {
    dispatchPayload.patokanRestoGoFood = cleanPatokanRestoGoFood;
    dispatchPayload.patokanRestoGoFoodUpdatedAt = serverTimestamp();
  }
  if (cleanPatokanTujuanGoFood) {
    dispatchPayload.patokanTujuanGoFood = cleanPatokanTujuanGoFood;
    dispatchPayload.patokanTujuanGoFoodUpdatedAt = serverTimestamp();
  }

  const measurementPayload: Record<string, unknown> = {
    id: measurementId,
    orderId,
    userId: customerUid,
    pickupLat: order.pickupCoords.lat,
    pickupLng: order.pickupCoords.lng,
    destLat: order.destinationCoords.lat,
    destLng: order.destinationCoords.lng,
    distanceKm: safeDistanceKm,
    distanceLocked: true,
    measurementSource: distanceSource,
    fareAmount: safeFareAmount,
    serviceFeeAmount: clampedServiceFee,
    createdAt: serverTimestamp(),
  };
  if (distanceProof) {
    measurementPayload.distanceProof = distanceProof;
  }

  const batch = writeBatch(db);
  batch.set(doc(db, 'orders', orderId), orderPayload);
  batch.set(doc(db, 'openDispatch', orderId), dispatchPayload);
  batch.set(doc(db, 'distanceMeasurements', measurementId), measurementPayload);

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `orders/${orderId}`);
  }
}

export async function updatePendingOrderFoodItemsAtomic(
  user: User,
  orderIdRaw: string,
  payload: {
    customerName?: string;
    pickupAddress?: string;
    destinationAddress?: string;
    pickupCoords?: LatLngPoint;
    destinationCoords?: LatLngPoint;
    customerCoords?: LatLngPoint;
    distanceKm?: number;
    distanceSource?: DistanceMeasurementSource;
    foodItems: OrderedFoodItem[];
    pesanNamaMakananMinuman: PesanNamaMakananMinumanItem[];
    pesanManual?: string;
    foodTotalAmount?: number;
    patokanRestoGoFood?: string;
    patokanTujuanGoFood?: string;
  }
): Promise<{
  orderId: string;
  foodTotalAmount: number;
  fareAmount: number;
  totalBayar: number;
}> {
  const orderId = sanitizeId(orderIdRaw);
  const customerUid = sanitizeId(user.uid);
  const orderRef = doc(db, 'orders', orderId);
  const dispatchRef = doc(db, 'openDispatch', orderId);

  const boundedFoodItems = (payload.foodItems || []).slice(0, 20).map((fi) => ({
    id: clampStr(fi.id, 80, 'item'),
    name: clampStr(fi.name, 140, 'Menu'),
    price: Math.max(0, Number(fi.price) || 0),
    quantity: Math.max(1, Math.min(100, Math.round(Number(fi.quantity) || 1))),
    ...(fi.storeName ? { storeName: clampStr(fi.storeName, 120) } : {}),
    ...(fi.note ? { note: clampStr(fi.note, 220) } : {}),
    ...(compactFotoMenuForFirestore(fi.imageUrl)
      ? { imageUrl: compactFotoMenuForFirestore(fi.imageUrl) }
      : {}),
    ...(fi.isManual === true ? { isManual: true } : {}),
  }));

  const normalizedPesanColumn = sanitizePesanColumnItems(
    payload.pesanNamaMakananMinuman
  );
  const safePesanManual = clampStr(payload.pesanManual || '', 600);

  const computedFoodTotal =
    normalizedPesanColumn.length > 0
      ? normalizedPesanColumn.reduce((sum, item) => sum + item.subtotal, 0)
      : Math.max(0, Number(payload.foodTotalAmount) || 0);

  const summaryParts = boundedFoodItems.map(
    (f) => `${f.quantity}x ${f.name}${f.note ? ` (${f.note})` : ''}`
  );
  if (safePesanManual && summaryParts.length === 0) {
    summaryParts.push(safePesanManual);
  }
  const foodSummaryText = clampStr(summaryParts.join(', '), 300);

  let resultSummary = {
    orderId,
    foodTotalAmount: computedFoodTotal,
    fareAmount: 5000,
    totalBayar: computedFoodTotal + 5000,
  };

  try {
    await runTransaction(db, async (tx) => {
      const [orderSnap, dispatchSnap] = await Promise.all([
        tx.get(orderRef),
        tx.get(dispatchRef),
      ]);
      if (!orderSnap.exists()) {
        throw new Error('ORDER_NOT_FOUND');
      }
      const existing = orderSnap.data() as Record<string, unknown>;
      const ownerUid =
        typeof existing.customerUid === 'string'
          ? existing.customerUid
          : typeof existing.customerId === 'string'
            ? existing.customerId
            : '';
      if (ownerUid !== customerUid) {
        throw new Error('ORDER_OWNERSHIP_MISMATCH');
      }
      const existingStatus = String(existing.status || '');
      const existingDriverUid = String(existing.driverUid || '').trim();
      if (
        (existingStatus !== 'mencari-driver' && existingStatus !== 'menunggu') ||
        existingDriverUid !== ''
      ) {
        throw new Error('ORDER_ALREADY_ACCEPTED_LOCKED');
      }

      const existingKm = Math.max(
        0.1,
        Number(existing.distanceKM ?? existing.distanceKm ?? 1) || 1
      );
      const safeDistanceKm =
        typeof payload.distanceKm === 'number' &&
        Number.isFinite(payload.distanceKm) &&
        payload.distanceKm > 0 &&
        payload.distanceKm <= MAX_ROUTE_DISTANCE_KM
          ? Math.max(0.1, Math.round(payload.distanceKm * 100) / 100)
          : existingKm;
      const safeFareAmount = calculateFare(safeDistanceKm);
      const totalBayar = computedFoodTotal + safeFareAmount;

      const updates: Record<string, unknown> = {
        foodItems: boundedFoodItems,
        pesanNamaMakananMinuman: normalizedPesanColumn,
        pesanManual: safePesanManual,
        foodTotalAmount: computedFoodTotal,
        foodItemsSummary: foodSummaryText,
        distanceKm: safeDistanceKm,
        distanceKM: safeDistanceKm,
        jarakKM: safeDistanceKm,
        fareAmount: safeFareAmount,
        price: safeFareAmount,
        ongkosKirim: safeFareAmount,
        totalBayar,
        updatedAt: serverTimestamp(),
      };

      if (payload.customerName && payload.customerName.trim()) {
        const cleanCustomer = clampStr(payload.customerName, 100);
        updates.customerName = cleanCustomer;
        updates.customerNama = cleanCustomer;
      }
      if (payload.pickupAddress && payload.pickupAddress.trim()) {
        updates.pickupAddress = clampStr(payload.pickupAddress, 300);
      }
      if (payload.destinationAddress && payload.destinationAddress.trim()) {
        const cleanDest = clampStr(payload.destinationAddress, 300);
        updates.destinationAddress = cleanDest;
        updates.destAddress = cleanDest;
      }
      if (
        payload.pickupCoords &&
        isWithinIndonesia(payload.pickupCoords.lat, payload.pickupCoords.lng)
      ) {
        updates.pickupLat = payload.pickupCoords.lat;
        updates.pickupLng = payload.pickupCoords.lng;
        updates.restoLat = payload.pickupCoords.lat;
        updates.restoLng = payload.pickupCoords.lng;
      }
      if (
        payload.destinationCoords &&
        isWithinIndonesia(
          payload.destinationCoords.lat,
          payload.destinationCoords.lng
        )
      ) {
        updates.destLat = payload.destinationCoords.lat;
        updates.destLng = payload.destinationCoords.lng;
      }
      if (
        payload.customerCoords &&
        isWithinIndonesia(payload.customerCoords.lat, payload.customerCoords.lng)
      ) {
        updates.customerLat = payload.customerCoords.lat;
        updates.customerLng = payload.customerCoords.lng;
      }
      if (payload.distanceSource) {
        updates.distanceSource = payload.distanceSource;
      }
      const cleanRestoPatokan = sanitizePatokanForSave(payload.patokanRestoGoFood);
      const cleanTujuanGoFoodPatokan = sanitizePatokanForSave(
        payload.patokanTujuanGoFood
      );
      if (cleanRestoPatokan) {
        updates.patokanRestoGoFood = cleanRestoPatokan;
        updates.patokanRestoGoFoodUpdatedAt = serverTimestamp();
      }
      if (cleanTujuanGoFoodPatokan) {
        updates.patokanTujuanGoFood = cleanTujuanGoFoodPatokan;
        updates.patokanTujuanGoFoodUpdatedAt = serverTimestamp();
      }

      tx.update(orderRef, updates);
      if (dispatchSnap.exists()) {
        const dispatchUpdates: Record<string, unknown> = {
          foodItems: boundedFoodItems,
          pesanNamaMakananMinuman: normalizedPesanColumn,
          pesanManual: safePesanManual,
          foodTotalAmount: computedFoodTotal,
          foodItemsSummary: foodSummaryText,
          distanceKm: safeDistanceKm,
          distanceKM: safeDistanceKm,
          jarakKM: safeDistanceKm,
          fareAmount: safeFareAmount,
          price: safeFareAmount,
          ongkosKirim: safeFareAmount,
          totalBayar,
          updatedAt: serverTimestamp(),
        };
        if (updates.customerNama) {
          dispatchUpdates.customerNama = updates.customerNama;
        }
        if (updates.pickupAddress) {
          dispatchUpdates.pickupAddress = updates.pickupAddress;
        }
        if (updates.destinationAddress) {
          dispatchUpdates.destinationAddress = updates.destinationAddress;
          dispatchUpdates.destAddress = updates.destinationAddress;
        }
        if (typeof updates.pickupLat === 'number') {
          dispatchUpdates.pickupLat = updates.pickupLat;
          dispatchUpdates.pickupLng = updates.pickupLng;
          dispatchUpdates.restoLat = updates.pickupLat;
          dispatchUpdates.restoLng = updates.pickupLng;
        }
        if (typeof updates.destLat === 'number') {
          dispatchUpdates.destLat = updates.destLat;
          dispatchUpdates.destLng = updates.destLng;
        }
        if (typeof updates.customerLat === 'number') {
          dispatchUpdates.customerLat = updates.customerLat;
          dispatchUpdates.customerLng = updates.customerLng;
        }
        if (cleanRestoPatokan) {
          dispatchUpdates.patokanRestoGoFood = cleanRestoPatokan;
          dispatchUpdates.patokanRestoGoFoodUpdatedAt = serverTimestamp();
        }
        if (cleanTujuanGoFoodPatokan) {
          dispatchUpdates.patokanTujuanGoFood = cleanTujuanGoFoodPatokan;
          dispatchUpdates.patokanTujuanGoFoodUpdatedAt = serverTimestamp();
        }
        tx.update(dispatchRef, dispatchUpdates);
      }

      resultSummary = {
        orderId,
        foodTotalAmount: computedFoodTotal,
        fareAmount: safeFareAmount,
        totalBayar,
      };
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message === 'ORDER_ALREADY_ACCEPTED_LOCKED' ||
        error.message === 'ORDER_NOT_FOUND' ||
        error.message === 'ORDER_OWNERSHIP_MISMATCH')
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `orders/${orderId}`);
  }

  return resultSummary;
}

export async function updateOrderPatokanFieldInFirestore(
  user: User,
  orderIdRaw: string,
  fieldKey: PatokanFieldKey,
  patokanRaw: string
): Promise<{ orderId: string; fieldKey: PatokanFieldKey; savedValue: string }> {
  const orderId = sanitizeId(orderIdRaw);
  const customerUid = sanitizeId(user.uid);
  const cleanValue = sanitizePatokanForSave(patokanRaw, PATOKAN_MAX_LENGTH);
  if (!cleanValue) {
    throw new Error('PATOKAN_EMPTY');
  }

  const orderRef = doc(db, 'orders', orderId);
  const dispatchRef = doc(db, 'openDispatch', orderId);
  const updatedAtField = `${fieldKey}UpdatedAt`;

  try {
    await runTransaction(db, async (tx) => {
      const [orderSnap, dispatchSnap] = await Promise.all([
        tx.get(orderRef),
        tx.get(dispatchRef),
      ]);
      if (!orderSnap.exists()) {
        throw new Error('ORDER_NOT_FOUND');
      }
      const existing = orderSnap.data() as Record<string, unknown>;
      const ownerUid =
        typeof existing.customerUid === 'string'
          ? existing.customerUid
          : typeof existing.customerId === 'string'
            ? existing.customerId
            : '';
      if (ownerUid !== customerUid) {
        throw new Error('ORDER_OWNERSHIP_MISMATCH');
      }
      const existingStatus = String(existing.status || '');
      const existingDriverUid = String(existing.driverUid || '').trim();
      if (
        (existingStatus !== 'mencari-driver' && existingStatus !== 'menunggu') ||
        existingDriverUid !== ''
      ) {
        throw new Error('ORDER_ALREADY_ACCEPTED_LOCKED');
      }

      const patch: Record<string, unknown> = {
        [fieldKey]: cleanValue,
        [updatedAtField]: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      tx.update(orderRef, patch);
      if (dispatchSnap.exists()) {
        tx.update(dispatchRef, patch);
      }
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message === 'PATOKAN_EMPTY' ||
        error.message === 'ORDER_NOT_FOUND' ||
        error.message === 'ORDER_OWNERSHIP_MISMATCH' ||
        error.message === 'ORDER_ALREADY_ACCEPTED_LOCKED')
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `orders/${orderId}`);
  }

  return { orderId, fieldKey, savedValue: cleanValue };
}

export async function acceptFirestoreOrderTransaction(
  user: User,
  orderIdRaw: string,
  driverNameRaw: string,
  driverPhoneRaw: string,
  driverCoords?: LatLngPoint | null,
  driverDistanceMeters?: number | null,
  onlineDriverUids?: Set<string>
): Promise<void> {
  const orderId = sanitizeId(orderIdRaw);
  const driverUid = sanitizeId(user.uid);
  const driverName = clampStr(
    driverNameRaw || user.displayName || user.email?.split('@')[0],
    100,
    'Driver MUBA.JEK'
  );
  const driverPhone = clampStr(driverPhoneRaw, 32);
  if (!driverPhone) {
    throw new Error('DRIVER_PHONE_REQUIRED');
  }

  const nowIso = new Date().toISOString().slice(0, 40);
  const orderRef = doc(db, 'orders', orderId);
  const dispatchRef = doc(db, 'openDispatch', orderId);
  const driverRef = doc(db, 'drivers', driverUid);

  try {
    await runTransaction(db, async (tx) => {
      const [orderSnap, dispatchSnap, driverSnap] = await Promise.all([
        tx.get(orderRef),
        tx.get(dispatchRef),
        tx.get(driverRef),
      ]);

      if (!driverSnap.exists()) {
        throw new Error('DRIVER_MITRA_LOCKED');
      }

      const drvData = driverSnap.data() as {
        isBlocked?: boolean;
        accountStatus?: DriverAccountStatus;
        systemButtonUnlocked?: boolean;
        mitraPackageType?: DriverMitraPackageType;
        mitraPackageStatus?: DriverMitraPackageStatus;
        mitraPackageExpiresAt?: string;
        mitraPackageExpiresAtMs?: number;
      };
      if (
        drvData.isBlocked === true ||
        drvData.accountStatus === 'blocked_permanent'
      ) {
        throw new Error('DRIVER_PERMANENTLY_BLOCKED');
      }
      if (!isDriverMitraAccessActive(drvData)) {
        throw new Error('DRIVER_MITRA_LOCKED');
      }

      if (driverCoords && !isWithinIndonesia(driverCoords.lat, driverCoords.lng)) {
        throw new Error(OUT_OF_RANGE_MESSAGE);
      }

      if (!orderSnap.exists()) {
        throw new Error('ORDER_NOT_FOUND');
      }

      const data = orderSnap.data() as {
        status?: string;
        driverUid?: string;
        distanceKm?: number;
        fareAmount?: number;
        pickupLat?: number;
        pickupLng?: number;
        destLat?: number;
        destLng?: number;
      };
      if (
        (typeof data.pickupLat === 'number' &&
          typeof data.pickupLng === 'number' &&
          !isWithinIndonesia(data.pickupLat, data.pickupLng)) ||
        (typeof data.destLat === 'number' &&
          typeof data.destLng === 'number' &&
          !isWithinIndonesia(data.destLat, data.destLng)) ||
        (typeof data.distanceKm === 'number' && data.distanceKm > MAX_ROUTE_DISTANCE_KM) ||
        (typeof data.distanceKm === 'number' &&
          typeof data.fareAmount === 'number' &&
          !isFareWithinAutomaticCap(data.distanceKm, data.fareAmount))
      ) {
        throw new Error(OUT_OF_RANGE_MESSAGE);
      }
      const isOpen =
        data.status === 'mencari-driver' || data.status === 'menunggu';
      if (!isOpen || (data.driverUid && data.driverUid !== '')) {
        const dispatchInfo = dispatchSnap.exists()
          ? (dispatchSnap.data() as { assignedDriverName?: string })
          : undefined;
        const err = new Error('ORDER_ALREADY_TAKEN');
        (err as Error & { takenBy?: string }).takenBy =
          dispatchInfo?.assignedDriverName || '';
        throw err;
      }

      const orderUpdate: Record<string, unknown> = {
        status: 'diterima driver',
        statusOrder: 'diterima driver',
        driverUid,
        driverId: driverUid,
        driverName,
        driverPhone,
        acceptedAt: nowIso,
        updatedAt: serverTimestamp(),
      };
      if (driverCoords) {
        orderUpdate.driverAcceptLat = driverCoords.lat;
        orderUpdate.driverAcceptLng = driverCoords.lng;
      }
      if (
        typeof driverDistanceMeters === 'number' &&
        Number.isFinite(driverDistanceMeters) &&
        driverDistanceMeters >= 0
      ) {
        orderUpdate.driverDistanceMeters = Math.round(driverDistanceMeters);
      }

      tx.update(orderRef, orderUpdate);

      if (dispatchSnap.exists()) {
        tx.update(dispatchRef, {
          status: 'diterima driver',
          statusOrder: 'diterima driver',
          driverUid,
          driverId: driverUid,
          assignedDriverName: driverName,
          updatedAt: serverTimestamp(),
        });
      }
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message === 'ORDER_ALREADY_TAKEN' ||
        error.message === 'ORDER_NOT_FOUND' ||
        error.message === 'DRIVER_PHONE_REQUIRED' ||
        error.message === 'TURN_LOCKED_OTHER_DRIVER' ||
        error.message === 'DRIVER_PERMANENTLY_BLOCKED' ||
        error.message === 'DRIVER_MITRA_LOCKED' ||
        error.message === OUT_OF_RANGE_MESSAGE)
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `orders/${orderId}`);
  }
}

export async function rotateDispatchTurnTransaction(
  orderIdRaw: string,
  options: {
    skipUid?: string;
    nextDriverUid: string;
    nextDriverName: string;
    requireTimeout?: boolean;
    resetSkipped?: boolean;
  }
): Promise<boolean> {
  const orderId = sanitizeId(orderIdRaw);
  const dispatchRef = doc(db, 'openDispatch', orderId);
  let rotated = false;

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(dispatchRef);
      if (!snap.exists()) return;

      const data = snap.data() as {
        status?: string;
        driverUid?: string;
        priorityDriverUid?: string;
        turnStartedAt?: unknown;
        skippedDriverUids?: unknown;
      };

      const isOpen =
        data.status === 'mencari-driver' || data.status === 'menunggu';
      if (!isOpen || (data.driverUid && data.driverUid !== '')) {
        return;
      }

      const currentPriority =
        typeof data.priorityDriverUid === 'string'
          ? data.priorityDriverUid
          : '';

      if (currentPriority === options.nextDriverUid && options.nextDriverUid !== '') {
        return;
      }

      if (options.requireTimeout && currentPriority !== '') {
        const startedMs =
          data.turnStartedAt instanceof Timestamp
            ? data.turnStartedAt.toMillis()
            : 0;
        if (startedMs > 0 && Date.now() - startedMs < DRIVER_TURN_TIMEOUT_MS) {
          return;
        }
      }

      const existingSkipped = Array.isArray(data.skippedDriverUids)
        ? data.skippedDriverUids.filter((v): v is string => typeof v === 'string')
        : [];
      const nextSkippedSet = new Set(options.resetSkipped ? [] : existingSkipped);
      if (!options.resetSkipped && options.skipUid) {
        nextSkippedSet.add(sanitizeId(options.skipUid));
      }

      tx.update(dispatchRef, {
        priorityDriverUid: options.nextDriverUid
          ? sanitizeId(options.nextDriverUid)
          : '',
        priorityDriverName: clampStr(options.nextDriverName, 100),
        turnStartedAt: serverTimestamp(),
        skippedDriverUids: Array.from(nextSkippedSet).slice(0, 25),
        updatedAt: serverTimestamp(),
      });
      rotated = true;
    });
  } catch {
    // Non-fatal if another phone rotated simultaneously or permission rule blocked early rotation
    return false;
  }

  return rotated;
}

export async function completeFirestoreOrderAtomic(
  user: User,
  orderIdRaw: string
): Promise<void> {
  const orderId = sanitizeId(orderIdRaw);
  const currentDriverUid = sanitizeId(user.uid);
  const nowIso = new Date().toISOString().slice(0, 40);
  const orderRef = doc(db, 'orders', orderId);
  const dispatchRef = doc(db, 'openDispatch', orderId);

  let orderCompletedInTx = false;

  try {
    await runTransaction(db, async (tx) => {
      const [orderSnap, dispatchSnap] = await Promise.all([
        tx.get(orderRef),
        tx.get(dispatchRef),
      ]);
      if (!orderSnap.exists() && !dispatchSnap.exists()) {
        throw new Error('ORDER_NOT_FOUND');
      }

      const orderData = orderSnap.exists()
        ? (orderSnap.data() as Record<string, unknown>)
        : null;
      const dispatchData = dispatchSnap.exists()
        ? (dispatchSnap.data() as Record<string, unknown>)
        : null;

      const orderDriverUid =
        orderData && typeof orderData.driverUid === 'string'
          ? orderData.driverUid.trim()
          : '';
      const orderDriverId =
        orderData && typeof orderData.driverId === 'string'
          ? orderData.driverId.trim()
          : '';
      const dispatchDriverUid =
        dispatchData && typeof dispatchData.driverUid === 'string'
          ? dispatchData.driverUid.trim()
          : '';
      const dispatchDriverId =
        dispatchData && typeof dispatchData.driverId === 'string'
          ? dispatchData.driverId.trim()
          : '';

      const resolvedDriverUid =
        orderDriverUid === currentDriverUid ||
        orderDriverId === currentDriverUid ||
        dispatchDriverUid === currentDriverUid ||
        dispatchDriverId === currentDriverUid
          ? currentDriverUid
          : orderDriverUid ||
            dispatchDriverUid ||
            (orderDriverId && !orderDriverId.includes(' ') ? orderDriverId : '') ||
            (dispatchDriverId && !dispatchDriverId.includes(' ')
              ? dispatchDriverId
              : '') ||
            currentDriverUid;

      if (orderData) {
        const curStatus = String(orderData.status || '');
        if (curStatus === 'dibatalkan') {
          throw new Error('Order sudah dibatalkan oleh customer.');
        }
        if (
          curStatus !== 'selesai' ||
          orderDriverUid !== resolvedDriverUid ||
          orderDriverId !== resolvedDriverUid
        ) {
          tx.update(orderRef, {
            status: 'selesai',
            driverUid: resolvedDriverUid,
            driverId: resolvedDriverUid,
            completedAt:
              typeof orderData.completedAt === 'string' && orderData.completedAt
                ? orderData.completedAt
                : nowIso,
            updatedAt: serverTimestamp(),
          });
          orderCompletedInTx = true;
        }
      }

      if (dispatchData) {
        const curDispatchStatus = String(dispatchData.status || '');
        if (
          curDispatchStatus !== 'dibatalkan' &&
          (curDispatchStatus !== 'selesai' ||
            dispatchDriverUid !== resolvedDriverUid ||
            dispatchDriverId !== resolvedDriverUid)
        ) {
          tx.update(dispatchRef, {
            status: 'selesai',
            driverUid: resolvedDriverUid,
            driverId: resolvedDriverUid,
            completedAt:
              typeof dispatchData.completedAt === 'string' &&
              dispatchData.completedAt
                ? dispatchData.completedAt
                : nowIso,
            updatedAt: serverTimestamp(),
          });
        }
      }
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message === 'ORDER_NOT_FOUND' ||
        error.message === 'Order sudah dibatalkan oleh customer.')
    ) {
      throw error;
    }

    const isPermissionError =
      error instanceof FirebaseError && error.code === 'permission-denied';
    if (isPermissionError && !orderCompletedInTx) {
      try {
        const fallbackOrderSnap = await getDoc(orderRef);
        if (fallbackOrderSnap.exists()) {
          const fallbackData = fallbackOrderSnap.data() as Record<
            string,
            unknown
          >;
          if (String(fallbackData.status || '') === 'dibatalkan') {
            throw new Error('Order sudah dibatalkan oleh customer.');
          }
          await updateDoc(orderRef, {
            status: 'selesai',
            driverUid: currentDriverUid,
            driverId: currentDriverUid,
            completedAt:
              typeof fallbackData.completedAt === 'string' &&
              fallbackData.completedAt
                ? fallbackData.completedAt
                : nowIso,
            updatedAt: serverTimestamp(),
          });
          try {
            const fallbackDispatchSnap = await getDoc(dispatchRef);
            if (fallbackDispatchSnap.exists()) {
              const fd = fallbackDispatchSnap.data() as Record<
                string,
                unknown
              >;
              if (String(fd.status || '') !== 'dibatalkan') {
                await updateDoc(dispatchRef, {
                  status: 'selesai',
                  driverUid: currentDriverUid,
                  driverId: currentDriverUid,
                  completedAt:
                    typeof fd.completedAt === 'string' && fd.completedAt
                      ? fd.completedAt
                      : nowIso,
                  updatedAt: serverTimestamp(),
                });
              }
            }
          } catch {
            // Non-fatal if legacy openDispatch doc has an incompatible legacy schema
          }
          return;
        }
      } catch (fallbackError) {
        if (
          fallbackError instanceof Error &&
          fallbackError.message === 'Order sudah dibatalkan oleh customer.'
        ) {
          throw fallbackError;
        }
        handleFirestoreError(
          fallbackError,
          OperationType.UPDATE,
          `orders/${orderId}`
        );
      }
    }

    handleFirestoreError(error, OperationType.UPDATE, `orders/${orderId}`);
  }
}

export async function cancelFirestoreOrderAtomic(
  _user: User,
  orderIdRaw: string,
  reasonRaw: string = 'Dibatalkan oleh customer'
): Promise<void> {
  const orderId = sanitizeId(orderIdRaw);
  const nowIso = new Date().toISOString().slice(0, 40);
  const cancelReason = clampStr(reasonRaw, 200, 'Dibatalkan oleh customer');
  const orderRef = doc(db, 'orders', orderId);
  const dispatchRef = doc(db, 'openDispatch', orderId);

  try {
    await runTransaction(db, async (tx) => {
      const [orderSnap, dispatchSnap] = await Promise.all([
        tx.get(orderRef),
        tx.get(dispatchRef),
      ]);
      if (orderSnap.exists()) {
        const curStatus = String(
          (orderSnap.data() as { status?: string }).status || ''
        );
        if (curStatus !== 'selesai' && curStatus !== 'dibatalkan') {
          tx.update(orderRef, {
            status: 'dibatalkan',
            cancelledAt: nowIso,
            cancelReason,
            updatedAt: serverTimestamp(),
          });
        }
      }
      if (dispatchSnap.exists()) {
        const curDispatchStatus = String(
          (dispatchSnap.data() as { status?: string }).status || ''
        );
        if (curDispatchStatus !== 'selesai' && curDispatchStatus !== 'dibatalkan') {
          tx.update(dispatchRef, {
            status: 'dibatalkan',
            cancelledAt: nowIso,
            cancelReason,
            updatedAt: serverTimestamp(),
          });
        }
      }
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `orders/${orderId}`);
  }
}

export async function autoExpireOrderIfNeeded(order: Order): Promise<boolean> {
  const waitingExpired = isOrderWaitingExpired(order);
  const activeExpired = !waitingExpired && isOrderActiveExpired(order);
  if (!waitingExpired && !activeExpired) return false;

  const orderId = sanitizeId(order.id);
  const nowIso = new Date().toISOString().slice(0, 40);
  const orderRef = doc(db, 'orders', orderId);
  const dispatchRef = doc(db, 'openDispatch', orderId);

  try {
    const [orderSnap, dispatchSnap] = await Promise.all([
      getDoc(orderRef).catch(() => null),
      getDoc(dispatchRef).catch(() => null),
    ]);

    const batch = writeBatch(db);
    let hasWrites = false;

    if (waitingExpired) {
      const payload = {
        status: 'dibatalkan',
        cancelledAt: nowIso,
        cancelReason: 'Otomatis dibatalkan (> 15 menit mencari driver)',
        updatedAt: serverTimestamp(),
      };
      if (orderSnap && orderSnap.exists()) {
        const st = String((orderSnap.data() as { status?: string }).status || '');
        if (st === 'mencari-driver' || st === 'menunggu') {
          batch.update(orderRef, payload);
          hasWrites = true;
        }
      }
      if (dispatchSnap && dispatchSnap.exists()) {
        const st = String((dispatchSnap.data() as { status?: string }).status || '');
        if (st === 'mencari-driver' || st === 'menunggu') {
          batch.update(dispatchRef, payload);
          hasWrites = true;
        }
      }
    } else if (activeExpired) {
      const payload = {
        status: 'selesai',
        completedAt: nowIso,
        updatedAt: serverTimestamp(),
      };
      if (orderSnap && orderSnap.exists()) {
        const st = String((orderSnap.data() as { status?: string }).status || '');
        if (st === 'diterima driver' || st === 'diproses') {
          batch.update(orderRef, payload);
          hasWrites = true;
        }
      }
      if (dispatchSnap && dispatchSnap.exists()) {
        const st = String((dispatchSnap.data() as { status?: string }).status || '');
        if (st === 'diterima driver' || st === 'diproses') {
          batch.update(dispatchRef, payload);
          hasWrites = true;
        }
      }
    }

    if (!hasWrites) return false;
    await batch.commit();
    return true;
  } catch {
    return false;
  }
}

export async function declineFirestoreOrder(
  user: User,
  orderIdRaw: string
): Promise<void> {
  const uid = sanitizeId(user.uid);
  const orderId = sanitizeId(orderIdRaw);
  const path = `drivers/${uid}/declinedOrders/${orderId}`;
  try {
    await setDoc(doc(db, 'drivers', uid, 'declinedOrders', orderId), {
      driverUid: uid,
      orderId,
      declinedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export function subscribeDriverDeclinedOrders(
  uidRaw: string,
  onDeclinedIds: (ids: Set<string>) => void
): () => void {
  const uid = sanitizeId(uidRaw);
  const path = `drivers/${uid}/declinedOrders`;
  return onSnapshot(
    collection(db, 'drivers', uid, 'declinedOrders'),
    (snap) => {
      const next = new Set<string>();
      snap.docs.forEach((d) => next.add(d.id));
      onDeclinedIds(next);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export function subscribeDriverProfile(
  uidRaw: string,
  onProfile: (profile: DriverCloudProfile) => void
): () => void {
  const uid = sanitizeId(uidRaw);
  const path = `drivers/${uid}`;
  return onSnapshot(
    doc(db, 'drivers', uid),
    (snap) => {
      if (!snap.exists()) {
        onProfile({
          isOnline: false,
          displayName: '',
          phone: '',
          systemButtonUnlocked: false,
          mitraPackageType: 'none',
          mitraPackageStatus: 'locked',
        });
        return;
      }
      const data = snap.data() as {
        isOnline?: unknown;
        displayName?: unknown;
        phone?: unknown;
        accountStatus?: unknown;
        isBlocked?: unknown;
        blockedAt?: unknown;
        blockedReason?: unknown;
        driverLat?: unknown;
        driverLng?: unknown;
        gpsUpdatedAt?: unknown;
        systemButtonUnlocked?: unknown;
        mitraPackageType?: unknown;
        mitraPackageStatus?: unknown;
        mitraPackagePurchasedAt?: unknown;
        mitraPackageExpiresAt?: unknown;
        mitraPackageExpiresAtMs?: unknown;
        mitraPaymentId?: unknown;
        bukti_pembayaran?: unknown;
        selfiePhotoUrl?: unknown;
        vehiclePhotoUrl?: unknown;
        goOrderProofSig?: unknown;
        mitraVerificationMessage?: unknown;
      };
      const pkgType: DriverMitraPackageType =
        data.mitraPackageType === 'paket_mini' ||
        data.mitraPackageType === 'paket_hemat' ||
        data.mitraPackageType === 'paket_juara' ||
        data.mitraPackageType === 'go_order_admin'
          ? data.mitraPackageType
          : 'none';
      const pkgStatus: DriverMitraPackageStatus =
        data.mitraPackageStatus === 'active' ||
        data.mitraPackageStatus === 'expired'
          ? data.mitraPackageStatus
          : 'locked';

      onProfile({
        isOnline: data.isOnline === true,
        displayName:
          typeof data.displayName === 'string' ? data.displayName : '',
        phone: typeof data.phone === 'string' ? data.phone : '',
        accountStatus:
          data.accountStatus === 'blocked_permanent'
            ? 'blocked_permanent'
            : 'active',
        isBlocked: data.isBlocked === true,
        blockedAt:
          typeof data.blockedAt === 'string' ? data.blockedAt : undefined,
        blockedReason:
          typeof data.blockedReason === 'string'
            ? data.blockedReason
            : undefined,
        driverLat:
          typeof data.driverLat === 'number' ? data.driverLat : undefined,
        driverLng:
          typeof data.driverLng === 'number' ? data.driverLng : undefined,
        gpsUpdatedAt: data.gpsUpdatedAt
          ? toIsoString(data.gpsUpdatedAt)
          : undefined,
        systemButtonUnlocked: data.systemButtonUnlocked === true,
        mitraPackageType: pkgType,
        mitraPackageStatus: pkgStatus,
        mitraPackagePurchasedAt:
          typeof data.mitraPackagePurchasedAt === 'string'
            ? data.mitraPackagePurchasedAt
            : undefined,
        mitraPackageExpiresAt:
          typeof data.mitraPackageExpiresAt === 'string'
            ? data.mitraPackageExpiresAt
            : undefined,
        mitraPackageExpiresAtMs:
          typeof data.mitraPackageExpiresAtMs === 'number'
            ? data.mitraPackageExpiresAtMs
            : undefined,
        mitraPaymentId:
          typeof data.mitraPaymentId === 'string'
            ? data.mitraPaymentId
            : undefined,
        bukti_pembayaran:
          typeof data.bukti_pembayaran === 'string'
            ? data.bukti_pembayaran
            : undefined,
        selfiePhotoUrl:
          typeof data.selfiePhotoUrl === 'string'
            ? data.selfiePhotoUrl
            : undefined,
        vehiclePhotoUrl:
          typeof data.vehiclePhotoUrl === 'string'
            ? data.vehiclePhotoUrl
            : undefined,
        goOrderProofSig:
          typeof data.goOrderProofSig === 'string'
            ? data.goOrderProofSig
            : undefined,
        mitraVerificationMessage:
          typeof data.mitraVerificationMessage === 'string'
            ? data.mitraVerificationMessage
            : undefined,
      });
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, path);
    }
  );
}

export async function updateDriverGpsInFirestore(
  user: User,
  options: {
    isOnline: boolean;
    displayName?: string;
    phone?: string;
    coords: LatLngPoint;
  }
): Promise<void> {
  if (!isWithinIndonesia(options.coords.lat, options.coords.lng)) {
    throw new Error(OUT_OF_RANGE_MESSAGE);
  }
  const uid = sanitizeId(user.uid);
  const path = `drivers/${uid}`;
  const displayName = clampStr(
    options.displayName || user.displayName || user.email?.split('@')[0],
    100,
    'Driver MUBA.JEK'
  );
  const phone = clampStr(options.phone, 32);

  const batch = writeBatch(db);
  batch.set(
    doc(db, 'drivers', uid),
    {
      uid,
      displayName,
      phone,
      isOnline: options.isOnline,
      driverLat: options.coords.lat,
      driverLng: options.coords.lng,
      gpsUpdatedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
  batch.set(
    doc(db, 'driverPresence', uid),
    {
      uid,
      displayName,
      isOnline: options.isOnline,
      lat: options.coords.lat,
      lng: options.coords.lng,
      gpsUpdatedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveDriverIdentityInFirestore(
  user: User,
  nextName: string,
  nextPhone: string
): Promise<{ displayName: string; phone: string }> {
  const rawUid = auth.currentUser?.uid || user.uid;
  if (!rawUid) {
    throw new Error('Belum login');
  }
  const uid = sanitizeId(rawUid);
  const path = `drivers/${uid}`;
  const displayName = clampStr(
    nextName.trim() || user.displayName || user.email?.split('@')[0],
    100,
    'Driver MUBA.JEK'
  );
  const phone = clampStr(nextPhone.trim(), 32);

  const driverRef = doc(db, 'drivers', uid);
  const existingDriverSnap = await getDoc(driverRef).catch(() => null);

  const identityPayload: Record<string, unknown> = {
    uid,
    displayName,
    phone,
    updatedAt: serverTimestamp(),
  };

  if (!existingDriverSnap || !existingDriverSnap.exists()) {
    identityPayload.isOnline = false;
    identityPayload.accountStatus = 'active';
    identityPayload.isBlocked = false;
    identityPayload.systemButtonUnlocked = false;
    identityPayload.mitraPackageType = 'none';
    identityPayload.mitraPackageStatus = 'locked';
  }

  try {
    await setDoc(driverRef, identityPayload, { merge: true });
    const savedSnap = await getDoc(driverRef);
    const savedData = savedSnap.exists()
      ? (savedSnap.data() as Record<string, unknown>)
      : {};
    const resolvedName =
      typeof savedData.displayName === 'string' && savedData.displayName.trim()
        ? savedData.displayName
        : displayName;
    const resolvedPhone =
      typeof savedData.phone === 'string' ? savedData.phone : phone;

    // Non-blocking best-effort sync to users/{uid} if it already exists
    const userRef = doc(db, 'users', uid);
    void getDoc(userRef)
      .then((uSnap) => {
        if (uSnap.exists()) {
          return setDoc(
            userRef,
            {
              displayName: resolvedName,
              fullName: resolvedName,
              phone: resolvedPhone,
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          );
        }
        return undefined;
      })
      .catch(() => undefined);

    return {
      displayName: resolvedName,
      phone: resolvedPhone,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveDriverProfileInFirestore(
  user: User,
  options: {
    isOnline: boolean;
    displayName?: string;
    phone?: string;
    coords?: LatLngPoint | null;
  }
): Promise<void> {
  const uid = sanitizeId(user.uid);
  const path = `drivers/${uid}`;
  const displayName = clampStr(
    options.displayName || user.displayName || user.email?.split('@')[0],
    100,
    'Driver MUBA.JEK'
  );
  const phone = clampStr(options.phone, 32);
  const hasValidCoords = Boolean(
    options.coords && isWithinIndonesia(options.coords.lat, options.coords.lng)
  );

  const driverRef = doc(db, 'drivers', uid);
  const userRef = doc(db, 'users', uid);
  const [existingDriverSnap, existingUserSnap] = await Promise.all([
    getDoc(driverRef).catch(() => null),
    getDoc(userRef).catch(() => null),
  ]);

  const driverPayload: Record<string, unknown> = {
    uid,
    displayName,
    phone,
    updatedAt: serverTimestamp(),
  };

  if (!existingDriverSnap || !existingDriverSnap.exists()) {
    driverPayload.isOnline = Boolean(options.isOnline && hasValidCoords);
    driverPayload.accountStatus = 'active';
    driverPayload.isBlocked = false;
    driverPayload.systemButtonUnlocked = false;
    driverPayload.mitraPackageType = 'none';
    driverPayload.mitraPackageStatus = 'locked';
  } else {
    const existingData = existingDriverSnap.data() as Record<string, unknown>;
    if (!('isOnline' in existingData)) {
      driverPayload.isOnline = Boolean(options.isOnline && hasValidCoords);
    } else if (Boolean(existingData.isOnline) !== options.isOnline) {
      driverPayload.isOnline = options.isOnline;
    }

    if (
      !hasValidCoords &&
      ('driverLat' in existingData || 'driverLng' in existingData)
    ) {
      const oldLat = Number(existingData.driverLat);
      const oldLng = Number(existingData.driverLng);
      if (
        !Number.isFinite(oldLat) ||
        !Number.isFinite(oldLng) ||
        !isWithinIndonesia(oldLat, oldLng)
      ) {
        driverPayload.driverLat = deleteField();
        driverPayload.driverLng = deleteField();
        driverPayload.gpsUpdatedAt = deleteField();
      }
    }
  }

  if (hasValidCoords && options.coords) {
    driverPayload.driverLat = options.coords.lat;
    driverPayload.driverLng = options.coords.lng;
    driverPayload.gpsUpdatedAt = serverTimestamp();
  }

  const batch = writeBatch(db);
  batch.set(driverRef, driverPayload, { merge: true });

  if (options.isOnline && hasValidCoords && options.coords) {
    batch.set(
      doc(db, 'driverPresence', uid),
      {
        uid,
        displayName,
        isOnline: true,
        lat: options.coords.lat,
        lng: options.coords.lng,
        gpsUpdatedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } else if (!options.isOnline) {
    batch.set(
      doc(db, 'driverPresence', uid),
      {
        uid,
        displayName,
        isOnline: false,
        lat: 0,
        lng: 0,
        gpsUpdatedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  }

  if (existingUserSnap && existingUserSnap.exists()) {
    const userExisting = existingUserSnap.data() as Record<string, unknown>;
    const userUpdate: Record<string, unknown> = {
      displayName,
      fullName: displayName,
      phone,
      updatedAt: serverTimestamp(),
    };
    if (!userExisting.uid) {
      userUpdate.uid = uid;
    }
    if (!userExisting.createdAt) {
      userUpdate.createdAt = serverTimestamp();
    }
    batch.set(userRef, userUpdate, { merge: true });
  }

  batch.set(
    doc(db, 'users', uid, 'private', 'info'),
    {
      uid,
      email: clampStr(user.email || `${uid}@mubajek.app`, 200),
      ...(phone ? { phone } : {}),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function activateDriverMitraPackageInFirestore(
  user: User,
  payload: {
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
    displayName?: string;
    phone?: string;
    coords?: LatLngPoint | null;
    autoOnline?: boolean;
  }
): Promise<void> {
  const uid = sanitizeId(user.uid);
  const path = `drivers/${uid}`;
  const displayName = clampStr(
    payload.displayName || user.displayName || user.email?.split('@')[0],
    100,
    'Driver MUBA.JEK'
  );
  const phone = clampStr(payload.phone, 32);
  const hasValidCoords = Boolean(
    payload.coords && isWithinIndonesia(payload.coords.lat, payload.coords.lng)
  );
  const nextOnline = Boolean(payload.autoOnline && hasValidCoords);
  const fallbackPkg =
    DRIVER_MITRA_PACKAGES.find((p) => p.id === payload.packageId) ||
    DRIVER_MITRA_PACKAGES[0];
  const cleanPaymentId = sanitizeId(payload.paymentId);
  const packageOrderId = sanitizeId(`pkg_${cleanPaymentId}`);
  const cleanBuktiUrl = clampStr(payload.buktiPembayaranUrl, 500);
  const paymentMethod: PaymentMethodChoice =
    payload.paymentMethod === 'REK. BRI'
      ? 'REK. BRI'
      : payload.paymentMethod === 'QRIS DANA'
        ? 'QRIS DANA'
        : 'NO. DANA';

  const driverDocPayload: Record<string, unknown> = {
    uid,
    displayName,
    phone,
    isOnline: nextOnline,
    systemButtonUnlocked: true,
    mitraPackageType: payload.packageId,
    mitraPackageStatus: 'active' as DriverMitraPackageStatus,
    mitraPackagePurchasedAt: clampStr(payload.purchasedAt, 40),
    mitraPackageExpiresAt: clampStr(payload.expiresAt, 40),
    mitraPackageExpiresAtMs: payload.expiresAtMs,
    mitraPaymentId: cleanPaymentId,
    ...(cleanBuktiUrl ? { bukti_pembayaran: cleanBuktiUrl } : {}),
    goOrderProofSig: '',
    mitraVerificationMessage:
      'Selamat.! ANDA sudah resmi sebagai MITRA MUBA.JEK.',
    updatedAt: serverTimestamp(),
  };

  if (hasValidCoords && payload.coords) {
    driverDocPayload.driverLat = payload.coords.lat;
    driverDocPayload.driverLng = payload.coords.lng;
    driverDocPayload.gpsUpdatedAt = serverTimestamp();
  }

  const packageOrderPayload: Record<string, unknown> = {
    id: packageOrderId,
    driverUid: uid,
    driverName: displayName,
    ...(phone ? { driverPhone: phone } : {}),
    packageId: payload.packageId,
    packageTitle: clampStr(payload.packageTitle || fallbackPkg.title, 100),
    price: Math.max(0, Math.round(Number(payload.price ?? fallbackPkg.price) || 0)),
    durationLabel: clampStr(
      payload.durationLabel || fallbackPkg.durationLabel,
      80
    ),
    paymentMethod,
    paymentId: cleanPaymentId,
    ...(cleanBuktiUrl ? { bukti_pembayaran: cleanBuktiUrl } : {}),
    status: 'active',
    purchasedAt: clampStr(payload.purchasedAt, 40),
    expiresAt: clampStr(payload.expiresAt, 40),
    expiresAtMs: payload.expiresAtMs,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const batch = writeBatch(db);
  batch.set(doc(db, 'drivers', uid), driverDocPayload, { merge: true });
  batch.set(
    doc(db, 'driverPresence', uid),
    {
      uid,
      displayName,
      isOnline: nextOnline,
      lat: hasValidCoords && payload.coords ? payload.coords.lat : 0,
      lng: hasValidCoords && payload.coords ? payload.coords.lng : 0,
      gpsUpdatedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
  batch.set(doc(db, 'driverPackageOrders', packageOrderId), packageOrderPayload);

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function activateDriverGoOrderAdminInFirestore(
  user: User,
  payload: {
    activatedAt: string;
    goOrderProofSig: string;
    displayName?: string;
    phone?: string;
    coords?: LatLngPoint | null;
    autoOnline?: boolean;
  }
): Promise<void> {
  const uid = sanitizeId(user.uid);
  const path = `drivers/${uid}`;
  const displayName = clampStr(
    payload.displayName || user.displayName || user.email?.split('@')[0],
    100,
    'Admin Driver MUBA.JEK'
  );
  const phone = clampStr(payload.phone, 32);
  const hasValidCoords = Boolean(
    payload.coords && isWithinIndonesia(payload.coords.lat, payload.coords.lng)
  );
  const nextOnline = Boolean(payload.autoOnline && hasValidCoords);
  const cleanProofSig = clampStr(payload.goOrderProofSig, 128);
  const packageOrderId = sanitizeId(`pkg_go_${uid}_${Date.now()}`);

  const driverDocPayload: Record<string, unknown> = {
    uid,
    displayName,
    phone,
    isOnline: nextOnline,
    systemButtonUnlocked: true,
    mitraPackageType: 'go_order_admin' as DriverMitraPackageType,
    mitraPackageStatus: 'active' as DriverMitraPackageStatus,
    mitraPackagePurchasedAt: clampStr(payload.activatedAt, 40),
    mitraPackageExpiresAt: '',
    mitraPackageExpiresAtMs: 0,
    mitraPaymentId: '',
    goOrderProofSig: cleanProofSig,
    mitraVerificationMessage:
      'GO ORDER ADMIN AKTIF — Terima order tanpa membeli paket hemat.',
    updatedAt: serverTimestamp(),
  };

  if (hasValidCoords && payload.coords) {
    driverDocPayload.driverLat = payload.coords.lat;
    driverDocPayload.driverLng = payload.coords.lng;
    driverDocPayload.gpsUpdatedAt = serverTimestamp();
  }

  const packageOrderPayload: Record<string, unknown> = {
    id: packageOrderId,
    driverUid: uid,
    driverName: displayName,
    ...(phone ? { driverPhone: phone } : {}),
    packageId: 'go_order_admin',
    packageTitle: 'GO ORDER (Khusus Admin)',
    price: 0,
    durationLabel: 'Aktif Admin',
    paymentMethod: 'GO ORDER ADMIN',
    goOrderProofSig: cleanProofSig,
    status: 'active',
    purchasedAt: clampStr(payload.activatedAt, 40),
    expiresAt: '',
    expiresAtMs: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const batch = writeBatch(db);
  batch.set(doc(db, 'drivers', uid), driverDocPayload, { merge: true });
  batch.set(
    doc(db, 'driverPresence', uid),
    {
      uid,
      displayName,
      isOnline: nextOnline,
      lat: hasValidCoords && payload.coords ? payload.coords.lat : 0,
      lng: hasValidCoords && payload.coords ? payload.coords.lng : 0,
      gpsUpdatedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
  batch.set(doc(db, 'driverPackageOrders', packageOrderId), packageOrderPayload);

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deactivateDriverGoOrderAdminInFirestore(
  user: User
): Promise<void> {
  const uid = sanitizeId(user.uid);
  const path = `drivers/${uid}`;

  const batch = writeBatch(db);
  batch.set(
    doc(db, 'drivers', uid),
    {
      uid,
      isOnline: false,
      systemButtonUnlocked: false,
      mitraPackageType: 'none',
      mitraPackageStatus: 'locked' as DriverMitraPackageStatus,
      mitraVerificationMessage:
        'GO ORDER admin nonaktif — Tombol terkunci sistem.',
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
  batch.set(
    doc(db, 'driverPresence', uid),
    {
      uid,
      isOnline: false,
      lat: 0,
      lng: 0,
      gpsUpdatedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function expireDriverMitraPackageInFirestore(
  user: User,
  profile?: { displayName?: string; phone?: string; mitraPackageType?: string } | null
): Promise<void> {
  const uid = sanitizeId(user.uid);
  const path = `drivers/${uid}`;
  const displayName = clampStr(
    profile?.displayName || user.displayName || user.email?.split('@')[0],
    100,
    'Driver MUBA.JEK'
  );
  const phone = clampStr(profile?.phone, 32);
  const isGoOrder = profile?.mitraPackageType === 'go_order_admin';

  const batch = writeBatch(db);
  batch.set(
    doc(db, 'drivers', uid),
    {
      uid,
      displayName,
      phone,
      isOnline: false,
      systemButtonUnlocked: false,
      mitraPackageType: 'none',
      mitraPackageStatus: (isGoOrder ? 'locked' : 'expired') as DriverMitraPackageStatus,
      mitraVerificationMessage: isGoOrder
        ? 'GO ORDER admin nonaktif — Tombol terkunci sistem.'
        : 'Masa aktif paket Mitra telah habis. Tombol GO ONLINE terkunci kembali sampai membeli paket hemat.',
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
  batch.set(
    doc(db, 'driverPresence', uid),
    {
      uid,
      displayName,
      isOnline: false,
      lat: 0,
      lng: 0,
      gpsUpdatedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function recordPaymentVerificationToFirestore(
  user: User,
  entry: {
    paymentMethod: PaymentMethodChoice;
    expectedAmount: number;
    status: 'pending' | 'verified' | 'rejected';
    reason: string;
    proofHash: string;
    rejectionCode?: string;
    receiptTimestampText?: string;
    buktiPembayaranUrl?: string;
  }
): Promise<string> {
  const uid = sanitizeId(user.uid);
  const attemptId = sanitizeId(
    `pv_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  );
  const path = `paymentVerifications/${attemptId}`;
  const rawExpected = Number(entry.expectedAmount);
  const clampedAmount = Number.isFinite(rawExpected)
    ? Math.max(0, Math.round(rawExpected))
    : 0;

  const docData: Record<string, unknown> = {
    id: attemptId,
    uid,
    paymentMethod: entry.paymentMethod,
    expectedAmount: clampedAmount,
    status: entry.status,
    reason: clampStr(entry.reason, 400, entry.status),
    proofHash: clampStr(entry.proofHash, 128, 'none'),
    createdAt: serverTimestamp(),
  };

  if (entry.rejectionCode && entry.rejectionCode.trim()) {
    docData.rejectionCode = clampStr(entry.rejectionCode, 64);
  }
  if (entry.receiptTimestampText && entry.receiptTimestampText.trim()) {
    docData.receiptTimestampText = clampStr(entry.receiptTimestampText, 64);
  }
  if (entry.buktiPembayaranUrl && entry.buktiPembayaranUrl.trim()) {
    docData.bukti_pembayaran = clampStr(entry.buktiPembayaranUrl, 1000);
  }

  try {
    await setDoc(doc(db, 'paymentVerifications', attemptId), docData);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
  return attemptId;
}

export const DUPLICATE_PROOF_REJECTION_MESSAGE =
  'bukti ini sudah pernah di pakai user Lain. Dilarang memakai bukti yang sama. Tombol terkunci.';

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function normalizeTransactionKey(
  transactionIdRaw: string
): Promise<string> {
  const normalized = transactionIdRaw.trim().replace(/\s+/g, '').toUpperCase();
  const hash = await sha256Hex(`tx:${normalized}`);
  return `tx_${hash}`;
}

export async function computeImageProofHash(
  imageDataUrl: string
): Promise<string> {
  return sha256Hex(imageDataUrl.trim());
}

export async function checkPaymentReuseInFirestore(
  txKey: string | null | undefined,
  proofHash: string
): Promise<{ reused: boolean; reason?: 'transaction' | 'image'; message?: string }> {
  try {
    const cleanProofHash = sanitizeId(proofHash);
    const cleanTxKey = txKey ? sanitizeId(txKey) : null;

    const [txSnap, imgSnap] = await Promise.all([
      cleanTxKey ? getDoc(doc(db, 'usedTransactions', cleanTxKey)) : Promise.resolve(null),
      getDoc(doc(db, 'usedProofImages', cleanProofHash)),
    ]);

    if (txSnap && txSnap.exists()) {
      return {
        reused: true,
        reason: 'transaction',
        message: DUPLICATE_PROOF_REJECTION_MESSAGE,
      };
    }
    if (imgSnap.exists()) {
      return {
        reused: true,
        reason: 'image',
        message: DUPLICATE_PROOF_REJECTION_MESSAGE,
      };
    }
    return { reused: false };
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.GET,
      txKey ? `usedTransactions/${txKey}` : `usedProofImages/${proofHash}`
    );
    return { reused: false };
  }
}

export async function completePaymentVerificationInFirestore(
  user: User,
  payload: {
    expectedAmount: number;
    transactionId?: string;
    txKey?: string;
    proofHash: string;
    proofFileName: string;
    paymentMethod: PaymentMethodChoice;
    buktiPembayaranUrl?: string;
    receiptTimestampText?: string;
    verifiedServerAt?: string;
  }
): Promise<string> {
  const uid = sanitizeId(user.uid);
  const paymentId = sanitizeId(
    `pay_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  );
  const proofHash = sanitizeId(payload.proofHash);
  const txKey = sanitizeId(payload.txKey || `tx_${proofHash.slice(0, 48)}`);
  const cleanTxId =
    clampStr(payload.transactionId, 128) || `PHOTO-${proofHash.slice(0, 16)}`;
  const safeFileName = clampStr(payload.proofFileName, 200, 'bukti-transfer');
  const cleanBuktiUrl = clampStr(payload.buktiPembayaranUrl, 500);
  const rawExpected = Number(payload.expectedAmount);
  const clampedAmount = Number.isFinite(rawExpected)
    ? Math.max(0, Math.round(rawExpected))
    : 0;

  const paymentRef = doc(db, 'payments', paymentId);
  const usedTxRef = doc(db, 'usedTransactions', txKey);
  const usedImgRef = doc(db, 'usedProofImages', proofHash);

  const paymentDoc: Record<string, unknown> = {
    id: paymentId,
    userId: uid,
    expectedAmount: clampedAmount,
    paymentStatus: 'verified',
    used: true,
    transactionId: cleanTxId,
    proofHash,
    proofFileName: safeFileName,
    paymentMethod: payload.paymentMethod,
    ...(cleanBuktiUrl ? { bukti_pembayaran: cleanBuktiUrl } : {}),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    verifiedAt: serverTimestamp(),
  };

  if (payload.receiptTimestampText && payload.receiptTimestampText.trim()) {
    paymentDoc.receiptTimestampText = clampStr(payload.receiptTimestampText, 64);
  }
  if (payload.verifiedServerAt && payload.verifiedServerAt.trim()) {
    paymentDoc.verifiedServerAt = clampStr(payload.verifiedServerAt, 40);
  }

  try {
    await runTransaction(db, async (tx) => {
      const [txSnap, imgSnap] = await Promise.all([
        tx.get(usedTxRef),
        tx.get(usedImgRef),
      ]);

      if (txSnap.exists() || imgSnap.exists()) {
        throw new Error('PROOF_OR_TX_ALREADY_USED');
      }

      tx.set(paymentRef, paymentDoc);

      tx.set(usedTxRef, {
        txKey,
        transactionId: cleanTxId,
        userId: uid,
        paymentId,
        expectedAmount: clampedAmount,
        verifiedAt: serverTimestamp(),
      });

      tx.set(usedImgRef, {
        proofHash,
        proofFileName: safeFileName,
        userId: uid,
        paymentId,
        txKey,
        verifiedAt: serverTimestamp(),
      });
    });
  } catch (error) {
    if (error instanceof Error && error.message === 'PROOF_OR_TX_ALREADY_USED') {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `payments/${paymentId}`);
  }

  return paymentId;
}

export async function createCustomerReportInFirestore(
  user: User,
  payload: {
    customerName: string;
    driverUid?: string;
    driverName: string;
    driverPhone?: string;
    orderId?: string;
    orderCode: string;
    reportContent: string;
  }
): Promise<string> {
  const uid = sanitizeId(user.uid);
  const reportId = sanitizeId(
    `rep_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  );
  const cleanDriverUid = payload.driverUid?.trim()
    ? sanitizeId(payload.driverUid.trim())
    : '';
  const path = `customerReports/${reportId}`;

  const docData: Record<string, unknown> = {
    id: reportId,
    customerUid: uid,
    customerName: clampStr(
      payload.customerName || user.displayName || 'Customer MUBA.JEK',
      100,
      'Customer MUBA.JEK'
    ),
    driverUid: cleanDriverUid,
    driverName: clampStr(payload.driverName, 100, 'Driver MUBA.JEK'),
    orderCode: clampStr(payload.orderCode, 32, '-'),
    reportContent: clampStr(
      payload.reportContent,
      1000,
      'Laporan keamanan customer terhadap driver'
    ),
    status: 'belum di tindak' as CustomerReportStatus,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (user.email && user.email.trim()) {
    docData.customerEmail = clampStr(user.email, 200);
  }
  if (payload.driverPhone && payload.driverPhone.trim()) {
    docData.driverPhone = clampStr(payload.driverPhone, 32);
  }
  if (payload.orderId && payload.orderId.trim()) {
    docData.orderId = clampStr(payload.orderId, 128);
  }

  try {
    await setDoc(doc(db, 'customerReports', reportId), docData);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
  return reportId;
}

export function subscribeCustomerReportsForAdmin(
  onReports: (reports: CustomerReport[]) => void
): () => void {
  const path = 'customerReports';
  return onSnapshot(
    collection(db, 'customerReports'),
    (snap) => {
      const items: CustomerReport[] = snap.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          id: String(data.id || d.id),
          customerUid: String(data.customerUid || ''),
          customerName: String(data.customerName || 'Customer MUBA.JEK'),
          customerEmail:
            typeof data.customerEmail === 'string'
              ? data.customerEmail
              : undefined,
          driverUid: String(data.driverUid || ''),
          driverName: String(data.driverName || 'Driver MUBA.JEK'),
          driverPhone:
            typeof data.driverPhone === 'string' ? data.driverPhone : undefined,
          orderId: typeof data.orderId === 'string' ? data.orderId : undefined,
          orderCode: String(data.orderCode || '-'),
          reportContent: String(data.reportContent || ''),
          status:
            data.status === 'sudah di BLOKIR'
              ? 'sudah di BLOKIR'
              : 'belum di tindak',
          actionByUid:
            typeof data.actionByUid === 'string' ? data.actionByUid : undefined,
          actionAt:
            typeof data.actionAt === 'string' ? data.actionAt : undefined,
          createdAt: toIsoString(data.createdAt),
          updatedAt: data.updatedAt ? toIsoString(data.updatedAt) : undefined,
        };
      });
      items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      onReports(items);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function getDriverDetailFromFirestore(
  driverUidRaw: string,
  fallback?: { driverName?: string; driverPhone?: string }
): Promise<DriverAccountDetail | null> {
  const driverUid = driverUidRaw.trim() ? sanitizeId(driverUidRaw.trim()) : '';
  if (!driverUid) {
    if (!fallback?.driverName) return null;
    return {
      uid: '-',
      displayName: fallback.driverName,
      phone: fallback.driverPhone || '-',
      isOnline: false,
      accountStatus: 'active',
      isBlocked: false,
    };
  }

  try {
    const [driverSnap, userSnap] = await Promise.all([
      getDoc(doc(db, 'drivers', driverUid)),
      getDoc(doc(db, 'users', driverUid)).catch(() => null),
    ]);

    const d = driverSnap.exists()
      ? (driverSnap.data() as Record<string, unknown>)
      : null;
    const u =
      userSnap && userSnap.exists()
        ? (userSnap.data() as Record<string, unknown>)
        : null;

    if (!d && !u && !fallback?.driverName) {
      return null;
    }

    const isBlocked =
      d?.isBlocked === true ||
      d?.accountStatus === 'blocked_permanent' ||
      u?.isBlocked === true ||
      u?.accountStatus === 'blocked_permanent';

    return {
      uid: driverUid,
      displayName: String(
        d?.displayName || u?.displayName || fallback?.driverName || 'Driver MUBA.JEK'
      ),
      phone: String(d?.phone || fallback?.driverPhone || '-'),
      isOnline: d?.isOnline === true && !isBlocked,
      accountStatus: isBlocked ? 'blocked_permanent' : 'active',
      isBlocked,
      blockedAt: typeof d?.blockedAt === 'string' ? d.blockedAt : undefined,
      blockedReason:
        typeof d?.blockedReason === 'string' ? d.blockedReason : undefined,
      driverLat: typeof d?.driverLat === 'number' ? d.driverLat : undefined,
      driverLng: typeof d?.driverLng === 'number' ? d.driverLng : undefined,
      gpsUpdatedAt: d?.gpsUpdatedAt ? toIsoString(d.gpsUpdatedAt) : undefined,
      updatedAt: d?.updatedAt ? toIsoString(d.updatedAt) : undefined,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `drivers/${driverUid}`);
    return null;
  }
}

export async function blockDriverPermanentlyInFirestore(
  adminUser: User,
  report: CustomerReport
): Promise<void> {
  const adminUid = sanitizeId(adminUser.uid);
  const reportId = sanitizeId(report.id);
  const hasDriverUid = Boolean(report.driverUid && report.driverUid.trim());
  const driverUid = hasDriverUid ? sanitizeId(report.driverUid.trim()) : '';
  const nowIso = new Date().toISOString().slice(0, 40);
  const reason = clampStr(
    report.reportContent || `Laporan order ${report.orderCode}`,
    400,
    'Diblokir permanen oleh Admin'
  );

  const reportRef = doc(db, 'customerReports', reportId);

  try {
    await runTransaction(db, async (tx) => {
      const reportSnap = await tx.get(reportRef);
      if (!reportSnap.exists()) {
        throw new Error('REPORT_NOT_FOUND');
      }

      const driverRef = hasDriverUid ? doc(db, 'drivers', driverUid) : null;
      const presenceRef = hasDriverUid
        ? doc(db, 'driverPresence', driverUid)
        : null;
      const userRef = hasDriverUid ? doc(db, 'users', driverUid) : null;

      const [driverSnap, presenceSnap, userSnap] = await Promise.all([
        driverRef ? tx.get(driverRef) : Promise.resolve(null),
        presenceRef ? tx.get(presenceRef) : Promise.resolve(null),
        userRef ? tx.get(userRef) : Promise.resolve(null),
      ]);

      if (driverRef) {
        if (driverSnap && driverSnap.exists()) {
          tx.update(driverRef, {
            isOnline: false,
            accountStatus: 'blocked_permanent',
            isBlocked: true,
            blockedAt: nowIso,
            blockedReason: reason,
            updatedAt: serverTimestamp(),
          });
        } else {
          tx.set(driverRef, {
            uid: driverUid,
            displayName: clampStr(report.driverName, 100, 'Driver MUBA.JEK'),
            phone: clampStr(report.driverPhone, 32),
            isOnline: false,
            accountStatus: 'blocked_permanent',
            isBlocked: true,
            blockedAt: nowIso,
            blockedReason: reason,
            updatedAt: serverTimestamp(),
          });
        }
      }

      if (presenceRef && presenceSnap && presenceSnap.exists()) {
        tx.update(presenceRef, {
          isOnline: false,
          gpsUpdatedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      if (userRef && userSnap && userSnap.exists()) {
        tx.update(userRef, {
          accountStatus: 'blocked_permanent',
          isBlocked: true,
          updatedAt: serverTimestamp(),
        });
      }

      tx.update(reportRef, {
        status: 'sudah di BLOKIR' as CustomerReportStatus,
        actionByUid: adminUid,
        actionAt: nowIso,
        updatedAt: serverTimestamp(),
      });
    });
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `customerReports/${reportId}`
    );
  }
}

export async function unblockDriverInFirestore(
  adminUser: User,
  report: CustomerReport
): Promise<void> {
  const adminUid = sanitizeId(adminUser.uid);
  const reportId = sanitizeId(report.id);
  const hasDriverUid = Boolean(report.driverUid && report.driverUid.trim());
  const driverUid = hasDriverUid ? sanitizeId(report.driverUid.trim()) : '';
  const nowIso = new Date().toISOString().slice(0, 40);

  const reportRef = doc(db, 'customerReports', reportId);

  try {
    await runTransaction(db, async (tx) => {
      const reportSnap = await tx.get(reportRef);
      if (!reportSnap.exists()) {
        throw new Error('REPORT_NOT_FOUND');
      }

      const driverRef = hasDriverUid ? doc(db, 'drivers', driverUid) : null;
      const userRef = hasDriverUid ? doc(db, 'users', driverUid) : null;

      const [driverSnap, userSnap] = await Promise.all([
        driverRef ? tx.get(driverRef) : Promise.resolve(null),
        userRef ? tx.get(userRef) : Promise.resolve(null),
      ]);

      if (driverRef && driverSnap && driverSnap.exists()) {
        tx.update(driverRef, {
          accountStatus: 'active',
          isBlocked: false,
          blockedAt: '',
          blockedReason: '',
          updatedAt: serverTimestamp(),
        });
      }

      if (userRef && userSnap && userSnap.exists()) {
        tx.update(userRef, {
          accountStatus: 'active',
          isBlocked: false,
          updatedAt: serverTimestamp(),
        });
      }

      tx.update(reportRef, {
        status: 'belum di tindak' as CustomerReportStatus,
        actionByUid: adminUid,
        actionAt: nowIso,
        updatedAt: serverTimestamp(),
      });
    });
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `customerReports/${reportId}`
    );
  }
}

export function subscribeSavedLocations(
  uidRaw: string,
  onLocations: (locations: SavedCustomerLocation[]) => void
): () => void {
  const uid = sanitizeId(uidRaw);
  const path = `users/${uid}/savedLocations`;
  return onSnapshot(
    collection(db, 'users', uid, 'savedLocations'),
    (snap) => {
      const items: SavedCustomerLocation[] = snap.docs
        .map((d): SavedCustomerLocation => {
          const data = d.data() as Record<string, unknown>;
          const kind: 'pickup' | 'destination' | 'both' =
            data.kind === 'pickup' ||
            data.kind === 'destination' ||
            data.kind === 'both'
              ? data.kind
              : 'both';
          return {
            id: String(data.id || d.id),
            uid: String(data.uid || uid),
            label: String(data.label || 'Lokasi Tersimpan'),
            address: String(data.address || ''),
            lat: Number(data.lat),
            lng: Number(data.lng),
            kind,
            createdAt: toIsoString(data.createdAt),
            updatedAt: data.updatedAt ? toIsoString(data.updatedAt) : undefined,
          };
        })
        .filter(
          (loc) =>
            Boolean(loc.address) &&
            Number.isFinite(loc.lat) &&
            Number.isFinite(loc.lng)
        );
      items.sort((a, b) =>
        (b.updatedAt || b.createdAt || '').localeCompare(
          a.updatedAt || a.createdAt || ''
        )
      );
      onLocations(items);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function saveCustomerLocationToFirestore(
  user: User,
  payload: {
    label: string;
    address: string;
    lat: number;
    lng: number;
    kind?: 'pickup' | 'destination' | 'both';
  }
): Promise<SavedCustomerLocation> {
  const uid = sanitizeId(user.uid);
  const locationId = sanitizeId(
    `loc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
  );
  const cleanLabel = clampStr(payload.label, 60, 'Lokasi Tersimpan');
  const cleanAddress = clampStr(payload.address, 300);
  const lat = Number(payload.lat);
  const lng = Number(payload.lng);
  const kind = payload.kind || 'both';
  const path = `users/${uid}/savedLocations/${locationId}`;

  if (!cleanAddress || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    throw new Error('Alamat dan koordinat Google Maps / GPS wajib valid.');
  }

  try {
    await setDoc(doc(db, 'users', uid, 'savedLocations', locationId), {
      id: locationId,
      uid,
      label: cleanLabel,
      address: cleanAddress,
      lat,
      lng,
      kind,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    // Keep private info savedAddress synced as the latest saved address
    await setDoc(
      doc(db, 'users', uid, 'private', 'info'),
      {
        uid,
        email: clampStr(user.email || `${uid}@mubajek.app`, 200),
        savedAddress: cleanAddress,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  return {
    id: locationId,
    uid,
    label: cleanLabel,
    address: cleanAddress,
    lat,
    lng,
    kind,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

export async function deleteSavedLocationFromFirestore(
  user: User,
  locationIdRaw: string
): Promise<void> {
  const uid = sanitizeId(user.uid);
  const locationId = sanitizeId(locationIdRaw);
  const path = `users/${uid}/savedLocations/${locationId}`;

  try {
    await deleteDoc(doc(db, 'users', uid, 'savedLocations', locationId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeAdminShareLinks(
  onLinks: (links: AdminShareLink[]) => void
): () => void {
  const path = 'shareLinks';
  return onSnapshot(
    collection(db, path),
    (snap) => {
      const items: AdminShareLink[] = snap.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        const rawType = data.linkType;
        const linkType: ShareLinkType =
          rawType === 'customer' || rawType === 'driver' ? rawType : 'public';
        return {
          id: String(data.id || d.id),
          linkType,
          title: String(data.title || 'Link Aplikasi MUBA.JEK'),
          url: String(data.url || ''),
          createdByUid: String(data.createdByUid || ''),
          active: data.active !== false,
          createdAt: toIsoString(data.createdAt),
          updatedAt: data.updatedAt ? toIsoString(data.updatedAt) : undefined,
        };
      });
      items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      onLinks(items);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function saveShareLinkToFirestore(
  user: User,
  payload: {
    id: string;
    linkType: ShareLinkType;
    title: string;
    url: string;
  }
): Promise<AdminShareLink> {
  const linkId = sanitizeId(payload.id);
  const uid = sanitizeId(user.uid);
  const title = clampStr(payload.title, 120, 'Link MUBA.JEK');
  const url = clampStr(payload.url, 500, '');
  const path = `shareLinks/${linkId}`;

  try {
    await setDoc(doc(db, 'shareLinks', linkId), {
      id: linkId,
      linkType: payload.linkType,
      title,
      url,
      createdByUid: uid,
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  const nowIso = new Date().toISOString();
  return {
    id: linkId,
    linkType: payload.linkType,
    title,
    url,
    createdByUid: uid,
    active: true,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export async function deleteShareLinkFromFirestore(
  linkIdRaw: string
): Promise<void> {
  const linkId = sanitizeId(linkIdRaw);
  const path = `shareLinks/${linkId}`;
  try {
    await deleteDoc(doc(db, 'shareLinks', linkId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeAllOrdersForAdmin(
  onOrders: (orders: Order[]) => void
): () => void {
  let ordersMap = new Map<string, Order>();
  let dispatchMap = new Map<string, Order>();

  const emitMerged = () => {
    const combined = new Map<string, Order>();
    dispatchMap.forEach((o, id) => combined.set(id, o));
    ordersMap.forEach((o, id) => combined.set(id, o));
    const list = Array.from(combined.values()).sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt)
    );
    onOrders(list);
  };

  const unsubOrders = onSnapshot(
    collection(db, 'orders'),
    (snap) => {
      const next = new Map<string, Order>();
      snap.docs.forEach((d) => {
        const raw = d.data() as Record<string, unknown>;
        void syncLegacyOrderDriverFieldsToFirestore(d.id, raw);
        const mapped = mapOrderDoc(raw, d.id);
        next.set(mapped.id, mapped);
      });
      ordersMap = next;
      emitMerged();
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'orders');
    }
  );

  const unsubDispatch = onSnapshot(
    collection(db, 'openDispatch'),
    (snap) => {
      const next = new Map<string, Order>();
      snap.docs.forEach((d) => {
        const data = d.data() as Record<string, unknown>;
        const mapped = mapOrderDoc(
          {
            ...data,
            id: data.orderId || d.id,
          },
          d.id
        );
        mapped.isOpenDispatchOnly = true;
        next.set(mapped.id, mapped);
      });
      dispatchMap = next;
      emitMerged();
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'openDispatch');
    }
  );

  return () => {
    unsubOrders();
    unsubDispatch();
  };
}

export async function deleteOrderCompletelyAsAdmin(
  orderIdRaw: string,
  measurementIdRaw?: string
): Promise<void> {
  const orderId = sanitizeId(orderIdRaw);
  const measurementId = sanitizeId(measurementIdRaw || `meas_${orderId}`);

  const batch = writeBatch(db);
  batch.delete(doc(db, 'orders', orderId));
  batch.delete(doc(db, 'openDispatch', orderId));
  batch.delete(doc(db, 'distanceMeasurements', measurementId));

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `orders/${orderId}`);
  }
}

export async function deleteOrdersByCodesAsAdmin(
  targetCodesRaw: string[]
): Promise<{ deletedCount: number; matchedCodes: string[] }> {
  const normalizedTargets = new Set(
    targetCodesRaw.map((c) => c.trim().toUpperCase()).filter(Boolean)
  );
  if (normalizedTargets.size === 0) {
    return { deletedCount: 0, matchedCodes: [] };
  }

  try {
    const [ordersSnap, dispatchSnap, measSnap] = await Promise.all([
      getDocs(collection(db, 'orders')),
      getDocs(collection(db, 'openDispatch')),
      getDocs(collection(db, 'distanceMeasurements')),
    ]);

    const matchedOrderIds = new Set<string>();
    const matchedCodes = new Set<string>();
    const refsToDelete: ReturnType<typeof doc>[] = [];

    ordersSnap.docs.forEach((d) => {
      const data = d.data() as { orderCode?: unknown; id?: unknown; measurementId?: unknown };
      const code = String(data.orderCode || '').trim().toUpperCase();
      if (normalizedTargets.has(code) || normalizedTargets.has(d.id.toUpperCase())) {
        matchedOrderIds.add(String(data.id || d.id));
        matchedOrderIds.add(d.id);
        if (code) matchedCodes.add(code);
        refsToDelete.push(d.ref);
        if (typeof data.measurementId === 'string' && data.measurementId) {
          refsToDelete.push(doc(db, 'distanceMeasurements', sanitizeId(data.measurementId)));
        }
      }
    });

    dispatchSnap.docs.forEach((d) => {
      const data = d.data() as { orderCode?: unknown; orderId?: unknown; measurementId?: unknown };
      const code = String(data.orderCode || '').trim().toUpperCase();
      const oid = String(data.orderId || d.id);
      if (
        normalizedTargets.has(code) ||
        normalizedTargets.has(d.id.toUpperCase()) ||
        matchedOrderIds.has(oid) ||
        matchedOrderIds.has(d.id)
      ) {
        matchedOrderIds.add(oid);
        matchedOrderIds.add(d.id);
        if (code) matchedCodes.add(code);
        refsToDelete.push(d.ref);
        if (typeof data.measurementId === 'string' && data.measurementId) {
          refsToDelete.push(doc(db, 'distanceMeasurements', sanitizeId(data.measurementId)));
        }
      }
    });

    measSnap.docs.forEach((d) => {
      const data = d.data() as { orderId?: unknown };
      const oid = String(data.orderId || '');
      if (oid && matchedOrderIds.has(oid)) {
        refsToDelete.push(d.ref);
      }
    });

    // Deduplicate paths and delete in chunks of 400
    const uniqueByPath = new Map<string, ReturnType<typeof doc>>();
    refsToDelete.forEach((ref) => {
      uniqueByPath.set(ref.path, ref);
    });
    const allRefs = Array.from(uniqueByPath.values());

    for (let i = 0; i < allRefs.length; i += 400) {
      const batch = writeBatch(db);
      allRefs.slice(i, i + 400).forEach((ref) => batch.delete(ref));
      await batch.commit();
    }

    return {
      deletedCount: matchedOrderIds.size,
      matchedCodes: Array.from(matchedCodes),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'orders');
    return { deletedCount: 0, matchedCodes: [] };
  }
}

export function subscribeDriverPackages(
  onPackages: (packages: DriverMitraPackageDefinition[]) => void
): () => void {
  const path = 'driverPackages';
  const orderIndex: Record<PaidDriverMitraPackageId, number> = {
    paket_mini: 0,
    paket_hemat: 1,
    paket_juara: 2,
  };

  return onSnapshot(
    collection(db, path),
    (snap) => {
      if (snap.empty) {
        onPackages(DRIVER_MITRA_PACKAGES);
        return;
      }

      const byId = new Map<PaidDriverMitraPackageId, DriverMitraPackageDefinition>();
      DRIVER_MITRA_PACKAGES.forEach((def) => byId.set(def.id, def));

      snap.docs.forEach((d) => {
        const data = d.data() as Record<string, unknown>;
        const idRaw = String(data.id || d.id);
        if (
          idRaw !== 'paket_mini' &&
          idRaw !== 'paket_hemat' &&
          idRaw !== 'paket_juara'
        ) {
          return;
        }
        const fallback = byId.get(idRaw) || DRIVER_MITRA_PACKAGES[0];
        byId.set(idRaw, {
          id: idRaw,
          title: String(data.title || fallback.title),
          price:
            typeof data.price === 'number' && Number.isFinite(data.price)
              ? Math.max(0, Math.round(data.price))
              : fallback.price,
          priceLabel: String(data.priceLabel || fallback.priceLabel),
          durationLabel: String(data.durationLabel || fallback.durationLabel),
          durationMs:
            typeof data.durationMs === 'number' && data.durationMs >= 60000
              ? data.durationMs
              : fallback.durationMs,
          description: String(data.description || fallback.description),
          active: data.active !== false,
          updatedAt: data.updatedAt ? toIsoString(data.updatedAt) : undefined,
        });
      });

      const list = Array.from(byId.values()).sort(
        (a, b) => orderIndex[a.id] - orderIndex[b.id]
      );
      onPackages(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function ensureDefaultDriverPackagesInFirestore(
  adminUser: User
): Promise<void> {
  const uid = sanitizeId(adminUser.uid);
  try {
    const snap = await getDocs(collection(db, 'driverPackages'));
    const existingIds = new Set(snap.docs.map((d) => d.id));
    const missing = DRIVER_MITRA_PACKAGES.filter((p) => !existingIds.has(p.id));
    if (missing.length === 0) return;

    const batch = writeBatch(db);
    missing.forEach((pkg) => {
      batch.set(doc(db, 'driverPackages', pkg.id), {
        id: pkg.id,
        title: clampStr(pkg.title, 80),
        price: Math.max(0, Math.round(pkg.price)),
        priceLabel: clampStr(pkg.priceLabel, 80),
        durationLabel: clampStr(pkg.durationLabel, 80),
        durationMs: Math.max(60000, Math.round(pkg.durationMs)),
        description: clampStr(pkg.description, 400),
        active: pkg.active !== false,
        updatedByUid: uid,
        updatedAt: serverTimestamp(),
      });
    });
    await batch.commit();
  } catch {
    // Non-fatal auto-bootstrap
  }
}

export async function saveDriverPackageInFirestore(
  adminUser: User,
  pkg: DriverMitraPackageDefinition
): Promise<void> {
  const uid = sanitizeId(adminUser.uid);
  const pkgId = sanitizeId(pkg.id);
  const path = `driverPackages/${pkgId}`;

  try {
    await setDoc(doc(db, 'driverPackages', pkgId), {
      id: pkgId,
      title: clampStr(pkg.title, 80, pkg.id),
      price: Math.max(0, Math.round(Number(pkg.price) || 0)),
      priceLabel: clampStr(pkg.priceLabel, 80, `Rp ${pkg.price}`),
      durationLabel: clampStr(pkg.durationLabel, 80, 'Aktif'),
      durationMs: Math.max(60000, Math.round(Number(pkg.durationMs) || 86400000)),
      description: clampStr(pkg.description, 400, pkg.title),
      active: pkg.active !== false,
      updatedByUid: uid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function subscribeAllDriversForAdmin(
  onDrivers: (drivers: DriverAccountDetail[]) => void
): () => void {
  const path = 'drivers';
  return onSnapshot(
    collection(db, path),
    (snap) => {
      const list: DriverAccountDetail[] = snap.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        const isBlocked =
          data.isBlocked === true || data.accountStatus === 'blocked_permanent';
        const pkgType: DriverMitraPackageType =
          data.mitraPackageType === 'paket_mini' ||
          data.mitraPackageType === 'paket_hemat' ||
          data.mitraPackageType === 'paket_juara' ||
          data.mitraPackageType === 'go_order_admin'
            ? data.mitraPackageType
            : 'none';
        const pkgStatus: DriverMitraPackageStatus =
          data.mitraPackageStatus === 'active' ||
          data.mitraPackageStatus === 'expired'
            ? data.mitraPackageStatus
            : 'locked';

        return {
          uid: String(data.uid || d.id),
          displayName: String(data.displayName || 'Driver MUBA.JEK'),
          phone: String(data.phone || '-'),
          isOnline: data.isOnline === true && !isBlocked,
          accountStatus: isBlocked ? 'blocked_permanent' : 'active',
          isBlocked,
          blockedAt:
            typeof data.blockedAt === 'string' && data.blockedAt
              ? data.blockedAt
              : undefined,
          blockedReason:
            typeof data.blockedReason === 'string' && data.blockedReason
              ? data.blockedReason
              : undefined,
          driverLat:
            typeof data.driverLat === 'number' ? data.driverLat : undefined,
          driverLng:
            typeof data.driverLng === 'number' ? data.driverLng : undefined,
          gpsUpdatedAt: data.gpsUpdatedAt
            ? toIsoString(data.gpsUpdatedAt)
            : undefined,
          systemButtonUnlocked: data.systemButtonUnlocked === true,
          mitraPackageType: pkgType,
          mitraPackageStatus: pkgStatus,
          mitraPackagePurchasedAt:
            typeof data.mitraPackagePurchasedAt === 'string'
              ? data.mitraPackagePurchasedAt
              : undefined,
          mitraPackageExpiresAt:
            typeof data.mitraPackageExpiresAt === 'string'
              ? data.mitraPackageExpiresAt
              : undefined,
          mitraPackageExpiresAtMs:
            typeof data.mitraPackageExpiresAtMs === 'number'
              ? data.mitraPackageExpiresAtMs
              : undefined,
          bukti_pembayaran:
            typeof data.bukti_pembayaran === 'string'
              ? data.bukti_pembayaran
              : undefined,
          selfiePhotoUrl:
            typeof data.selfiePhotoUrl === 'string'
              ? data.selfiePhotoUrl
              : undefined,
          vehiclePhotoUrl:
            typeof data.vehiclePhotoUrl === 'string'
              ? data.vehiclePhotoUrl
              : undefined,
          updatedAt: data.updatedAt ? toIsoString(data.updatedAt) : undefined,
        };
      });

      list.sort((a, b) => {
        if (a.isOnline !== b.isOnline) return a.isOnline ? -1 : 1;
        return (b.updatedAt || '').localeCompare(a.updatedAt || '');
      });
      onDrivers(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export function subscribeAllDriverPackageOrdersForAdmin(
  onOrders: (orders: DriverPackageOrderRecord[]) => void
): () => void {
  const path = 'driverPackageOrders';
  return onSnapshot(
    collection(db, path),
    (snap) => {
      const list: DriverPackageOrderRecord[] = snap.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        const rawPkgId = String(data.packageId || 'paket_mini');
        const packageId: PaidDriverMitraPackageId | 'go_order_admin' =
          rawPkgId === 'paket_hemat' ||
          rawPkgId === 'paket_juara' ||
          rawPkgId === 'go_order_admin'
            ? rawPkgId
            : 'paket_mini';
        const rawMethod = String(data.paymentMethod || 'NO. DANA');
        const paymentMethod: PaymentMethodChoice | 'GO ORDER ADMIN' =
          rawMethod === 'REK. BRI' ||
          rawMethod === 'QRIS DANA' ||
          rawMethod === 'GO ORDER ADMIN'
            ? rawMethod
            : 'NO. DANA';

        return {
          id: String(data.id || d.id),
          driverUid: String(data.driverUid || ''),
          driverName: String(data.driverName || 'Driver MUBA.JEK'),
          driverPhone:
            typeof data.driverPhone === 'string' && data.driverPhone
              ? data.driverPhone
              : undefined,
          packageId,
          packageTitle: String(data.packageTitle || packageId),
          price: Number(data.price || 0),
          durationLabel: String(data.durationLabel || '-'),
          paymentMethod,
          paymentId:
            typeof data.paymentId === 'string' && data.paymentId
              ? data.paymentId
              : undefined,
          bukti_pembayaran:
            typeof data.bukti_pembayaran === 'string' && data.bukti_pembayaran
              ? data.bukti_pembayaran
              : undefined,
          goOrderProofSig:
            typeof data.goOrderProofSig === 'string' && data.goOrderProofSig
              ? data.goOrderProofSig
              : undefined,
          status: data.status === 'expired' ? 'expired' : 'active',
          purchasedAt: String(data.purchasedAt || toIsoString(data.createdAt)),
          expiresAt:
            typeof data.expiresAt === 'string' && data.expiresAt
              ? data.expiresAt
              : undefined,
          expiresAtMs:
            typeof data.expiresAtMs === 'number'
              ? data.expiresAtMs
              : undefined,
          createdAt: toIsoString(data.createdAt),
          updatedAt: data.updatedAt ? toIsoString(data.updatedAt) : undefined,
        };
      });

      list.sort((a, b) =>
        (b.purchasedAt || b.createdAt).localeCompare(
          a.purchasedAt || a.createdAt
        )
      );
      onOrders(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function updateDriverBlockDirectInFirestore(
  _adminUser: User,
  driverUidRaw: string,
  options: { block: boolean; driverName?: string; reason?: string }
): Promise<void> {
  const driverUid = sanitizeId(driverUidRaw);
  const nowIso = new Date().toISOString().slice(0, 40);
  const driverRef = doc(db, 'drivers', driverUid);
  const presenceRef = doc(db, 'driverPresence', driverUid);
  const userRef = doc(db, 'users', driverUid);

  try {
    await runTransaction(db, async (tx) => {
      const [driverSnap, presenceSnap, userSnap] = await Promise.all([
        tx.get(driverRef),
        tx.get(presenceRef),
        tx.get(userRef),
      ]);

      if (options.block) {
        const reason = clampStr(
          options.reason,
          400,
          'Diblokir permanen oleh Admin MUBA.JEK'
        );
        if (driverSnap.exists()) {
          tx.update(driverRef, {
            isOnline: false,
            accountStatus: 'blocked_permanent',
            isBlocked: true,
            blockedAt: nowIso,
            blockedReason: reason,
            updatedAt: serverTimestamp(),
          });
        } else {
          tx.set(driverRef, {
            uid: driverUid,
            displayName: clampStr(options.driverName, 100, 'Driver MUBA.JEK'),
            phone: '',
            isOnline: false,
            accountStatus: 'blocked_permanent',
            isBlocked: true,
            blockedAt: nowIso,
            blockedReason: reason,
            updatedAt: serverTimestamp(),
          });
        }

        if (presenceSnap.exists()) {
          tx.update(presenceRef, {
            isOnline: false,
            gpsUpdatedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        if (userSnap.exists()) {
          tx.update(userRef, {
            accountStatus: 'blocked_permanent',
            isBlocked: true,
            updatedAt: serverTimestamp(),
          });
        }
      } else {
        if (driverSnap.exists()) {
          tx.update(driverRef, {
            accountStatus: 'active',
            isBlocked: false,
            blockedAt: '',
            blockedReason: '',
            updatedAt: serverTimestamp(),
          });
        }
        if (userSnap.exists()) {
          tx.update(userRef, {
            accountStatus: 'active',
            isBlocked: false,
            updatedAt: serverTimestamp(),
          });
        }
      }
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `drivers/${driverUid}`);
  }
}

export function subscribeAllUsersForAdmin(
  onUsers: (users: RegisteredUserRecord[]) => void
): () => void {
  const path = 'users';
  return onSnapshot(
    collection(db, path),
    (snap) => {
      const list: RegisteredUserRecord[] = snap.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        const role: 'customer' | 'driver' =
          data.role === 'driver' ? 'driver' : 'customer';
        const isBlocked =
          data.isBlocked === true || data.accountStatus === 'blocked_permanent';
        const createdAtIso = data.createdAt ? toIsoString(data.createdAt) : '';
        const registeredAt =
          typeof data.registeredAt === 'string' && data.registeredAt
            ? data.registeredAt
            : createdAtIso || new Date().toISOString();

        return {
          uid: String(data.uid || d.id),
          fullName: String(data.fullName || data.displayName || 'Pengguna MUBA.JEK'),
          displayName: String(data.displayName || data.fullName || 'Pengguna MUBA.JEK'),
          birthPlaceDate: String(data.birthPlaceDate || ''),
          phone: String(data.phone || ''),
          email: String(data.email || ''),
          plateNumber: String(data.plateNumber || ''),
          motorName: String(data.motorName || ''),
          motorColor: String(data.motorColor || ''),
          selfiePhotoUrl:
            typeof data.selfiePhotoUrl === 'string' ? data.selfiePhotoUrl : '',
          photoUrl: typeof data.photoUrl === 'string' ? data.photoUrl : '',
          vehiclePhotoUrl:
            typeof data.vehiclePhotoUrl === 'string' ? data.vehiclePhotoUrl : '',
          address: typeof data.address === 'string' ? data.address : '',
          role,
          statusUser: data.statusUser === 'driver' ? 'driver' : role,
          accountStatus: isBlocked ? 'blocked_permanent' : 'active',
          isBlocked,
          registeredAt,
          createdAt: createdAtIso || registeredAt,
          updatedAt: data.updatedAt ? toIsoString(data.updatedAt) : undefined,
        };
      });

      list.sort((a, b) =>
        (b.registeredAt || b.createdAt || '').localeCompare(
          a.registeredAt || a.createdAt || ''
        )
      );
      onUsers(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function upgradeCustomerToDriverInFirestore(
  user: User,
  profileInfo?: {
    displayName?: string;
    phone?: string;
  }
): Promise<void> {
  const uid = sanitizeId(user.uid);
  const safeName = clampStr(
    profileInfo?.displayName || user.displayName || user.email?.split('@')[0],
    120,
    'Mitra MUBA.JEK'
  );
  const safePhone = clampStr(profileInfo?.phone, 32, '');

  const userRef = doc(db, 'users', uid);
  const driverRef = doc(db, 'drivers', uid);

  try {
    await runTransaction(db, async (tx) => {
      const [userSnap, driverSnap] = await Promise.all([
        tx.get(userRef),
        tx.get(driverRef),
      ]);

      if (userSnap.exists()) {
        tx.update(userRef, {
          role: 'driver',
          statusUser: 'driver',
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(userRef, {
          uid,
          fullName: safeName,
          displayName: safeName,
          email: clampStr(user.email, 200, ''),
          phone: safePhone,
          role: 'driver',
          statusUser: 'driver',
          accountStatus: 'active',
          isBlocked: false,
          registeredAt: new Date().toISOString().slice(0, 40),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      if (!driverSnap.exists()) {
        tx.set(driverRef, {
          uid,
          displayName: safeName.slice(0, 100),
          phone: safePhone,
          isOnline: false,
          accountStatus: 'active',
          isBlocked: false,
          systemButtonUnlocked: false,
          mitraPackageType: 'none',
          mitraPackageStatus: 'locked',
          mitraVerificationMessage:
            'Terdaftar sebagai Driver. Beli Paket Hemat (MINI / HEMAT / JUARA) untuk membuka GO ONLINE.',
          updatedAt: serverTimestamp(),
        });
      } else {
        const dData = driverSnap.data() as { phone?: string; displayName?: string };
        const patch: Record<string, unknown> = {
          updatedAt: serverTimestamp(),
        };
        if (!dData.phone && safePhone) {
          patch.phone = safePhone;
        }
        if (!dData.displayName && safeName) {
          patch.displayName = safeName.slice(0, 100);
        }
        tx.update(driverRef, patch);
      }
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

export async function saveUserProfilePhotoInFirestore(
  user: User,
  photoUrl: string
): Promise<void> {
  const uid = sanitizeId(user.uid);
  const cleanUrl = clampStr(photoUrl, 500);
  if (!cleanUrl || !cleanUrl.startsWith('https://')) {
    throw new Error('URL foto Cloudinary tidak valid.');
  }

  const userRef = doc(db, 'users', uid);
  try {
    const snap = await getDoc(userRef).catch(() => null);
    const displayName = clampStr(
      user.displayName || user.email?.split('@')[0],
      120,
      'Pengguna MUBA.JEK'
    );
    if (snap && snap.exists()) {
      await setDoc(
        userRef,
        {
          photoUrl: cleanUrl,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    } else {
      await setDoc(userRef, {
        uid,
        fullName: displayName,
        displayName,
        email: clampStr(user.email, 200, ''),
        photoUrl: cleanUrl,
        role: 'customer',
        statusUser: 'customer',
        accountStatus: 'active',
        isBlocked: false,
        registeredAt: new Date().toISOString().slice(0, 40),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}`);
  }
}

export async function saveDriverPhotosInFirestore(
  user: User,
  photos: {
    selfiePhotoUrl?: string;
    vehiclePhotoUrl?: string;
    displayName?: string;
    phone?: string;
  }
): Promise<void> {
  const uid = sanitizeId(user.uid);
  const cleanSelfie = photos.selfiePhotoUrl
    ? clampStr(photos.selfiePhotoUrl, 500)
    : '';
  const cleanVehicle = photos.vehiclePhotoUrl
    ? clampStr(photos.vehiclePhotoUrl, 500)
    : '';
  if (!cleanSelfie && !cleanVehicle) return;

  const userRef = doc(db, 'users', uid);
  const driverRef = doc(db, 'drivers', uid);
  const [userSnap, driverSnap] = await Promise.all([
    getDoc(userRef).catch(() => null),
    getDoc(driverRef).catch(() => null),
  ]);

  const safeName = clampStr(
    photos.displayName || user.displayName || user.email?.split('@')[0],
    100,
    'Driver MUBA.JEK'
  );
  const safePhone = clampStr(photos.phone, 32, '');

  const batch = writeBatch(db);
  const photoPatch: Record<string, unknown> = {
    ...(cleanSelfie ? { selfiePhotoUrl: cleanSelfie } : {}),
    ...(cleanVehicle ? { vehiclePhotoUrl: cleanVehicle } : {}),
    updatedAt: serverTimestamp(),
  };

  if (userSnap && userSnap.exists()) {
    batch.set(userRef, photoPatch, { merge: true });
  } else {
    batch.set(userRef, {
      uid,
      fullName: safeName,
      displayName: safeName,
      email: clampStr(user.email, 200, ''),
      phone: safePhone,
      ...photoPatch,
      role: 'driver',
      statusUser: 'driver',
      accountStatus: 'active',
      isBlocked: false,
      registeredAt: new Date().toISOString().slice(0, 40),
      createdAt: serverTimestamp(),
    });
  }

  if (driverSnap && driverSnap.exists()) {
    batch.set(driverRef, photoPatch, { merge: true });
  } else {
    batch.set(driverRef, {
      uid,
      displayName: safeName,
      phone: safePhone,
      ...photoPatch,
      isOnline: false,
      accountStatus: 'active',
      isBlocked: false,
      systemButtonUnlocked: false,
      mitraPackageType: 'none',
      mitraPackageStatus: 'locked',
    });
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `drivers/${uid}`);
  }
}

export function subscribeAllPaymentsForAdmin(
  onPayments: (payments: AdminPaymentRecord[]) => void
): () => void {
  const path = 'payments';
  return onSnapshot(
    collection(db, path),
    (snap) => {
      const rankStatus = (status: AdminPaymentStatus): number => {
        if (status === 'pending') return 0;
        if (status === 'verified') return 1;
        return 2;
      };

      const list: AdminPaymentRecord[] = snap.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        const rawStatus = String(data.paymentStatus || 'pending');
        const paymentStatus: AdminPaymentStatus =
          rawStatus === 'verified' || rawStatus === 'rejected'
            ? rawStatus
            : 'pending';

        return {
          id: String(data.id || d.id),
          userId: String(data.userId || ''),
          expectedAmount:
            typeof data.expectedAmount === 'number' &&
            Number.isFinite(data.expectedAmount)
              ? data.expectedAmount
              : 0,
          paymentStatus,
          used: data.used === true,
          transactionId:
            typeof data.transactionId === 'string' && data.transactionId
              ? data.transactionId
              : undefined,
          proofHash:
            typeof data.proofHash === 'string' && data.proofHash
              ? data.proofHash
              : undefined,
          proofFileName:
            typeof data.proofFileName === 'string' && data.proofFileName
              ? data.proofFileName
              : undefined,
          paymentMethod:
            typeof data.paymentMethod === 'string' && data.paymentMethod
              ? data.paymentMethod
              : undefined,
          bukti_pembayaran:
            typeof data.bukti_pembayaran === 'string' && data.bukti_pembayaran
              ? data.bukti_pembayaran
              : undefined,
          receiptTimestampText:
            typeof data.receiptTimestampText === 'string' &&
            data.receiptTimestampText
              ? data.receiptTimestampText
              : undefined,
          verifiedServerAt:
            typeof data.verifiedServerAt === 'string' && data.verifiedServerAt
              ? data.verifiedServerAt
              : undefined,
          createdAt: data.createdAt ? toIsoString(data.createdAt) : undefined,
          updatedAt: data.updatedAt ? toIsoString(data.updatedAt) : undefined,
          verifiedAt: data.verifiedAt ? toIsoString(data.verifiedAt) : undefined,
        };
      });

      list.sort((a, b) => {
        const rankDiff =
          rankStatus(a.paymentStatus) - rankStatus(b.paymentStatus);
        if (rankDiff !== 0) return rankDiff;
        return (b.createdAt || b.updatedAt || '').localeCompare(
          a.createdAt || a.updatedAt || ''
        );
      });

      onPayments(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function updatePaymentStatusByAdminInFirestore(
  paymentIdRaw: string,
  currentStatus: AdminPaymentStatus,
  nextStatus: 'verified' | 'pending'
): Promise<void> {
  if (!auth.currentUser) {
    throw new Error('ADMIN_AUTH_REQUIRED');
  }

  const paymentId = sanitizeId(paymentIdRaw);
  const path = `payments/${paymentId}`;

  if (currentStatus === nextStatus) return;

  try {
    await updateDoc(doc(db, 'payments', paymentId), {
      paymentStatus: nextStatus,
      verifiedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export function subscribeAllPaymentVerificationsForAdmin(
  onVerifications: (items: PaymentVerificationRecord[]) => void
): () => void {
  const path = 'paymentVerifications';
  return onSnapshot(
    collection(db, path),
    (snap) => {
      const rankStatus = (status: PaymentVerificationStatus): number => {
        if (status === 'pending') return 0;
        if (status === 'approved') return 1;
        if (status === 'verified') return 2;
        return 3;
      };

      const list: PaymentVerificationRecord[] = snap.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        const rawStatus = String(data.status || 'pending');
        const status: PaymentVerificationStatus =
          rawStatus === 'approved' ||
          rawStatus === 'verified' ||
          rawStatus === 'rejected'
            ? rawStatus
            : 'pending';

        return {
          id: String(data.id || d.id),
          uid: String(data.uid || ''),
          paymentMethod: String(data.paymentMethod || 'NO. DANA'),
          expectedAmount:
            typeof data.expectedAmount === 'number' &&
            Number.isFinite(data.expectedAmount)
              ? data.expectedAmount
              : 0,
          status,
          reason: String(data.reason || ''),
          proofHash: String(data.proofHash || ''),
          rejectionCode:
            typeof data.rejectionCode === 'string' && data.rejectionCode
              ? data.rejectionCode
              : undefined,
          receiptTimestampText:
            typeof data.receiptTimestampText === 'string' &&
            data.receiptTimestampText
              ? data.receiptTimestampText
              : undefined,
          bukti_pembayaran:
            typeof data.bukti_pembayaran === 'string' && data.bukti_pembayaran
              ? data.bukti_pembayaran
              : undefined,
          createdAt: data.createdAt ? toIsoString(data.createdAt) : undefined,
          updatedAt: data.updatedAt ? toIsoString(data.updatedAt) : undefined,
        };
      });

      list.sort((a, b) => {
        const rankDiff = rankStatus(a.status) - rankStatus(b.status);
        if (rankDiff !== 0) return rankDiff;
        return (b.createdAt || b.updatedAt || '').localeCompare(
          a.createdAt || a.updatedAt || ''
        );
      });

      onVerifications(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export function subscribeDriverPaymentVerifications(
  uidRaw: string,
  onVerifications: (items: PaymentVerificationRecord[]) => void
): () => void {
  const uid = sanitizeId(uidRaw);
  const path = 'paymentVerifications';
  const q = query(collection(db, path), where('uid', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const list: PaymentVerificationRecord[] = snap.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        const rawStatus = String(data.status || 'pending');
        const status: PaymentVerificationStatus =
          rawStatus === 'approved' ||
          rawStatus === 'verified' ||
          rawStatus === 'rejected'
            ? rawStatus
            : 'pending';

        return {
          id: String(data.id || d.id),
          uid: String(data.uid || uid),
          paymentMethod: String(data.paymentMethod || 'NO. DANA'),
          expectedAmount:
            typeof data.expectedAmount === 'number' &&
            Number.isFinite(data.expectedAmount)
              ? data.expectedAmount
              : 0,
          status,
          reason: String(data.reason || ''),
          proofHash: String(data.proofHash || ''),
          rejectionCode:
            typeof data.rejectionCode === 'string' && data.rejectionCode
              ? data.rejectionCode
              : undefined,
          receiptTimestampText:
            typeof data.receiptTimestampText === 'string' &&
            data.receiptTimestampText
              ? data.receiptTimestampText
              : undefined,
          bukti_pembayaran:
            typeof data.bukti_pembayaran === 'string' && data.bukti_pembayaran
              ? data.bukti_pembayaran
              : undefined,
          createdAt: data.createdAt ? toIsoString(data.createdAt) : undefined,
          updatedAt: data.updatedAt ? toIsoString(data.updatedAt) : undefined,
        };
      });

      list.sort((a, b) =>
        (b.updatedAt || b.createdAt || '').localeCompare(
          a.updatedAt || a.createdAt || ''
        )
      );
      onVerifications(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function reviewPaymentVerificationAsAdminInFirestore(
  verification: PaymentVerificationRecord,
  decision: 'approved' | 'rejected',
  fallbackDriverInfo?: { displayName?: string; phone?: string },
  availablePackages?: DriverMitraPackageDefinition[]
): Promise<void> {
  if (!auth.currentUser) {
    throw new Error('ADMIN_AUTH_REQUIRED');
  }

  const attemptId = sanitizeId(verification.id);
  const driverUid = sanitizeId(verification.uid);
  const verificationRef = doc(db, 'paymentVerifications', attemptId);
  const reasonText =
    decision === 'approved'
      ? 'Disetujui manual oleh Admin MUBA.JEK'
      : 'Ditolak oleh Admin MUBA.JEK';

  if (decision === 'rejected') {
    try {
      await updateDoc(verificationRef, {
        status: decision,
        reason: reasonText,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(
        error,
        OperationType.UPDATE,
        `paymentVerifications/${attemptId}`
      );
    }
    return;
  }

  const driverRef = doc(db, 'drivers', driverUid);
  const pkgPool =
    availablePackages && availablePackages.length > 0
      ? availablePackages
      : DRIVER_MITRA_PACKAGES;
  const expectedAmt = Math.round(Number(verification.expectedAmount) || 0);
  const matchedPkg =
    pkgPool.find((p) => p.price === expectedAmt) ||
    DRIVER_MITRA_PACKAGES.find((p) => p.price === expectedAmt) ||
    pkgPool[0] ||
    DRIVER_MITRA_PACKAGES[0];
  const nowMs = Date.now();
  const purchasedAt = new Date(nowMs).toISOString().slice(0, 40);
  const expiresAtMs = nowMs + matchedPkg.durationMs;
  const expiresAt = new Date(expiresAtMs).toISOString().slice(0, 40);

  let existingData: Record<string, unknown> = {};
  try {
    const driverSnap = await getDoc(driverRef);
    if (driverSnap.exists()) {
      existingData = driverSnap.data() as Record<string, unknown>;
    }
  } catch {
    existingData = {};
  }

  const safeName = clampStr(
    (typeof existingData.displayName === 'string' && existingData.displayName) ||
      fallbackDriverInfo?.displayName,
    100,
    'Driver MUBA.JEK'
  );
  const safePhone = clampStr(
    (typeof existingData.phone === 'string' && existingData.phone) ||
      fallbackDriverInfo?.phone,
    32,
    ''
  );
  const cleanBukti = clampStr(
    verification.bukti_pembayaran ||
      (typeof existingData.bukti_pembayaran === 'string'
        ? existingData.bukti_pembayaran
        : ''),
    1000
  );

  // Build a strictly schema-compliant drivers/{uid} document so merge never carries over invalid legacy fields
  const cleanDriverDoc: Record<string, unknown> = {
    uid: driverUid,
    displayName: safeName,
    phone: safePhone,
    isOnline: existingData.isOnline === true,
    accountStatus: 'active',
    isBlocked: false,
    systemButtonUnlocked: true,
    mitraPackageType: matchedPkg.id,
    mitraPackageStatus: 'active' as DriverMitraPackageStatus,
    mitraPackagePurchasedAt: purchasedAt,
    mitraPackageExpiresAt: expiresAt,
    mitraPackageExpiresAtMs: expiresAtMs,
    goOrderProofSig: '',
    mitraVerificationMessage: clampStr(
      'Disetujui Admin MUBA.JEK. Selamat.! ANDA sudah resmi sebagai MITRA MUBA.JEK.',
      200
    ),
    updatedAt: serverTimestamp(),
  };

  if (
    typeof existingData.driverLat === 'number' &&
    typeof existingData.driverLng === 'number' &&
    isWithinIndonesia(existingData.driverLat, existingData.driverLng)
  ) {
    cleanDriverDoc.driverLat = existingData.driverLat;
    cleanDriverDoc.driverLng = existingData.driverLng;
    if (existingData.gpsUpdatedAt instanceof Timestamp) {
      cleanDriverDoc.gpsUpdatedAt = existingData.gpsUpdatedAt;
    }
  }
  if (cleanBukti) {
    cleanDriverDoc.bukti_pembayaran = cleanBukti;
  }
  if (
    typeof existingData.selfiePhotoUrl === 'string' &&
    existingData.selfiePhotoUrl.trim()
  ) {
    cleanDriverDoc.selfiePhotoUrl = clampStr(existingData.selfiePhotoUrl, 1000);
  }
  if (
    typeof existingData.vehiclePhotoUrl === 'string' &&
    existingData.vehiclePhotoUrl.trim()
  ) {
    cleanDriverDoc.vehiclePhotoUrl = clampStr(
      existingData.vehiclePhotoUrl,
      1000
    );
  }
  if (
    typeof existingData.mitraPaymentId === 'string' &&
    /^[a-zA-Z0-9_-]{1,128}$/.test(existingData.mitraPaymentId)
  ) {
    cleanDriverDoc.mitraPaymentId = existingData.mitraPaymentId;
  }

  try {
    const batch = writeBatch(db);
    batch.update(verificationRef, {
      status: 'approved',
      reason: reasonText,
      updatedAt: serverTimestamp(),
    });
    batch.set(driverRef, cleanDriverDoc);
    await batch.commit();
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.WRITE,
      `paymentVerifications/${attemptId}+drivers/${driverUid}`
    );
  }
}

export async function syncApprovedVerificationForDriverInFirestore(
  user: User,
  verification: PaymentVerificationRecord,
  options: {
    matchedPkg: DriverMitraPackageDefinition;
    existingProfile?: DriverCloudProfile | null;
    displayName?: string;
    phone?: string;
  }
): Promise<void> {
  const uid = sanitizeId(user.uid);
  const paymentId = sanitizeId(`pay_adm_${verification.id}`);
  const packageOrderId = sanitizeId(`pkg_${paymentId}`);
  const paymentRef = doc(db, 'payments', paymentId);
  const driverRef = doc(db, 'drivers', uid);
  const pkgOrderRef = doc(db, 'driverPackageOrders', packageOrderId);

  const safeName = clampStr(
    options.existingProfile?.displayName ||
      options.displayName ||
      user.displayName ||
      user.email?.split('@')[0],
    100,
    'Driver MUBA.JEK'
  );
  const safePhone = clampStr(
    options.existingProfile?.phone || options.phone,
    32,
    ''
  );
  const cleanBukti = clampStr(
    verification.bukti_pembayaran ||
      options.existingProfile?.bukti_pembayaran ||
      '',
    1000
  );
  const paymentMethod: PaymentMethodChoice =
    verification.paymentMethod === 'REK. BRI'
      ? 'REK. BRI'
      : verification.paymentMethod === 'QRIS DANA'
        ? 'QRIS DANA'
        : 'NO. DANA';

  const nowMs = Date.now();
  const parsedApprovedMs = Date.parse(
    verification.updatedAt || verification.createdAt || ''
  );
  const approvedAtMs =
    Number.isFinite(parsedApprovedMs) && parsedApprovedMs <= nowMs
      ? parsedApprovedMs
      : nowMs;

  const existingExpMs =
    typeof options.existingProfile?.mitraPackageExpiresAtMs === 'number' &&
    options.existingProfile.mitraPackageExpiresAtMs > nowMs &&
    options.existingProfile.mitraPackageExpiresAtMs <=
      nowMs + options.matchedPkg.durationMs
      ? options.existingProfile.mitraPackageExpiresAtMs
      : null;

  const targetExpMs =
    existingExpMs ||
    Math.min(
      approvedAtMs + options.matchedPkg.durationMs,
      nowMs + options.matchedPkg.durationMs - 5000
    );
  if (targetExpMs <= nowMs) {
    return;
  }

  const purchasedAt = clampStr(
    options.existingProfile?.mitraPackagePurchasedAt ||
      new Date(approvedAtMs).toISOString(),
    40
  );
  const expiresAt = clampStr(new Date(targetExpMs).toISOString(), 40);

  // 1. Ensure verified payments/{paymentId} exists under this driver's UID (required by firestore.rules isDriverMitraPayloadValid)
  try {
    const paymentSnap = await getDoc(paymentRef);
    if (!paymentSnap.exists()) {
      const clampedAmount = Math.max(
        0,
        Math.round(
          Number(verification.expectedAmount) || options.matchedPkg.price || 0
        )
      );
      await setDoc(paymentRef, {
        id: paymentId,
        userId: uid,
        expectedAmount: clampedAmount,
        paymentStatus: 'verified',
        used: true,
        transactionId: clampStr(`ADMIN-${verification.id}`, 128),
        proofHash: clampStr(
          verification.proofHash || verification.id,
          128,
          'admin_approved'
        ),
        proofFileName: 'admin-approved-proof',
        paymentMethod,
        ...(cleanBukti ? { bukti_pembayaran: cleanBukti } : {}),
        ...(verification.receiptTimestampText
          ? {
              receiptTimestampText: clampStr(
                verification.receiptTimestampText,
                64
              ),
            }
          : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        verifiedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `payments/${paymentId}`);
  }

  // 2. Sync drivers/{uid} (strictly allowed owner keys) + driverPackageOrders/{packageOrderId}
  const [driverSnap, pkgOrderSnap] = await Promise.all([
    getDoc(driverRef).catch(() => null),
    getDoc(pkgOrderRef).catch(() => null),
  ]);

  const batch = writeBatch(db);
  const driverUpdatePayload: Record<string, unknown> = {
    uid,
    displayName: safeName,
    phone: safePhone,
    isOnline: options.existingProfile?.isOnline === true,
    systemButtonUnlocked: true,
    mitraPackageType: options.matchedPkg.id,
    mitraPackageStatus: 'active' as DriverMitraPackageStatus,
    mitraPackagePurchasedAt: purchasedAt,
    mitraPackageExpiresAt: expiresAt,
    mitraPackageExpiresAtMs: targetExpMs,
    mitraPaymentId: paymentId,
    ...(cleanBukti ? { bukti_pembayaran: cleanBukti } : {}),
    goOrderProofSig: '',
    mitraVerificationMessage: clampStr(
      'Disetujui Admin MUBA.JEK. Selamat.! ANDA sudah resmi sebagai MITRA MUBA.JEK.',
      200
    ),
    updatedAt: serverTimestamp(),
  };

  if (!driverSnap || !driverSnap.exists()) {
    batch.set(driverRef, {
      ...driverUpdatePayload,
      accountStatus: 'active',
      isBlocked: false,
    });
  } else {
    batch.set(driverRef, driverUpdatePayload, { merge: true });
  }

  if (!pkgOrderSnap || !pkgOrderSnap.exists()) {
    batch.set(pkgOrderRef, {
      id: packageOrderId,
      driverUid: uid,
      driverName: safeName,
      ...(safePhone ? { driverPhone: safePhone } : {}),
      packageId: options.matchedPkg.id,
      packageTitle: clampStr(options.matchedPkg.title, 100),
      price: Math.max(0, Math.round(Number(options.matchedPkg.price) || 0)),
      durationLabel: clampStr(options.matchedPkg.durationLabel, 80),
      paymentMethod,
      paymentId,
      ...(cleanBukti ? { bukti_pembayaran: cleanBukti } : {}),
      status: 'active',
      purchasedAt,
      expiresAt,
      expiresAtMs: targetExpMs,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `drivers/${uid}`);
  }
}



