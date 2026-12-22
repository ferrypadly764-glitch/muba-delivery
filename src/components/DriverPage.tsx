import { ChangeEvent, FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import type { User as FirebaseAuthUser } from 'firebase/auth';
import {
  AlertCircle,
  BellRing,
  Bike,
  Camera,
  CheckCircle2,
  Clock,
  Compass,
  ExternalLink,
  History,
  Inbox,
  KeyRound,
  Loader2,
  Lock,
  Map as MapIcon,
  MapPin,
  Navigation,
  Package,
  Phone,
  PhoneCall,
  Power,
  Radar,
  Route,
  Save,
  User,
  Volume2,
  VolumeX,
  X,
  XCircle,
} from 'lucide-react';
import {
  DriverCloudProfile,
  saveDriverPhotosInFirestore,
} from '../services/firestoreSync';
import { uploadToCloudinary } from '../utils/cloudinary';
import {
  AppConfig,
  buildDriverNavigateToPickupUrl,
  buildDriverRouteToPickupAndDestUrl,
  buildGoogleMapsSearchUrl,
  calculateHaversineDistanceMeters,
  DRIVER_TURN_TIMEOUT_MS,
  DriverMitraPackageDefinition,
  formatLiveOrderDistance,
  formatRupiah,
  formatTimeWib,
  getOrderAnchorCoords,
  isActiveOrderStatus,
  isDriverMitraAccessActive,
  isFareWithinAutomaticCap,
  isHistoryOrderStatus,
  isOrderActiveExpired,
  isOrderWaitingExpired,
  isWaitingOrderStatus,
  isWithinIndonesia,
  LatLngPoint,
  MAX_DRIVER_DISPATCH_RADIUS_METERS,
  MAX_ROUTE_DISTANCE_KM,
  NEAR_ORDER_ALERT_METERS,
  OnlineDriverPresence,
  Order,
  PaidDriverMitraPackageId,
  PaymentMethodChoice,
  RegisteredUserRecord,
} from '../types/order';
import { calculateFare } from '../utils/fare';
import {
  playDriverActionSound,
  playDriverIncomingSound,
} from '../utils/sound';
import { DriverMitraPackagesCard } from './DriverMitraPackagesCard';
import { DriverRouteMapModal } from './DriverRouteMapModal';
import { DriverSafetyBook } from './DriverSafetyBook';
import { isSafeImageSrc, MubaJekLogo } from './MubaJekLogo';
import { PWAInstallButton } from './PWAInstallButton';
import {
  FIRESTORE_SAVE_TIMEOUT_MS,
  formatFirestoreSaveError,
  withFirestoreTimeout,
} from '../utils/firestoreWriteGuard';

interface DriverPageProps {
  config: AppConfig;
  firebaseUser: FirebaseAuthUser | null;
  userProfile?: RegisteredUserRecord | null;
  driverProfile: DriverCloudProfile | null;
  driverPackages?: DriverMitraPackageDefinition[];
  orders: Order[];
  takenByOtherOrders: Order[];
  driverCoords: LatLngPoint | null;
  gpsError: string;
  driverGpsLastSyncedAt: string | null;
  currentDriverUid: string;
  onlineDrivers: OnlineDriverPresence[];
  mapsApiKey?: string;
  isDriverOnline: boolean;
  driverOnlineLoaded: boolean;
  driverOnlineBusy: boolean;
  isDriverBlocked?: boolean;
  isDriverSignedIn: boolean;
  driverName: string;
  driverPhone: string;
  onSignInGoogle: () => Promise<FirebaseAuthUser | null>;
  onRequestGps: () => void;
  onSaveDriverProfile: (
    name: string,
    phone: string
  ) => Promise<{ displayName: string; phone: string } | void>;
  onToggleDriverOnline: () => void;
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
  onDeactivateGoOrderAdmin?: () => Promise<void>;
  onAcceptOrder: (
    orderId: string,
    driverName: string,
    driverPhone: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onDeclineOrder: (orderId: string) => Promise<void>;
  onCompleteOrder: (orderId: string) => Promise<void>;
  onGoToCustomer: () => void;
  isDedicatedDriverMode?: boolean;
}

type DriverFilter = 'all' | 'masuk' | 'diproses' | 'riwayat';

interface EnrichedOrder {
  order: Order;
  distanceMeters: number | null;
}

export function DriverPage({
  config,
  firebaseUser,
  userProfile,
  driverProfile,
  driverPackages,
  orders,
  takenByOtherOrders,
  driverCoords,
  gpsError,
  driverGpsLastSyncedAt,
  currentDriverUid,
  onlineDrivers,
  isDriverOnline,
  driverOnlineLoaded,
  driverOnlineBusy,
  isDriverBlocked = false,
  isDriverSignedIn,
  driverName,
  driverPhone,
  onSignInGoogle,
  onRequestGps,
  onSaveDriverProfile,
  onToggleDriverOnline,
  onActivateDriverPackage,
  onActivateGoOrderAdmin,
  onDeactivateGoOrderAdmin,
  onAcceptOrder,
  onDeclineOrder,
  onCompleteOrder,
  onGoToCustomer,
  isDedicatedDriverMode = false,
}: DriverPageProps) {
  const [filter, setFilter] = useState<DriverFilter>('all');
  const [routeModalOrder, setRouteModalOrder] = useState<Order | null>(null);
  const [goOrderModalOpen, setGoOrderModalOpen] = useState<boolean>(false);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const [profileNameInput, setProfileNameInput] = useState(driverName);
  const [profilePhoneInput, setProfilePhoneInput] = useState(driverPhone);
  const [isSaving, setIsSaving] = useState(false);
  const [profileFeedback, setProfileFeedback] = useState('');
  const [profileIsError, setProfileIsError] = useState(false);
  const [toast, setToast] = useState<{
    type: 'success' | 'error' | 'info';
    message: string;
  } | null>(null);
  const [patokanAlert, setPatokanAlert] = useState<{
    id: string;
    order: Order;
    headline: string;
    detail: string;
    mapTargetAddress: string;
    mapTargetCoords?: LatLngPoint;
    createdAtMs: number;
  } | null>(null);
  const [selfieUploading, setSelfieUploading] = useState(false);
  const [vehicleUploading, setVehicleUploading] = useState(false);

  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<string>('');
  const [actionFeedbackOrderId, setActionFeedbackOrderId] = useState<
    string | null
  >(null);
  const [actionFeedbackIsError, setActionFeedbackIsError] =
    useState<boolean>(false);
  const [pendingAcceptOrderId, setPendingAcceptOrderId] = useState<
    string | null
  >(null);
  const [modalPhoneInput, setModalPhoneInput] = useState('');
  const [modalNameInput, setModalNameInput] = useState('');
  const [modalError, setModalError] = useState('');

  const isMitraUnlocked = useMemo(
    () => isDriverMitraAccessActive(driverProfile, nowMs),
    [driverProfile, nowMs]
  );
  const isGoOrderAdmin =
    isMitraUnlocked &&
    isDriverOnline &&
    driverProfile?.mitraPackageType === 'go_order_admin';

  useEffect(() => {
    setProfileNameInput(driverName);
  }, [driverName]);

  useEffect(() => {
    setProfilePhoneInput(driverPhone);
  }, [driverPhone]);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(id);
  }, [toast]);

  useEffect(() => {
    if (!patokanAlert) return;
    const id = window.setTimeout(() => setPatokanAlert(null), 15000);
    return () => window.clearTimeout(id);
  }, [patokanAlert]);

  const showToast = (
    type: 'success' | 'error' | 'info',
    message: string
  ) => {
    setToast({ type, message });
  };

  // 1-second live tick for 3-minute countdown timers
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Enrich waiting orders with exact Haversine distance, enforce Indonesia bounds + <=100KM + fare cap, and sort closest -> farthest
  const { incomingWithDistance, outOfRangeCount } = useMemo(() => {
    const rawWaiting = isDriverOnline
      ? orders.filter(
          (o) =>
            isWaitingOrderStatus(o.status) && !isOrderWaitingExpired(o, nowMs)
        )
      : [];

    if (!driverCoords || !isWithinIndonesia(driverCoords.lat, driverCoords.lng)) {
      return {
        incomingWithDistance: [] as EnrichedOrder[],
        outOfRangeCount: 0,
      };
    }

    let beyond80Km = 0;
    const withinRange: EnrichedOrder[] = [];

    rawWaiting.forEach((order) => {
      if (
        (order.pickupCoords &&
          !isWithinIndonesia(order.pickupCoords.lat, order.pickupCoords.lng)) ||
        (order.destinationCoords &&
          !isWithinIndonesia(
            order.destinationCoords.lat,
            order.destinationCoords.lng
          ))
      ) {
        beyond80Km += 1;
        return;
      }
      if (
        order.distanceKm > MAX_ROUTE_DISTANCE_KM ||
        !isFareWithinAutomaticCap(order.distanceKm, order.fareAmount)
      ) {
        beyond80Km += 1;
        return;
      }

      const anchor = getOrderAnchorCoords(order);
      if (!anchor) {
        withinRange.push({ order, distanceMeters: null });
        return;
      }
      if (!isWithinIndonesia(anchor.lat, anchor.lng)) {
        beyond80Km += 1;
        return;
      }
      const distMeters = calculateHaversineDistanceMeters(driverCoords, anchor);
      if (distMeters > MAX_DRIVER_DISPATCH_RADIUS_METERS) {
        beyond80Km += 1;
        return;
      }
      withinRange.push({ order, distanceMeters: distMeters });
    });

    withinRange.sort((a, b) => {
      if (a.distanceMeters === null && b.distanceMeters === null) {
        return b.order.createdAt.localeCompare(a.order.createdAt);
      }
      if (a.distanceMeters === null) return 1;
      if (b.distanceMeters === null) return -1;
      return a.distanceMeters - b.distanceMeters;
    });

    return {
      incomingWithDistance: withinRange,
      outOfRangeCount: beyond80Km,
    };
  }, [orders, isDriverOnline, driverCoords, nowMs]);

  const incomingOrders = incomingWithDistance.map((i) => i.order);
  const incomingCount = incomingOrders.length;
  const activeOrders = orders.filter(
    (o) => isActiveOrderStatus(o.status) && !isOrderActiveExpired(o, nowMs)
  );
  const activeCount = activeOrders.length;
  const historyOrders = useMemo(() => {
    return orders
      .filter(
        (o) =>
          isHistoryOrderStatus(o.status) || isOrderActiveExpired(o, nowMs)
      )
      .sort((a, b) => {
        const aTime =
          a.completedAt || a.cancelledAt || a.updatedAt || a.createdAt || '';
        const bTime =
          b.completedAt || b.cancelledAt || b.updatedAt || b.createdAt || '';
        return bTime.localeCompare(aTime);
      });
  }, [orders, nowMs]);
  const completedOrders = historyOrders.filter(
    (o) => o.status === 'selesai' || isOrderActiveExpired(o, nowMs)
  );
  const totalRevenue = completedOrders.reduce(
    (acc, o) =>
      acc +
      (typeof o.price === 'number' && o.price >= 5000
        ? o.price
        : o.fareAmount >= 5000
          ? o.fareAmount
          : calculateFare(o.distanceKm)),
    0
  );

  const prevIncomingRef = useRef<number>(incomingCount);

  useEffect(() => {
    if (!soundEnabled || !isDriverOnline) {
      prevIncomingRef.current = incomingCount;
      return;
    }
    if (incomingCount > prevIncomingRef.current) {
      playDriverIncomingSound(incomingOrders[0]?.serviceType);
    }
    prevIncomingRef.current = incomingCount;
  }, [incomingCount, incomingOrders, soundEnabled, isDriverOnline]);

  useEffect(() => {
    if (soundEnabled && isDriverOnline && incomingCount > 0) {
      playDriverIncomingSound(incomingOrders[0]?.serviceType);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Real-time Patokan Change Listener (murni via onSnapshot orders — tanpa polling/setInterval)
  const mountedAtRef = useRef<number>(Date.now());
  const hasSeededPatokanRef = useRef<boolean>(false);
  const prevPatokanByOrderRef = useRef<
    Record<
      string,
      {
        jemputBike: string;
        tujuanBike: string;
        restoGoFood: string;
        tujuanGoFood: string;
        jemputTs?: string;
        tujuanBikeTs?: string;
        restoTs?: string;
        tujuanGoFoodTs?: string;
      }
    >
  >({});

  useEffect(() => {
    const nextSnapshot: typeof prevPatokanByOrderRef.current = {};
    const liveOrders = orders.filter(
      (o) => isWaitingOrderStatus(o.status) || isActiveOrderStatus(o.status)
    );

    let latestTrigger: {
      id: string;
      order: Order;
      headline: string;
      detail: string;
      mapTargetAddress: string;
      mapTargetCoords?: LatLngPoint;
      createdAtMs: number;
    } | null = null;

    const isInitialWindow =
      !hasSeededPatokanRef.current && Date.now() - mountedAtRef.current < 2500;

    for (const order of liveOrders) {
      const current = {
        jemputBike: order.patokanJemputBike || '',
        tujuanBike: order.patokanTujuanBike || '',
        restoGoFood: order.patokanRestoGoFood || '',
        tujuanGoFood: order.patokanTujuanGoFood || '',
        jemputTs: order.patokanJemputBikeUpdatedAt,
        tujuanBikeTs: order.patokanTujuanBikeUpdatedAt,
        restoTs: order.patokanRestoGoFoodUpdatedAt,
        tujuanGoFoodTs: order.patokanTujuanGoFoodUpdatedAt,
      };
      nextSnapshot[order.id] = current;

      if (isInitialWindow) continue;

      const canNotify = isDriverOnline || isActiveOrderStatus(order.status);
      if (!canNotify) continue;

      const prev = prevPatokanByOrderRef.current[order.id];
      const jemputChanged =
        Boolean(current.jemputBike) &&
        (!prev ||
          prev.jemputBike !== current.jemputBike ||
          (current.jemputTs && prev.jemputTs !== current.jemputTs));
      const tujuanBikeChanged =
        Boolean(current.tujuanBike) &&
        (!prev ||
          prev.tujuanBike !== current.tujuanBike ||
          (current.tujuanBikeTs && prev.tujuanBikeTs !== current.tujuanBikeTs));
      const restoChanged =
        Boolean(current.restoGoFood) &&
        (!prev ||
          prev.restoGoFood !== current.restoGoFood ||
          (current.restoTs && prev.restoTs !== current.restoTs));
      const tujuanGoFoodChanged =
        Boolean(current.tujuanGoFood) &&
        (!prev ||
          prev.tujuanGoFood !== current.tujuanGoFood ||
          (current.tujuanGoFoodTs && prev.tujuanGoFoodTs !== current.tujuanGoFoodTs));

      if (tujuanGoFoodChanged) {
        const prefix = prev?.tujuanGoFood
          ? 'PATOKAN PENGANTARAN DIPERBARUI'
          : 'PATOKAN PENGANTARAN BARU';
        latestTrigger = {
          id: `${order.id}-tujuan-gofood-${Date.now()}`,
          order,
          headline: `${prefix}: ${current.tujuanGoFood}`,
          detail: `Order ${order.orderCode} (${order.serviceType})`,
          mapTargetAddress: order.destinationAddress,
          mapTargetCoords: order.destinationCoords,
          createdAtMs: Date.now(),
        };
      } else if (restoChanged) {
        const prefix = prev?.restoGoFood
          ? 'PATOKAN RESTO DIPERBARUI'
          : 'PATOKAN RESTO';
        latestTrigger = {
          id: `${order.id}-resto-${Date.now()}`,
          order,
          headline: `${prefix}: ${current.restoGoFood}`,
          detail: `Order ${order.orderCode} (${order.serviceType})`,
          mapTargetAddress: order.pickupAddress,
          mapTargetCoords: order.pickupCoords,
          createdAtMs: Date.now(),
        };
      } else if (tujuanBikeChanged) {
        const prefix = prev?.tujuanBike
          ? 'PATOKAN TUJUAN DIPERBARUI'
          : 'PATOKAN TUJUAN BARU';
        latestTrigger = {
          id: `${order.id}-tujuan-bike-${Date.now()}`,
          order,
          headline: `${prefix}: ${current.tujuanBike}`,
          detail: `Order ${order.orderCode} (${order.serviceType})`,
          mapTargetAddress: order.destinationAddress,
          mapTargetCoords: order.destinationCoords,
          createdAtMs: Date.now(),
        };
      } else if (jemputChanged) {
        const prefix = prev?.jemputBike
          ? 'PATOKAN JEMPUT DIPERBARUI'
          : 'PATOKAN JEMPUT BARU';
        latestTrigger = {
          id: `${order.id}-jemput-bike-${Date.now()}`,
          order,
          headline: `${prefix}: ${current.jemputBike}`,
          detail: `Order ${order.orderCode} (${order.serviceType})`,
          mapTargetAddress: order.pickupAddress,
          mapTargetCoords: order.pickupCoords,
          createdAtMs: Date.now(),
        };
      }
    }

    prevPatokanByOrderRef.current = nextSnapshot;
    if (liveOrders.length > 0 || !isInitialWindow) {
      hasSeededPatokanRef.current = true;
    }

    if (latestTrigger) {
      setPatokanAlert(latestTrigger);
      if (soundEnabled) {
        playDriverIncomingSound(latestTrigger.order.serviceType);
      }
      if (
        typeof navigator !== 'undefined' &&
        typeof navigator.vibrate === 'function'
      ) {
        try {
          navigator.vibrate([200, 100, 200]);
        } catch {
          // Ignore vibration permission restriction
        }
      }
    }
  }, [orders, isDriverOnline, soundEnabled]);

  // Build sorted visible list: active/waiting kept cleanly separate from Riwayat (selesai & dibatalkan)
  const visibleEntries: EnrichedOrder[] = useMemo(() => {
    const mapDist = (order: Order): number | null => {
      if (!driverCoords) return order.driverDistanceMeters ?? null;
      const anchor = getOrderAnchorCoords(order);
      if (!anchor) return order.driverDistanceMeters ?? null;
      return calculateHaversineDistanceMeters(driverCoords, anchor);
    };

    const activeEntries: EnrichedOrder[] = activeOrders.map((order) => ({
      order,
      distanceMeters: mapDist(order),
    }));
    const historyEntries: EnrichedOrder[] = historyOrders.map((order) => ({
      order,
      distanceMeters: mapDist(order),
    }));

    if (filter === 'masuk') {
      return incomingWithDistance;
    }
    if (filter === 'diproses') {
      return activeEntries;
    }
    if (filter === 'riwayat') {
      return historyEntries;
    }
    return [...incomingWithDistance, ...activeEntries];
  }, [filter, incomingWithDistance, activeOrders, historyOrders, driverCoords]);

  // Recent orders taken by OTHER drivers (to alert Drivers B, C, D to wait patiently)
  const recentTakenNotices = useMemo(() => {
    if (!isDriverOnline) return [];
    const tenMinsAgo = nowMs - 10 * 60 * 1000;
    return takenByOtherOrders
      .filter((o) => {
        const ts = Date.parse(o.updatedAt || o.createdAt);
        return !Number.isFinite(ts) || ts >= tenMinsAgo;
      })
      .slice(0, 3);
  }, [takenByOtherOrders, isDriverOnline, nowMs]);

  const handleSaveProfileForm = async (e: FormEvent) => {
    e.preventDefault();
    if (isSaving) return;

    setProfileFeedback('');
    setProfileIsError(false);
    const cleanName = profileNameInput.trim();
    const normalizePhoneNumber = (raw: string): string => {
      let cleaned = raw.trim().replace(/[\s\-()]/g, '');
      if (cleaned.startsWith('+62')) {
        cleaned = '0' + cleaned.slice(3);
      } else if (cleaned.startsWith('62') && cleaned.length > 9) {
        cleaned = '0' + cleaned.slice(2);
      }
      return cleaned;
    };
    const cleanPhone = normalizePhoneNumber(profilePhoneInput);

    if (!cleanName) {
      const msg = 'Masukkan Nama Driver terlebih dahulu.';
      setProfileIsError(true);
      setProfileFeedback(msg);
      showToast('error', msg);
      return;
    }
    if (!/^08\d{8,12}$/.test(cleanPhone)) {
      const msg =
        'Format No. HP / WhatsApp tidak valid. Gunakan awalan 08 (10–14 digit), contoh: 081234567890.';
      setProfileIsError(true);
      setProfileFeedback(msg);
      showToast('error', msg);
      return;
    }

    setIsSaving(true);
    setProfileIsError(false);
    setProfileFeedback('Menyimpan ke Firestore...');
    try {
      const saved = await withFirestoreTimeout(
        onSaveDriverProfile(cleanName, cleanPhone),
        FIRESTORE_SAVE_TIMEOUT_MS
      );
      if (saved && typeof saved === 'object') {
        setProfileNameInput(saved.displayName);
        setProfilePhoneInput(saved.phone);
      } else {
        setProfileNameInput(cleanName);
        setProfilePhoneInput(cleanPhone);
      }
      setProfileIsError(false);
      setProfileFeedback('Identitas Driver Berhasil Disimpan ke Firestore');
      showToast('success', 'Identitas Driver Berhasil Disimpan ke Firestore');
    } catch (err) {
      const parsed = formatFirestoreSaveError(err);
      setProfileIsError(true);
      const errMsg = `Gagal Simpan ke Firestore: ${parsed.errorCode} - ${parsed.rawMessage || parsed.userMessage}`;
      setProfileFeedback(errMsg);
      showToast('error', errMsg);
    } finally {
      setIsSaving(false);
    }
  };

  const handleDriverPhotoUpload = async (
    e: ChangeEvent<HTMLInputElement>,
    kind: 'selfie' | 'vehicle'
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setProfileIsError(true);
      setProfileFeedback('Pilih file gambar (JPG, PNG, atau WebP).');
      return;
    }

    setProfileFeedback('');
    setProfileIsError(false);
    if (kind === 'selfie') {
      setSelfieUploading(true);
    } else {
      setVehicleUploading(true);
    }

    try {
      let activeUser = firebaseUser;
      if (!activeUser) {
        activeUser = await onSignInGoogle();
      }
      if (!activeUser) {
        setProfileIsError(true);
        setProfileFeedback('Silakan login terlebih dahulu sebelum upload foto.');
        return;
      }

      const secureUrl = await uploadToCloudinary(file);
      await saveDriverPhotosInFirestore(activeUser, {
        ...(kind === 'selfie'
          ? { selfiePhotoUrl: secureUrl }
          : { vehiclePhotoUrl: secureUrl }),
        displayName:
          profileNameInput.trim() ||
          driverName.trim() ||
          driverProfile?.displayName,
        phone:
          profilePhoneInput.trim() ||
          driverPhone.trim() ||
          driverProfile?.phone,
      });

      setProfileIsError(false);
      setProfileFeedback(
        kind === 'selfie'
          ? 'Foto selfie driver berhasil diupload dan tersimpan di Firestore.'
          : 'Foto kendaraan driver berhasil diupload dan tersimpan di Firestore.'
      );
    } catch (err) {
      setProfileIsError(true);
      setProfileFeedback(
        err instanceof Error
          ? err.message
          : 'Gagal mengupload foto ke Cloudinary. Data tidak disimpan.'
      );
    } finally {
      if (kind === 'selfie') {
        setSelfieUploading(false);
      } else {
        setVehicleUploading(false);
      }
    }
  };

  const executeAccept = async (
    orderId: string,
    nameToUse: string,
    phoneToUse: string
  ) => {
    setActionFeedback('');
    setActionFeedbackOrderId(orderId);
    setActionFeedbackIsError(false);
    setActionBusyId(orderId);
    try {
      const result = await onAcceptOrder(orderId, nameToUse, phoneToUse);
      if (!result.ok) {
        setActionFeedbackIsError(true);
        setActionFeedback(
          result.error || 'Order ini sudah diterima oleh driver lain.'
        );
        return false;
      }
      if (soundEnabled) {
        const target = orders.find((o) => o.id === orderId);
        playDriverActionSound(target?.serviceType);
      }
      setActionFeedbackIsError(false);
      setActionFeedback(
        'Order berhasil Anda terima dan dikunci! Data nama & no. HP Anda sudah terkirim ke customer.'
      );
      return true;
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : '';
      setActionFeedbackIsError(true);
      setActionFeedback(
        rawMsg || 'Gagal menerima order. Periksa koneksi internet dan status GO ONLINE Anda.'
      );
      return false;
    } finally {
      setActionBusyId(null);
    }
  };

  const handleAcceptClick = async (order: Order) => {
    if (!isDriverOnline || !isMitraUnlocked) {
      setActionFeedbackOrderId(order.id);
      setActionFeedbackIsError(true);
      setActionFeedback(
        'Tombol GO ONLINE masih terkunci! Silakan beli Paket Hemat Mitra MUBA.JEK dan unggah bukti bayar sah terlebih dahulu.'
      );
      return;
    }
    setActionFeedback('');
    setActionFeedbackOrderId(null);
    setActionFeedbackIsError(false);
    const cleanPhone =
      profilePhoneInput.trim() ||
      driverPhone.trim() ||
      driverProfile?.phone?.trim() ||
      firebaseUser?.phoneNumber?.trim() ||
      '';
    const cleanName =
      profileNameInput.trim() ||
      driverName.trim() ||
      driverProfile?.displayName?.trim() ||
      'Driver MUBA.JEK';

    if (cleanPhone.replace(/\D/g, '').length < 8) {
      setModalNameInput(cleanName);
      setModalPhoneInput(cleanPhone);
      setModalError('');
      setPendingAcceptOrderId(order.id);
      return;
    }

    await executeAccept(order.id, cleanName, cleanPhone);
  };

  const handleConfirmPhoneModalAccept = async (e: FormEvent) => {
    e.preventDefault();
    if (!pendingAcceptOrderId || isSaving) return;
    const cleanPhone = modalPhoneInput.trim();
    const cleanName = modalNameInput.trim() || 'Driver MUBA.JEK';
    if (cleanPhone.replace(/\D/g, '').length < 8) {
      setModalError('No. HP / WhatsApp Driver wajib diisi (minimal 8 digit).');
      return;
    }

    setModalError('');
    setIsSaving(true);
    try {
      await withFirestoreTimeout(
        onSaveDriverProfile(cleanName, cleanPhone),
        FIRESTORE_SAVE_TIMEOUT_MS
      );
      setProfileNameInput(cleanName);
      setProfilePhoneInput(cleanPhone);
      showToast('success', 'Berhasil disimpan');
      await executeAccept(pendingAcceptOrderId, cleanName, cleanPhone);
      setPendingAcceptOrderId(null);
    } catch (err) {
      const parsed = formatFirestoreSaveError(err);
      setModalError(parsed.userMessage);
      showToast('error', parsed.userMessage);
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeclineClick = async (orderId: string) => {
    setActionFeedback('');
    setActionFeedbackOrderId(orderId);
    setActionFeedbackIsError(false);
    setActionBusyId(orderId);
    try {
      await onDeclineOrder(orderId);
      setActionFeedbackIsError(false);
      setActionFeedback(
        'Order ditolak dari daftar Anda. Driver online lain masih dapat menerima order tersebut.'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      setActionFeedbackIsError(true);
      setActionFeedback(
        msg || 'Gagal menolak order. Periksa koneksi internet Anda lalu coba lagi.'
      );
    } finally {
      setActionBusyId(null);
    }
  };

  const handleCompleteClick = async (order: Order) => {
    setActionFeedback('');
    setActionFeedbackOrderId(order.id);
    setActionFeedbackIsError(false);
    setActionBusyId(order.id);
    try {
      await onCompleteOrder(order.id);
      if (soundEnabled) {
        playDriverActionSound(order.serviceType);
      }
      setActionFeedbackIsError(false);
      setActionFeedback('Order berhasil diselesaikan!');
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : '';
      let msg = rawMsg;
      if (rawMsg.startsWith('{')) {
        try {
          const parsed = JSON.parse(rawMsg) as { error?: string };
          msg = parsed.error || rawMsg;
        } catch {
          msg = rawMsg;
        }
      }
      setActionFeedbackIsError(true);
      setActionFeedback(
        msg || 'Gagal menyelesaikan order. Periksa koneksi internet Anda lalu coba lagi.'
      );
    } finally {
      setActionBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      {patokanAlert && (
        <div
          role="alert"
          aria-live="assertive"
          className="fixed top-4 right-4 left-4 sm:left-auto sm:max-w-lg z-[125] rounded-2xl p-4 shadow-2xl border-2 border-amber-500 bg-amber-100 text-amber-950 flex items-start gap-3"
        >
          <div className="w-9 h-9 rounded-xl bg-amber-400 text-amber-950 flex items-center justify-center shrink-0 font-bold text-base">
            📍
          </div>
          <div className="flex-1 min-w-0 space-y-1.5">
            <p className="text-[11px] font-extrabold uppercase tracking-wide text-amber-800">
              UPDATE PATOKAN REAL-TIME · {patokanAlert.detail}
            </p>
            <p className="text-xs sm:text-sm font-extrabold text-slate-950 break-words leading-snug">
              {patokanAlert.headline}
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <a
                href={buildGoogleMapsSearchUrl(
                  patokanAlert.mapTargetAddress,
                  patokanAlert.mapTargetCoords
                )}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-extrabold inline-flex items-center gap-1 shadow-xs"
              >
                <MapPin className="w-3 h-3" />
                <span>LIHAT DI PETA</span>
                <ExternalLink className="w-3 h-3" />
              </a>
              {(patokanAlert.order.pickupCoords ||
                patokanAlert.order.destinationCoords) && (
                <button
                  type="button"
                  onClick={() => {
                    setRouteModalOrder(patokanAlert.order);
                    setPatokanAlert(null);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-white hover:bg-amber-50 border border-amber-400 text-amber-950 text-[11px] font-extrabold"
                >
                  Buka Peta Rute
                </button>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setPatokanAlert(null)}
            aria-label="Tutup peringatan patokan"
            className="p-1 rounded-lg hover:bg-amber-200/70 text-amber-900 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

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

      {isDriverBlocked && (
        <section
          role="alert"
          className="bg-rose-50 border-2 border-rose-500 rounded-2xl p-5 text-rose-950 shadow-sm flex items-start gap-3"
        >
          <XCircle className="w-6 h-6 text-rose-700 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <h2 className="text-sm sm:text-base font-extrabold text-rose-900">
              Akun Driver DIBLOKIR PERMANEN oleh Admin
            </h2>
            <p className="text-xs text-rose-800 leading-relaxed">
              Anda tidak dapat login dan tidak dapat menerima orderan lagi selamanya.
            </p>
          </div>
        </section>
      )}

      {/* TOP-MOST PROMINENT GO ONLINE / GO OFFLINE CONTROL (Locked until Paket Hemat or Admin GO ORDER) */}
      <section
        aria-label="Status Ketersediaan Driver Firestore"
        className={`rounded-2xl p-4 sm:p-5 border-2 transition-all ${
          isDriverOnline && isMitraUnlocked
            ? 'bg-emerald-50/90 border-emerald-400 shadow-md shadow-emerald-500/15'
            : !isMitraUnlocked
              ? 'bg-amber-50/60 border-amber-300 shadow-xs'
              : 'bg-slate-100 border-slate-300 shadow-xs'
        }`}
      >
        <div className="flex flex-col gap-3">
          <div className="flex flex-col sm:flex-row gap-2.5">
            <button
              type="button"
              disabled={driverOnlineBusy || isDriverBlocked}
              aria-disabled={!isMitraUnlocked || driverOnlineBusy || isDriverBlocked}
              onClick={() => {
                if (!isMitraUnlocked) {
                  setActionFeedback(
                    'Tombol GO OFFLINE / GO ONLINE terkunci otomatis! Beli Paket Hemat (MINI / HEMAT / JUARA) dan unggah bukti pembayaran sah untuk membuka "Tombol Terkunci Sistem", atau aktifkan GO ORDER khusus Admin.'
                  );
                  document
                    .getElementById('driver-mitra-packages-section')
                    ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  return;
                }
                onToggleDriverOnline();
              }}
              className={`flex-1 min-h-[64px] px-5 py-4 rounded-2xl font-extrabold text-sm sm:text-xl tracking-wide flex items-center justify-center gap-3 transition-all active:scale-[0.99] ${
                isDriverBlocked
                  ? 'bg-rose-600 text-white border-2 border-rose-700 opacity-70 cursor-not-allowed'
                  : !isMitraUnlocked
                    ? 'bg-slate-300 hover:bg-slate-300/90 text-slate-700 border-2 border-slate-400 cursor-not-allowed'
                    : isDriverOnline
                      ? 'bg-emerald-500 hover:bg-emerald-600 text-white border-2 border-emerald-400 shadow-lg shadow-emerald-500/45 ring-4 ring-emerald-200 cursor-pointer'
                      : 'bg-slate-600 hover:bg-slate-700 text-white border-2 border-slate-700 shadow-sm cursor-pointer'
              } ${driverOnlineBusy ? 'opacity-70 cursor-wait' : ''}`}
            >
              {!isMitraUnlocked || isDriverBlocked ? (
                <Lock className="w-6 h-6 shrink-0" />
              ) : (
                <Power className="w-6 h-6 shrink-0" />
              )}
              <span>
                {isDriverBlocked
                  ? 'AKUN DRIVER DIBLOKIR PERMANEN'
                  : !isMitraUnlocked
                    ? 'GO OFFLINE / GO ONLINE TERKUNCI'
                    : driverOnlineBusy
                      ? 'MENYIMPAN STATUS KE FIRESTORE...'
                      : isDriverOnline
                        ? 'GO OFFLINE / SEDANG ONLINE'
                        : 'GO ONLINE'}
              </span>
            </button>

            <button
              type="button"
              disabled={driverOnlineBusy || isDriverBlocked}
              onClick={() => setGoOrderModalOpen(true)}
              className={`sm:w-auto min-h-[64px] px-5 py-3 rounded-2xl font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 transition-all border-2 shrink-0 ${
                isGoOrderAdmin
                  ? 'bg-emerald-700 hover:bg-emerald-800 text-white border-emerald-600 shadow-md ring-2 ring-emerald-300/40 cursor-pointer'
                  : 'bg-slate-200 hover:bg-slate-300 text-slate-700 border-slate-300 shadow-xs cursor-pointer'
              } ${driverOnlineBusy ? 'opacity-70 cursor-wait' : ''}`}
            >
              <KeyRound
                className={`w-5 h-5 shrink-0 ${
                  isGoOrderAdmin ? 'text-white' : 'text-slate-500'
                }`}
              />
              <div className="text-left">
                <p className="leading-none font-extrabold">GO ORDER</p>
                <p
                  className={`text-[10px] font-bold mt-1 leading-none ${
                    isGoOrderAdmin ? 'text-emerald-100' : 'text-slate-500'
                  }`}
                >
                  {isGoOrderAdmin ? 'Admin Aktif' : 'admin nonaktif'}
                </p>
              </div>
            </button>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs px-1">
            <p
              className={`font-bold ${
                !isMitraUnlocked
                  ? 'text-amber-950'
                  : isDriverOnline
                    ? 'text-emerald-900'
                    : 'text-slate-700'
              }`}
            >
              {!isMitraUnlocked
                ? 'Status Driver: TERKUNCI OTOMATIS · Beli Paket Hemat & penuhi syarat pembayaran untuk membuka "Tombol Terkunci Sistem" + GO ONLINE.'
                : isDriverOnline
                  ? 'Status Driver: ONLINE (isOnline = true di Firestore) · Menerima ORDER BARU MASUK realtime'
                  : 'Status Driver: OFFLINE (isOnline = false) · Paket Mitra aktif, klik GO ONLINE untuk menerima orderan'}
            </p>
            <p className="text-[11px] font-medium text-slate-600">
              {!isDriverSignedIn
                ? 'Login Google terlebih dahulu untuk menyambungkan status ke Firebase'
                : driverOnlineLoaded
                  ? 'Tersinkronisasi langsung dengan Cloud Firestore'
                  : 'Memuat status terakhir dari Firestore...'}
            </p>
          </div>

          {/* Mandatory Driver GPS + 10-Second Live Sync Card */}
          <div
            className={`rounded-xl px-3.5 py-3 border flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs ${
              driverCoords && !gpsError
                ? 'bg-white border-emerald-300 text-emerald-950'
                : 'bg-rose-50 border-rose-300 text-rose-950'
            }`}
          >
            <div className="flex items-start gap-2.5">
              <Radar
                className={`w-4 h-4 shrink-0 mt-0.5 ${
                  driverCoords && !gpsError
                    ? 'text-emerald-600 animate-pulse'
                    : 'text-rose-600'
                }`}
              />
              <div className="space-y-0.5">
                <p className="font-extrabold">
                  {driverCoords
                    ? 'GPS Driver Aktif (Rumus Haversine · Radius Maks 80 KM)'
                    : 'GPS Driver Wajib Dinyalakan!'}
                </p>
                {gpsError ? (
                  <p className="text-rose-800 font-semibold">{gpsError}</p>
                ) : driverCoords ? (
                  <p className="text-[11px] text-slate-600 font-mono tabular-nums">
                    Koordinat Live: {driverCoords.lat.toFixed(5)},{' '}
                    {driverCoords.lng.toFixed(5)}
                    {isDriverOnline
                      ? ` · Update ke Firebase tiap 10 detik${
                          driverGpsLastSyncedAt
                            ? ` (Terakhir ${formatTimeWib(driverGpsLastSyncedAt)} WIB)`
                            : ''
                        }`
                      : ' · Siap GO ONLINE'}
                    {' · '}
                    {onlineDrivers.length} driver online terpantau
                  </p>
                ) : (
                  <p className="text-[11px] text-rose-800">
                    Nyalakan GPS HP Anda sebelum GO ONLINE agar jarak order terdekat terhitung realtime.
                  </p>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={onRequestGps}
              className={`min-h-[38px] px-3.5 py-1.5 rounded-xl font-bold text-xs inline-flex items-center justify-center gap-1.5 shrink-0 transition-colors ${
                driverCoords
                  ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-300'
                  : 'bg-rose-700 hover:bg-rose-800 text-white shadow-xs'
              }`}
            >
              <Compass className="w-3.5 h-3.5" />
              <span>
                {driverCoords ? 'Perbarui GPS' : 'Nyalakan / Deteksi GPS'}
              </span>
            </button>
          </div>
        </div>
      </section>

      {/* Mitra MUBA.JEK Paket Hemat Registration, Proof Upload, Tombol Terkunci Sistem & GO ORDER Modal */}
      <DriverMitraPackagesCard
        config={config}
        firebaseUser={firebaseUser}
        driverProfile={driverProfile}
        driverPackages={driverPackages}
        nowMs={nowMs}
        goOrderModalOpen={goOrderModalOpen}
        onCloseGoOrderModal={() => setGoOrderModalOpen(false)}
        onOpenGoOrderModal={() => setGoOrderModalOpen(true)}
        onSignInGoogle={onSignInGoogle}
        onActivateDriverPackage={onActivateDriverPackage}
        onActivateGoOrderAdmin={onActivateGoOrderAdmin}
        isDriverOnline={isDriverOnline}
        onToggleDriverOnline={onToggleDriverOnline}
        onDeactivateGoOrderAdmin={onDeactivateGoOrderAdmin}
      />

      {/* Driver Contact Profile Card (Saved in Firestore so Customer gets Driver Name & Phone on Accept) */}
      {isDriverSignedIn && (
        <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-extrabold text-slate-900">
                Identitas &amp; No. HP Driver Aktif (Ditampilkan ke Customer Saat Terima Order)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Simpan Nama dan No. HP/WA Anda di Firestore agar customer langsung melihat kontak Anda ketika order diterima.
              </p>
            </div>
          </div>

          <form
            onSubmit={handleSaveProfileForm}
            className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end"
          >
            <div className="sm:col-span-5 space-y-1">
              <label
                htmlFor="driver-profile-name"
                className="block text-xs font-semibold text-slate-700"
              >
                Nama Driver
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="driver-profile-name"
                  type="text"
                  value={profileNameInput}
                  onChange={(e) => setProfileNameInput(e.target.value)}
                  placeholder="Nama lengkap driver"
                  className="w-full min-h-[42px] pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 focus:bg-white focus:border-teal-600 focus:outline-none rounded-xl text-xs sm:text-sm text-slate-900"
                />
              </div>
            </div>

            <div className="sm:col-span-5 space-y-1">
              <label
                htmlFor="driver-profile-phone"
                className="block text-xs font-semibold text-slate-700"
              >
                No. HP / WhatsApp Driver
              </label>
              <div className="relative">
                <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="driver-profile-phone"
                  type="tel"
                  inputMode="tel"
                  value={profilePhoneInput}
                  onChange={(e) => setProfilePhoneInput(e.target.value)}
                  placeholder="08xx-xxxx-xxxx"
                  className="w-full min-h-[42px] pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 focus:bg-white focus:border-teal-600 focus:outline-none rounded-xl text-xs sm:text-sm font-mono text-slate-900"
                />
              </div>
            </div>

            <div className="sm:col-span-2">
              <button
                type="submit"
                disabled={isSaving}
                className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-60 disabled:cursor-not-allowed text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
              >
                {isSaving ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                <span>{isSaving ? 'Menyimpan...' : 'Simpan'}</span>
              </button>
            </div>
          </form>

          {/* Foto Selfie Driver & Foto Kendaraan Driver (Upload ke Cloudinary -> Firestore) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            {(() => {
              const selfieUrl =
                driverProfile?.selfiePhotoUrl ||
                userProfile?.selfiePhotoUrl ||
                '';
              const safeSelfie =
                selfieUrl && isSafeImageSrc(selfieUrl) ? selfieUrl : '';
              return (
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 flex items-center gap-3">
                  {safeSelfie ? (
                    <img
                      src={safeSelfie}
                      alt="Foto Selfie Driver"
                      className="w-14 h-14 rounded-xl object-cover border border-teal-300 shrink-0"
                    />
                  ) : (
                    <div className="w-14 h-14 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-slate-400 shrink-0">
                      <Camera className="w-5 h-5" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <p className="text-xs font-extrabold text-slate-900">
                      Foto Selfie Driver
                    </p>
                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-[11px] font-extrabold cursor-pointer transition-colors">
                      {selfieUploading ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Camera className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {selfieUploading
                          ? 'Mengupload foto...'
                          : safeSelfie
                            ? 'Ganti Foto Selfie'
                            : 'Upload Foto Selfie'}
                      </span>
                      <input
                        type="file"
                        accept="image/*"
                        capture="user"
                        disabled={selfieUploading}
                        onChange={(e) => void handleDriverPhotoUpload(e, 'selfie')}
                        className="sr-only"
                      />
                    </label>
                  </div>
                </div>
              );
            })()}

            {(() => {
              const vehicleUrl =
                driverProfile?.vehiclePhotoUrl ||
                userProfile?.vehiclePhotoUrl ||
                '';
              const safeVehicle =
                vehicleUrl && isSafeImageSrc(vehicleUrl) ? vehicleUrl : '';
              return (
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 flex items-center gap-3">
                  {safeVehicle ? (
                    <img
                      src={safeVehicle}
                      alt="Foto Kendaraan Driver"
                      className="w-14 h-14 rounded-xl object-cover border border-teal-300 shrink-0"
                    />
                  ) : (
                    <div className="w-14 h-14 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-slate-400 shrink-0">
                      <Bike className="w-5 h-5" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <p className="text-xs font-extrabold text-slate-900">
                      Foto Kendaraan Driver
                    </p>
                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-[11px] font-extrabold cursor-pointer transition-colors">
                      {vehicleUploading ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Camera className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {vehicleUploading
                          ? 'Mengupload foto...'
                          : safeVehicle
                            ? 'Ganti Foto Kendaraan'
                            : 'Upload Foto Kendaraan'}
                      </span>
                      <input
                        type="file"
                        accept="image/*"
                        disabled={vehicleUploading}
                        onChange={(e) => void handleDriverPhotoUpload(e, 'vehicle')}
                        className="sr-only"
                      />
                    </label>
                  </div>
                </div>
              );
            })()}
          </div>

          {profileFeedback && (
            <p
              role={profileIsError ? 'alert' : 'status'}
              className={`text-xs font-semibold rounded-xl px-3 py-2 border ${
                profileIsError
                  ? 'text-rose-900 bg-rose-50 border-rose-300'
                  : 'text-teal-900 bg-teal-50 border-teal-200'
              }`}
            >
              {profileFeedback}
            </p>
          )}
        </section>
      )}

      {/* Driver Header (Read-only mode + Notification Sound Toggle + Big PWA Install CTA) */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <MubaJekLogo
              size="md"
              showWordmark={false}
              logoUrl={config.logoUrl}
              appName={config.appName}
            />
            <div>
              <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 tracking-tight">
                Dashboard Orderan Driver {config.appName}
              </h1>
              <p className="text-xs sm:text-sm text-slate-600 mt-1">
                Seluruh Indonesia · Navigasi rute Google Maps &amp; terima order BIKE realtime via Firebase
              </p>
              {isDriverSignedIn && (driverName || driverPhone) && (
                <p className="text-xs font-bold text-teal-900 bg-teal-50 border border-teal-200 rounded-lg px-2.5 py-1 mt-2 inline-flex flex-wrap items-center gap-1.5">
                  <span>Driver Aktif: {driverName || 'Belum diisi'}</span>
                  {driverPhone && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{driverPhone}</span>
                    </>
                  )}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                const next = !soundEnabled;
                setSoundEnabled(next);
                if (next) {
                  playDriverIncomingSound(incomingOrders[0]?.serviceType);
                }
              }}
              className={`min-h-[44px] px-3.5 py-2 rounded-xl border text-xs font-bold inline-flex items-center gap-2 transition-colors whitespace-nowrap ${
                soundEnabled
                  ? 'bg-teal-50 border-teal-200 text-teal-900 hover:bg-teal-100'
                  : 'bg-slate-100 border-slate-200 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {soundEnabled ? (
                <>
                  <Volume2 className="w-4 h-4 text-teal-700" />
                  <span>Suara Keras Aktif</span>
                </>
              ) : (
                <>
                  <VolumeX className="w-4 h-4" />
                  <span>Suara Dimatikan</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() =>
                playDriverIncomingSound(incomingOrders[0]?.serviceType)
              }
              className="min-h-[44px] px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-xs font-bold text-slate-700 whitespace-nowrap"
            >
              Tes Suara
            </button>
          </div>
        </div>

        <div className="pt-4 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <PWAInstallButton
            appName={config.appName}
            logoUrl={config.logoUrl}
            variant="driver"
          />
          <p className="text-xs text-slate-500">
            Pasang aplikasi Driver {config.appName} di layar depan Android / iPhone agar orderan masuk terdengar keras &amp; cepat dibuka.
          </p>
        </div>
      </div>

      {/* Buku Panduan Keselamatan, Peringatan & Konsekuensi Driver */}
      <DriverSafetyBook appName={config.appName} />

      {actionFeedback && (
        <div
          className={`border rounded-2xl px-4 py-3 text-xs sm:text-sm font-bold flex items-center gap-2 ${
            actionFeedbackIsError
              ? 'bg-rose-50 border-rose-300 text-rose-900'
              : 'bg-emerald-50 border-emerald-300 text-emerald-950'
          }`}
        >
          <AlertCircle
            className={`w-4 h-4 shrink-0 ${
              actionFeedbackIsError ? 'text-rose-700' : 'text-emerald-700'
            }`}
          />
          <span>{actionFeedback}</span>
        </div>
      )}

      {/* Notification Banner for Drivers B, C, D When Driver A Accepts an Order */}
      {isDriverOnline && recentTakenNotices.length > 0 && (
        <section
          aria-live="polite"
          className="bg-sky-50 border-2 border-sky-300 rounded-2xl p-4 sm:p-5 space-y-2.5 shadow-xs"
        >
          <div className="flex items-start gap-2.5">
            <Lock className="w-5 h-5 text-sky-700 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h2 className="text-xs sm:text-sm font-extrabold text-sky-950">
                Pemberitahuan: Order Sudah Diterima Driver Lain (Terkunci)
              </h2>
              <p className="text-xs text-sky-900 leading-relaxed">
                Driver lain tidak dapat menerima orderan yang sudah berhasil diterima oleh driver sebelumnya.{' '}
                <strong>
                  Harap sabar menunggu orderan terbaru dari customer yang lain
                </strong>{' '}
                — daftar orderan di bawah terus diperbarui otomatis secara realtime.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
            {recentTakenNotices.map((taken) => (
              <div
                key={`taken-${taken.id}`}
                className="bg-white border border-sky-200 rounded-xl px-3 py-2 text-[11px] text-slate-700 flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <p className="font-mono font-bold text-slate-900 truncate">
                    {taken.orderCode} · {taken.serviceType}
                  </p>
                  <p className="text-sky-800 font-semibold truncate">
                    Diambil: {taken.assignedDriverName || 'Driver MUBA.JEK'}
                  </p>
                </div>
                <span className="px-2 py-0.5 rounded-md bg-slate-200 text-slate-700 font-bold shrink-0">
                  Terkunci
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {isDriverOnline && outOfRangeCount > 0 && (
        <div className="bg-slate-100 border border-slate-200 rounded-xl px-4 py-2.5 text-xs text-slate-600 font-medium">
          Menampilkan order terdekat hingga maksimal 80 KM ({outOfRangeCount} order di atas 80 KM disaring otomatis).
        </div>
      )}

      {/* 4-Column Summary Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <p className="text-xs font-medium text-slate-500">Order Terdekat (&le;80 KM)</p>
          <p className="text-2xl font-extrabold text-teal-800 font-mono tabular-nums mt-1">
            {incomingCount}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <p className="text-xs font-medium text-slate-500">Sedang Jalan</p>
          <p className="text-2xl font-extrabold text-slate-900 font-mono tabular-nums mt-1">
            {activeCount}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <p className="text-xs font-medium text-slate-500">Order Selesai</p>
          <p className="text-2xl font-extrabold text-emerald-700 font-mono tabular-nums mt-1">
            {completedOrders.length}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <p className="text-xs font-medium text-slate-500">Pendapatan Ongkos</p>
          <p className="text-xl sm:text-2xl font-extrabold text-slate-900 font-mono tabular-nums mt-1">
            {formatRupiah(totalRevenue)}
          </p>
        </div>
      </div>

      {/* Interactive Filter Segmented Tabs */}
      <div className="flex items-center gap-1.5 p-1.5 bg-slate-200/70 rounded-xl overflow-x-auto">
        {(
          [
            { key: 'all', label: `Pesanan Aktif (${incomingCount + activeCount})` },
            { key: 'masuk', label: `Order Terdekat (${incomingCount})` },
            { key: 'diproses', label: `Diterima / Jalan (${activeCount})` },
            { key: 'riwayat', label: `Riwayat (${historyOrders.length})` },
          ] as { key: DriverFilter; label: string }[]
        ).map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setFilter(tab.key)}
            className={`min-h-[40px] px-3.5 py-2 rounded-lg text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
              filter === tab.key
                ? 'bg-white text-teal-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Order Cards List */}
      {visibleEntries.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 sm:p-12 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-teal-50 text-teal-700 flex items-center justify-center mx-auto">
            <Inbox className="w-6 h-6" />
          </div>
          <h2 className="text-base font-bold text-slate-900">
            {!isMitraUnlocked
              ? 'Tombol GO OFFLINE / GO ONLINE Masih Terkunci Sistem'
              : !isDriverOnline
                ? 'Status Driver Sedang OFFLINE'
                : !driverCoords
                  ? 'Menunggu Sinyal GPS Driver Aktif'
                  : `Belum ada orderan ${filter !== 'all' ? 'pada kategori ini' : 'terdekat dalam radius 80 KM'}`}
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 max-w-md mx-auto">
            {!isMitraUnlocked
              ? 'Beli salah satu Paket Hemat Mitra MUBA.JEK (Paket MINI, Paket HEMAT, atau Paket JUARA) dan unggah foto bukti pembayaran sah untuk membuka Tombol Terkunci Sistem & GO ONLINE.'
              : !isDriverOnline
                ? 'Selama status masih OFFLINE (isOnline = false), driver tidak menerima orderan baru. Pencet tombol GO ONLINE di bagian paling atas untuk mulai menerima orderan.'
                : !driverCoords
                  ? 'Driver wajib menyalakan GPS HP terlebih dulu. Tekan tombol "Nyalakan / Deteksi GPS" di atas agar sistem menghitung jarak Haversine & menampilkan order terdekat.'
                  : 'Harap sabar menunggu — orderan terbaru dari customer di radius maksimal 80 KM akan langsung muncul di sini secara realtime dan diurutkan dari yang paling dekat.'}
          </p>
          <div className="pt-2 flex flex-wrap items-center justify-center gap-2">
            {isDriverOnline && !driverCoords && (
              <button
                type="button"
                onClick={onRequestGps}
                className="min-h-[44px] px-5 py-2.5 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold inline-flex items-center gap-2 transition-colors"
              >
                <Compass className="w-4 h-4" />
                <span>Nyalakan GPS Driver</span>
              </button>
            )}
            {!isDedicatedDriverMode && (
              <button
                type="button"
                onClick={onGoToCustomer}
                className="min-h-[44px] px-5 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold inline-flex items-center gap-2 transition-colors"
              >
                <span>Buat Order di Halaman Customer</span>
              </button>
            )}
          </div>
        </div>
      ) : (
        <div
          className={
            filter === 'riwayat'
              ? 'flex flex-col gap-4 max-h-[540px] overflow-y-auto pr-1'
              : 'grid grid-cols-1 lg:grid-cols-2 gap-4'
          }
        >
          {visibleEntries.map(({ order, distanceMeters }) => {
            const isWaiting =
              isWaitingOrderStatus(order.status) &&
              !isOrderWaitingExpired(order, nowMs);
            const isActive =
              isActiveOrderStatus(order.status) &&
              !isOrderActiveExpired(order, nowMs);
            const isCancelled =
              order.status === 'dibatalkan' ||
              isOrderWaitingExpired(order, nowMs);
            const isCompleted =
              order.status === 'selesai' || isOrderActiveExpired(order, nowMs);
            const isBusy = actionBusyId === order.id;
            const isVeryNear =
              isWaiting &&
              distanceMeters !== null &&
              distanceMeters < NEAR_ORDER_ALERT_METERS;
            const liveDistanceText =
              distanceMeters !== null ? formatLiveOrderDistance(distanceMeters) : '';

            // 3-minute priority turn evaluation
            const priorityUid = order.priorityDriverUid || '';
            const turnStartedMs = order.turnStartedAt
              ? Date.parse(order.turnStartedAt)
              : 0;
            const turnElapsedMs =
              turnStartedMs > 0 ? Math.max(0, nowMs - turnStartedMs) : 0;
            const turnExpired =
              turnStartedMs > 0 && turnElapsedMs >= DRIVER_TURN_TIMEOUT_MS;
            const remainingSec = Math.max(
              0,
              Math.ceil((DRIVER_TURN_TIMEOUT_MS - turnElapsedMs) / 1000)
            );
            const remMm = String(Math.floor(remainingSec / 60)).padStart(2, '0');
            const remSs = String(remainingSec % 60).padStart(2, '0');

            const priorityOnline = Boolean(
              priorityUid && onlineDrivers.some((d) => d.uid === priorityUid)
            );
            const isMyTurn =
              !priorityUid ||
              priorityUid === currentDriverUid ||
              turnExpired ||
              !priorityOnline;

            const fullRouteUrl = buildDriverRouteToPickupAndDestUrl({
              driverCoords,
              pickupAddress: order.pickupAddress,
              pickupCoords: order.pickupCoords,
              destinationAddress: order.destinationAddress,
              destinationCoords: order.destinationCoords,
            });

            const navPickupUrl = buildDriverNavigateToPickupUrl({
              driverCoords,
              pickupAddress: order.pickupAddress,
              pickupCoords: order.pickupCoords,
            });

            return (
              <article
                key={order.id}
                className={`bg-white rounded-2xl p-5 shadow-xs flex flex-col justify-between gap-4 border-2 ${
                  isVeryNear
                    ? 'border-rose-500 ring-2 ring-rose-100'
                    : isWaiting
                      ? 'border-amber-400 ring-2 ring-amber-100'
                      : isActive
                        ? 'border-emerald-300'
                        : 'border-slate-200'
                }`}
              >
                <div className="space-y-4">
                  {/* Card Highlight Header for ORDER BARU MASUK + Live Haversine Distance */}
                  {isWaiting && (
                    <div className="space-y-2">
                      <div className="bg-amber-100 border border-amber-300 rounded-xl px-3.5 py-2 flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs sm:text-sm font-extrabold text-amber-950 tracking-wide inline-flex items-center gap-2">
                          <BellRing className="w-4 h-4 text-amber-700 animate-bounce" />
                          <span>ORDER BARU MASUK</span>
                        </span>
                        <span className="text-[11px] font-bold text-amber-900">
                          {order.serviceType} · Rute {order.distanceKm} km
                        </span>
                      </div>

                      {liveDistanceText && (
                        <div
                          className={`rounded-xl px-3.5 py-2.5 border flex flex-wrap items-center justify-between gap-2 ${
                            isVeryNear
                              ? 'bg-emerald-600 border-emerald-700 text-white shadow-xs'
                              : 'bg-teal-50 border-teal-300 text-teal-950'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <Radar
                              className={`w-4 h-4 shrink-0 ${
                                isVeryNear ? 'text-white animate-ping' : 'text-teal-700'
                              }`}
                            />
                            <span className="text-xs sm:text-sm font-extrabold">
                              {liveDistanceText}
                            </span>
                          </div>
                          {isVeryNear && (
                            <span className="px-2.5 py-1 rounded-lg bg-amber-300 text-slate-950 text-[11px] font-extrabold tracking-tight">
                              orderan anda sangat dekat-Ambil cepat.!
                            </span>
                          )}
                        </div>
                      )}

                      {/* Priority Driver 3-Minute Turn Indicator */}
                      <div
                        className={`rounded-xl px-3.5 py-2 border text-[11px] font-bold flex flex-wrap items-center justify-between gap-2 ${
                          isMyTurn
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                            : 'bg-slate-100 border-slate-300 text-slate-700'
                        }`}
                      >
                        {isMyTurn ? (
                          <>
                            <span>
                              {priorityUid === currentDriverUid
                                ? 'GILIRAN ANDA (Driver Terdekat)'
                                : 'TERBUKA UNTUK ANDA — Siap Diambil'}
                            </span>
                            {priorityUid === currentDriverUid && turnStartedMs > 0 && !turnExpired && (
                              <span className="font-mono tabular-nums text-amber-800">
                                Sisa waktu: {remMm}:{remSs} (auto-alih &gt; 3 menit)
                              </span>
                            )}
                          </>
                        ) : (
                          <>
                            <span>
                              Sedang ditawarkan ke {order.priorityDriverName || 'driver lebih dekat'}
                            </span>
                            <span className="font-mono tabular-nums text-amber-900">
                              Otomatis beralih dlm {remMm}:{remSs}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                      <span className="font-mono font-bold text-slate-900">
                        {order.orderCode}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-bold text-teal-800 inline-flex items-center gap-1">
                        {order.serviceType === 'DELIVERY' ? (
                          <Package className="w-3.5 h-3.5" />
                        ) : (
                          <Bike className="w-3.5 h-3.5" />
                        )}
                        <span>{order.serviceType || 'BIKE'}</span>
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {formatTimeWib(order.createdAt)} WIB
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-semibold text-slate-700 tabular-nums">
                        {order.distanceKm} km
                      </span>
                    </div>

                    <div className="inline-flex items-center gap-1.5 text-xs font-bold shrink-0">
                      {isWaiting && (
                        <span className="text-amber-700 inline-flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5" />
                          <span>Mencari Driver</span>
                        </span>
                      )}
                      {isActive && (
                        <span className="text-emerald-700 inline-flex items-center gap-1">
                          <Bike className="w-3.5 h-3.5" />
                          <span>Diterima Driver</span>
                        </span>
                      )}
                      {isCompleted && (
                        <span className="text-emerald-700 inline-flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Selesai</span>
                        </span>
                      )}
                      {isCancelled && (
                        <span className="text-rose-700 inline-flex items-center gap-1">
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Dibatalkan</span>
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-teal-50 text-teal-800 flex items-center justify-center shrink-0">
                        <User className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-900 truncate">
                          {order.customerName}
                        </p>
                        <p className="text-xs font-mono text-slate-500 tabular-nums">
                          {order.customerPhone &&
                          order.customerPhone.replace(/\D/g, '').length >= 7
                            ? `${order.customerPhone} · ${order.cityName || 'Sekayu'}`
                            : `Penumpang · ${order.cityName || 'Sekayu'}`}
                        </p>
                      </div>
                    </div>

                    {!order.isOpenDispatchOnly &&
                    order.customerPhone &&
                    order.customerPhone.replace(/\D/g, '').length >= 7 ? (
                      <a
                        href={`tel:${order.customerPhone.replace(/[^+\d]/g, '')}`}
                        className="min-h-[40px] px-3 py-2 rounded-xl bg-slate-50 hover:bg-teal-50 border border-slate-200 hover:border-teal-300 text-xs font-semibold text-slate-700 hover:text-teal-800 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                      >
                        <PhoneCall className="w-3.5 h-3.5" />
                        <span>Hubungi</span>
                      </a>
                    ) : (
                      <span className="text-[11px] font-semibold text-teal-800 bg-teal-50 border border-teal-200 px-2.5 py-1 rounded-lg shrink-0">
                        Firebase Realtime
                      </span>
                    )}
                  </div>

                  {/* Order Location Details + Lihat Lokasi di Google Maps Links */}
                  <div className="bg-slate-50 border border-slate-100 rounded-xl p-3.5 space-y-3 text-xs">
                    <div className="flex items-start gap-2.5">
                      <MapPin className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
                      <div className="min-w-0 flex-1 space-y-1">
                        <p className="text-slate-500">Titik Jemput</p>
                        <p className="font-semibold text-slate-900">
                          {order.pickupAddress}
                        </p>
                        <a
                          href={buildGoogleMapsSearchUrl(
                            order.pickupAddress,
                            order.pickupCoords
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] font-bold text-teal-800 hover:underline"
                        >
                          <ExternalLink className="w-3 h-3" />
                          <span>Lihat Lokasi di Google Maps</span>
                        </a>
                      </div>
                    </div>

                    <div className="border-t border-slate-200/70 pt-2.5 flex items-start gap-2.5">
                      <Navigation className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      <div className="min-w-0 flex-1 space-y-1">
                        <p className="text-slate-500">Tujuan Pengantaran</p>
                        <p className="font-semibold text-slate-900">
                          {order.destinationAddress}
                        </p>
                        <a
                          href={buildGoogleMapsSearchUrl(
                            order.destinationAddress,
                            order.destinationCoords
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] font-bold text-teal-800 hover:underline"
                        >
                          <ExternalLink className="w-3 h-3" />
                          <span>Lihat Lokasi di Google Maps</span>
                        </a>
                      </div>
                    </div>

                    {order.deliveryNote && (
                      <div className="border-t border-slate-200/70 pt-2 text-slate-700">
                        <span className="text-slate-500">Catatan Paket: </span>
                        <span className="font-semibold">{order.deliveryNote}</span>
                      </div>
                    )}

                    {order.pesanNamaMakananMinuman &&
                    order.pesanNamaMakananMinuman.length > 0 ? (
                      <div className="border-t border-slate-200/70 pt-2.5 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-slate-600 font-bold text-[11px] uppercase tracking-wide">
                            Pesanan Tambahan (Baca Saja):
                          </p>
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-teal-50 border border-teal-200 text-teal-800">
                            {order.pesanNamaMakananMinuman.reduce(
                              (s, i) => s + (i.qty || 1),
                              0
                            )}{' '}
                            item
                          </span>
                        </div>
                        <div className="space-y-1.5">
                          {order.pesanNamaMakananMinuman.map((pm, idx) => (
                            <div
                              key={`${pm.id || pm.namaMenu}-${idx}`}
                              className="bg-white border border-slate-200 rounded-lg p-2 flex items-start justify-between gap-2.5"
                            >
                              <div className="flex items-start gap-2 min-w-0">
                                {isSafeImageSrc(pm.fotoMenu) ? (
                                  <img
                                    src={pm.fotoMenu}
                                    alt={pm.namaMenu}
                                    referrerPolicy="no-referrer"
                                    className="w-9 h-9 rounded-md object-cover border border-slate-200 shrink-0"
                                  />
                                ) : (
                                  <span className="px-1.5 py-1 rounded bg-slate-100 border border-slate-200 text-[9px] font-bold text-slate-600 shrink-0">
                                    {pm.isManual ? 'Manual' : 'Item'}
                                  </span>
                                )}
                                <div className="min-w-0 space-y-0.5">
                                  <p className="font-bold text-slate-900 break-words">
                                    {pm.qty}× {pm.namaMenu}
                                  </p>
                                  {pm.catatan && (
                                    <p className="text-[11px] font-semibold text-amber-900 bg-amber-50 border border-amber-200 rounded px-2 py-0.5 inline-block">
                                      Catatan: {pm.catatan}
                                    </p>
                                  )}
                                </div>
                              </div>
                              <span className="font-mono font-bold text-teal-900 tabular-nums shrink-0">
                                {pm.hargaMenu > 0
                                  ? formatRupiah(pm.subtotal || pm.hargaMenu * pm.qty)
                                  : 'Konfirmasi'}
                              </span>
                            </div>
                          ))}
                        </div>
                        {order.pesanManual && (
                          <p className="text-[11px] text-slate-600 bg-slate-100 rounded-lg px-2.5 py-1.5">
                            <span className="font-bold">Ketik Manual: </span>
                            {order.pesanManual}
                          </p>
                        )}
                      </div>
                    ) : order.foodItems && order.foodItems.length > 0 ? (
                      <div className="border-t border-slate-200/70 pt-2.5 space-y-1">
                        <p className="text-slate-500 font-semibold">
                          Rincian Item Pesanan:
                        </p>
                        {order.foodItems.map((fi) => (
                          <div
                            key={fi.id}
                            className="flex items-center justify-between gap-2 text-slate-800"
                          >
                            <span>
                              {fi.quantity}× {fi.name}
                              {fi.storeName ? ` (${fi.storeName})` : ''}
                              {fi.note ? ` · Catatan: ${fi.note}` : ''}
                            </span>
                            <span className="font-mono font-semibold tabular-nums shrink-0">
                              {fi.price > 0
                                ? formatRupiah(fi.price * fi.quantity)
                                : 'Konfirmasi'}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      order.foodItemsSummary && (
                        <div className="border-t border-slate-200/70 pt-2 text-slate-700">
                          <span className="text-slate-500 font-semibold">
                            Ringkasan Item:{' '}
                          </span>
                          <span className="font-semibold">
                            {order.foodItemsSummary}
                          </span>
                        </div>
                      )
                    )}
                  </div>

                  {/* KODE TAMBAHAN DRIVER: 1 Card Kuning Muda Khusus PATOKAN DARI CUSTOMER (Baca Saja) di Atas Tombol Navigasi */}
                  <div
                    aria-label="Patokan dari Customer"
                    className="bg-amber-50 border-2 border-amber-400 rounded-xl p-4 space-y-2.5 shadow-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-300/80 pb-2">
                      <h3 className="text-sm sm:text-base font-extrabold text-amber-950 flex items-center gap-2 tracking-wide">
                        <span aria-hidden="true">📍</span>
                        <span>PATOKAN DARI CUSTOMER</span>
                      </h3>
                      <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded bg-amber-200 text-amber-950 border border-amber-400">
                        Baca Saja · Real-Time
                      </span>
                    </div>

                    <div className="space-y-2">
                      {[
                        {
                          label: 'Patokan Jemput (BIKE)',
                          value: order.patokanJemputBike,
                          primary: order.serviceType === 'BIKE',
                        },
                        {
                          label: 'Patokan Tujuan (BIKE)',
                          value: order.patokanTujuanBike,
                          primary: order.serviceType === 'BIKE',
                        },
                      ].map((row) => {
                        const hasText = Boolean(row.value && row.value.trim());
                        return (
                          <div
                            key={`${order.id}-${row.label}`}
                            className={`rounded-lg px-3 py-2 border ${
                              hasText
                                ? 'bg-white border-amber-300'
                                : 'bg-amber-50/70 border-amber-200/80'
                            }`}
                          >
                            <p className="text-[11px] font-extrabold uppercase tracking-wide text-amber-900">
                              {row.label}
                            </p>
                            <p
                              className={`mt-0.5 break-words leading-snug ${
                                hasText
                                  ? row.primary
                                    ? 'text-sm sm:text-base font-extrabold text-slate-950'
                                    : 'text-xs sm:text-sm font-bold text-slate-900'
                                  : 'text-xs sm:text-sm font-bold italic text-amber-800/85'
                              }`}
                            >
                              {hasText
                                ? row.value
                                : 'Customer belum isi patokan'}
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Driver Big Google Maps Route & Navigation Buttons */}
                  {!order.isOpenDispatchOnly && (
                    <div className="space-y-2">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <a
                          href={fullRouteUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[48px] px-4 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-extrabold text-xs flex items-center justify-center gap-2 shadow-xs transition-colors text-center"
                        >
                          <Route className="w-4 h-4 shrink-0" />
                          <span>Buka Rute di Google Maps</span>
                          <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                        </a>

                        <a
                          href={navPickupUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[48px] px-4 py-2.5 rounded-xl bg-teal-50 hover:bg-teal-100 text-teal-900 border-2 border-teal-700 font-extrabold text-xs flex items-center justify-center gap-2 transition-colors text-center"
                        >
                          <Navigation className="w-4 h-4 text-teal-700 shrink-0" />
                          <span>Navigasi ke Lokasi Jemput</span>
                        </a>
                      </div>

                      {(order.pickupCoords ||
                        order.destinationCoords ||
                        driverCoords) && (
                        <button
                          type="button"
                          onClick={() => setRouteModalOrder(order)}
                          className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
                        >
                          <MapIcon className="w-3.5 h-3.5 text-teal-700" />
                          <span>Lihat Peta Rute (OpenStreetMap &amp; GPS)</span>
                        </button>
                      )}
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-3 pt-1 text-xs">
                    <div>
                      <p className="text-slate-500">
                        {order.foodTotalAmount > 0
                          ? 'Ongkos + Makanan (TUNAI · Terkunci Sistem)'
                          : 'Ongkos Driver (TUNAI · Terkunci Sistem)'}
                      </p>
                      {(() => {
                        const lockedOngkos =
                          typeof order.price === 'number' && order.price >= 5000
                            ? order.price
                            : calculateFare(order.distanceKm);
                        return (
                          <>
                            <p className="text-base font-extrabold text-slate-900 font-mono tabular-nums mt-0.5">
                              {formatRupiah(
                                lockedOngkos + (order.foodTotalAmount || 0)
                              )}
                            </p>
                            {order.foodTotalAmount > 0 && (
                              <p className="text-[11px] text-slate-500 tabular-nums">
                                Ongkos {formatRupiah(lockedOngkos)} + Makanan{' '}
                                {formatRupiah(order.foodTotalAmount)}
                              </p>
                            )}
                          </>
                        );
                      })()}
                    </div>
                    {order.serviceFeeAmount > 0 && (
                      <div className="text-right">
                        <p className="text-slate-500">
                          Biaya Layanan Admin
                        </p>
                        <div className="mt-0.5 flex items-center justify-end gap-2">
                          <span className="font-bold text-teal-800 tabular-nums">
                            {formatRupiah(order.serviceFeeAmount)}
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Action Footer: Terima & Tolak (for Waiting) or Selesai (for Accepted) */}
                <div className="pt-3 border-t border-slate-100 space-y-2.5">
                  {actionFeedback && actionFeedbackOrderId === order.id && (
                    <div
                      className={`rounded-xl px-3 py-2 text-xs font-bold border flex items-start gap-2 ${
                        actionFeedbackIsError
                          ? 'bg-rose-50 border-rose-300 text-rose-900'
                          : 'bg-emerald-50 border-emerald-300 text-emerald-900'
                      }`}
                    >
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{actionFeedback}</span>
                    </div>
                  )}
                  {isWaiting && (
                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleDeclineClick(order.id)}
                        className="min-h-[48px] px-4 py-2.5 rounded-xl bg-white hover:bg-rose-50 text-rose-700 border-2 border-rose-200 hover:border-rose-300 font-extrabold text-sm flex items-center justify-center gap-2 transition-colors"
                      >
                        <XCircle className="w-4 h-4" />
                        <span>Tolak</span>
                      </button>

                      <button
                        type="button"
                        disabled={isBusy || !isMitraUnlocked}
                        onClick={() => handleAcceptClick(order)}
                        className={`min-h-[48px] px-4 py-2.5 rounded-xl font-extrabold text-sm flex items-center justify-center gap-2 transition-all shadow-xs ${
                          !isMitraUnlocked
                            ? 'bg-slate-200 text-slate-500 border border-slate-300 cursor-not-allowed'
                            : 'bg-teal-700 hover:bg-teal-800 active:scale-[0.99] text-white'
                        }`}
                      >
                        <Bike className="w-4 h-4" />
                        <span>{isBusy ? 'Memproses...' : 'Terima Order'}</span>
                      </button>
                    </div>
                  )}

                  {isActive && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleCompleteClick(order)}
                      className="w-full min-h-[48px] px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 active:scale-[0.99] text-white font-extrabold text-sm flex items-center justify-center gap-2 transition-all shadow-xs"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>
                        {isBusy ? 'Menyelesaikan...' : 'SELESAIKAN ORDER'}
                      </span>
                    </button>
                  )}

                  {isCompleted && (
                    <div className="min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold flex items-center justify-center gap-2">
                      <CheckCircle2 className="w-4 h-4" />
                      <span>
                        Order Selesai
                        {order.completedAt
                          ? ` · ${formatTimeWib(order.completedAt)} WIB`
                          : ''}
                      </span>
                    </div>
                  )}

                  {isCancelled && (
                    <div className="min-h-[44px] px-4 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-center justify-center gap-2 text-center">
                      <XCircle className="w-4 h-4 shrink-0" />
                      <span>
                        {order.cancelReason || 'Order Dibatalkan'}
                        {order.cancelledAt
                          ? ` · ${formatTimeWib(order.cancelledAt)} WIB`
                          : ''}
                      </span>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Riwayat Pesanan Driver dalam Kolom Gulir ke Bawah (Tersambung Firebase) */}
      <section
        aria-label="Riwayat Pesanan Driver"
        className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 shadow-xs space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-teal-50 text-teal-700 flex items-center justify-center shrink-0">
              <History className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-extrabold text-slate-900">
                Riwayat Pesanan ({historyOrders.length})
              </h2>
              <p className="text-xs text-slate-500">
                Daftar order selesai &amp; dibatalkan dalam kolom gulir · Tersambung otomatis ke Firebase
              </p>
            </div>
          </div>
          <span className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px] font-bold text-emerald-800">
            Firebase Sync Aktif
          </span>
        </div>

        {historyOrders.length === 0 ? (
          <div className="rounded-xl bg-slate-50 border border-slate-200 px-4 py-6 text-center text-xs text-slate-500">
            Belum ada riwayat pesanan yang selesai atau dibatalkan pada akun driver ini.
          </div>
        ) : (
          <div className="flex flex-col gap-3 max-h-[420px] overflow-y-auto pr-1">
            {historyOrders.map((hist) => {
              const histCancelled =
                hist.status === 'dibatalkan' ||
                isOrderWaitingExpired(hist, nowMs);
              const lockedHistFare =
                typeof hist.price === 'number' && hist.price >= 5000
                  ? hist.price
                  : hist.fareAmount >= 5000
                    ? hist.fareAmount
                    : calculateFare(hist.distanceKm);
              const totalHistFare =
                lockedHistFare + (hist.foodTotalAmount || 0);
              const histTime =
                hist.completedAt ||
                hist.cancelledAt ||
                hist.updatedAt ||
                hist.createdAt;

              return (
                <article
                  key={`driver-hist-${hist.id}`}
                  className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2.5 shrink-0"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-mono font-extrabold text-slate-900">
                        {hist.orderCode}
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-white border border-slate-200 font-bold text-teal-800">
                        {hist.serviceType || 'BIKE'}
                      </span>
                      <span className="text-slate-500 tabular-nums">
                        {formatTimeWib(histTime)} WIB
                      </span>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold inline-flex items-center gap-1 ${
                        histCancelled
                          ? 'bg-rose-100 text-rose-800'
                          : 'bg-emerald-100 text-emerald-800'
                      }`}
                    >
                      {histCancelled ? (
                        <>
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Dibatalkan</span>
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Selesai</span>
                        </>
                      )}
                    </span>
                  </div>

                  <div className="text-xs space-y-1 text-slate-700">
                    <p className="font-bold text-slate-900">
                      Customer: {hist.customerName}
                      {hist.cityName ? ` · ${hist.cityName}` : ''}
                    </p>
                    <p className="leading-relaxed">
                      <span className="font-semibold text-teal-800">
                        Jemput:
                      </span>{' '}
                      {hist.pickupAddress}
                    </p>
                    <p className="leading-relaxed">
                      <span className="font-semibold text-amber-700">
                        Tujuan:
                      </span>{' '}
                      {hist.destinationAddress}
                    </p>
                    {hist.pesanNamaMakananMinuman &&
                    hist.pesanNamaMakananMinuman.length > 0 ? (
                      <p className="text-[11px] text-teal-900 bg-teal-50 border border-teal-200 rounded-lg px-2.5 py-1.5">
                        <span className="font-bold">Menu: </span>
                        {hist.pesanNamaMakananMinuman
                          .map(
                            (m) =>
                              `${m.qty}× ${m.namaMenu}${m.catatan ? ` (${m.catatan})` : ''}`
                          )
                          .join(', ')}
                      </p>
                    ) : (
                      hist.foodItemsSummary && (
                        <p className="text-[11px] text-teal-900 bg-teal-50 border border-teal-200 rounded-lg px-2.5 py-1.5">
                          <span className="font-bold">Menu: </span>
                          {hist.foodItemsSummary}
                        </p>
                      )
                    )}
                    {hist.cancelReason && (
                      <p className="text-[11px] font-semibold text-rose-700">
                        Catatan: {hist.cancelReason}
                      </p>
                    )}
                  </div>

                  <div className="pt-2 border-t border-slate-200 flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-slate-600 tabular-nums">
                      Jarak {hist.distanceKm} km
                    </span>
                    <span className="font-mono font-extrabold text-slate-900 tabular-nums">
                      {formatRupiah(totalHistFare)}
                    </span>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Quick Driver Contact Modal if Driver Phone is missing when clicking Terima */}
      {pendingAcceptOrderId && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Lengkapi Nama dan No HP Driver"
        >
          <form
            onSubmit={handleConfirmPhoneModalAccept}
            className="bg-white w-full max-w-md rounded-2xl p-5 sm:p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-extrabold text-slate-900">
                  Isi Nama &amp; No. HP Driver Sebelum Terima Order
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  Nama dan No. HP/WA Anda akan langsung dikirim ke HP Customer agar mudah dihubungi.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPendingAcceptOrderId(null)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
                aria-label="Tutup"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nama Driver
                </label>
                <input
                  type="text"
                  value={modalNameInput}
                  onChange={(e) => setModalNameInput(e.target.value)}
                  placeholder="Nama lengkap driver"
                  className="w-full min-h-[44px] px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-900"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  No. HP / WhatsApp Driver (Wajib)
                </label>
                <input
                  type="tel"
                  inputMode="tel"
                  autoFocus
                  value={modalPhoneInput}
                  onChange={(e) => setModalPhoneInput(e.target.value)}
                  placeholder="08xx-xxxx-xxxx"
                  className="w-full min-h-[44px] px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm font-mono text-slate-900"
                />
              </div>

              {modalError && (
                <p className="text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
                  {modalError}
                </p>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setPendingAcceptOrderId(null)}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="min-h-[44px] px-5 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-60 disabled:cursor-not-allowed text-white text-xs font-extrabold"
              >
                {isSaving ? 'Menyimpan...' : 'Simpan & Terima Order'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* In-App Driver Route Preview Modal (OpenStreetMap & GPS) */}
      <DriverRouteMapModal
        order={routeModalOrder}
        driverCoords={driverCoords}
        onClose={() => setRouteModalOrder(null)}
      />
    </div>
  );
}
