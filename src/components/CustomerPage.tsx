import { FormEvent, useEffect, useRef, useState } from 'react';
import { User as FirebaseUser } from 'firebase/auth';
import {
  AlertCircle,
  ArrowRight,
  Bike,
  CheckCircle2,
  Clock,
  Compass,
  ExternalLink,
  Globe2,
  Loader2,
  Lock,
  Map as MapIcon,
  MapPin,
  MessageCircle,
  Navigation,
  Package,
  Phone,
  PhoneCall,
  Receipt,
  Save,
  Search,
  ShieldAlert,
  User,
  XCircle,
} from 'lucide-react';
import {
  deleteSavedLocationFromFirestore,
  saveCustomerLocationToFirestore,
  subscribeSavedLocations,
} from '../services/firestoreSync';
import {
  ADMIN_REPORT_WHATSAPP_NUMBER,
  AppConfig,
  buildAdminWhatsAppReportUrl,
  buildGoogleMapsSearchUrl,
  buildNearestPolresMapsUrl,
  calculateCoordsDistanceKm,
  calculateHaversineDistanceKm,
  DEFAULT_LOGO_URL,
  DistanceMeasurementSource,
  formatRupiah,
  formatTimeWib,
  INDONESIA_BOUNDS,
  INDONESIA_CITIES,
  isActiveOrderStatus,
  isHistoryOrderStatus,
  isOrderActiveExpired,
  isOrderTerminalOrExpired,
  isOrderWaitingExpired,
  isWaitingOrderStatus,
  isWithinIndonesia,
  LatLngPoint,
  MapProviderChoice,
  MAX_ROUTE_DISTANCE_KM,
  MAX_ROUTE_DURATION_SECONDS,
  Order,
  OrderedFoodItem,
  OUT_OF_RANGE_MESSAGE,
  PATOKAN_MAX_LENGTH,
  PatokanFieldKey,
  PaymentMethodChoice,
  PesanNamaMakananMinumanItem,
  sanitizePatokanForSave,
  sanitizePatokanInput,
  SavedCustomerLocation,
  ServiceType,
} from '../types/order';
import {
  calculateFare,
  getFareBreakdown,
  isFareWithinAutomaticCap,
} from '../utils/fare';
import { playCustomerOrderSound } from '../utils/sound';
import { CustomerInlineDualMap } from './CustomerInlineDualMap';
import type { GoogleRouteResult } from './GoogleMapsBackupView';
import { isSafeImageSrc } from './MubaJekLogo';
import { OsmLeafletPickerModal } from './OsmLeafletPickerModal';
import { PWAInstallButton } from './PWAInstallButton';

interface CustomerPageProps {
  config: AppConfig;
  firebaseUser: FirebaseUser | null;
  orders: Order[];
  latestCustomerOrderId: string | null;
  activeDispatchOrder?: Order | null;
  isPublicShareMode: boolean;
  isSignedIn: boolean;
  userCoords: LatLngPoint | null;
  autoPickupAddress: string;
  gpsStatus: string;
  mapsApiKey?: string;
  onRequestGps: () => void;
  onSignInGoogle: () => Promise<unknown>;
  onCreateOrder: (payload: {
    serviceType: ServiceType;
    cityName: string;
    customerName: string;
    customerPhone: string;
    pickupAddress: string;
    destinationAddress: string;
    destAddress?: string;
    pickupCoords?: LatLngPoint;
    destinationCoords?: LatLngPoint;
    customerCoords?: LatLngPoint;
    distanceKm: number;
    distanceSource?: DistanceMeasurementSource;
    mapyangdipakai?: MapProviderChoice;
    mapProvider?: MapProviderChoice;
    distanceProof?: string;
    fareAmount: number;
    foodItems: OrderedFoodItem[];
    foodTotalAmount: number;
    pesanNamaMakananMinuman?: PesanNamaMakananMinumanItem[];
    pesanManual?: string;
    sourceMenu?: string;
    deliveryNote?: string;
    serviceFeeAmount: number;
    paymentProofUrl: string;
    paymentProofStatus?: string;
    paymentMethod: PaymentMethodChoice;
    patokanJemputBike?: string;
    patokanTujuanBike?: string;
    patokanRestoGoFood?: string;
    patokanTujuanGoFood?: string;
  }) => Promise<Order | null>;
  onUpdatePendingFoodOrder?: (
    orderId: string,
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
  ) => Promise<{
    orderId: string;
    foodTotalAmount: number;
    fareAmount: number;
    totalBayar: number;
  }>;
  onSaveOrderPatokan?: (
    orderId: string,
    fieldKey: PatokanFieldKey,
    patokanValue: string
  ) => Promise<{ orderId: string; fieldKey: PatokanFieldKey; savedValue: string }>;
  onSelectLatestOrderId?: (orderId: string) => void;
  onReportDriver?: (payload: {
    customerName: string;
    driverUid: string;
    driverName: string;
    driverPhone?: string;
    orderId?: string;
    orderCode: string;
    reportContent: string;
  }) => Promise<boolean>;
  onResetLatestOrder: () => void;
  onCancelOrder?: (orderId: string, reason?: string) => Promise<void>;
  onGoToDriver: () => void;
  isDedicatedCustomerMode?: boolean;
}

const PATOKAN_JEMPUT_BIKE_STORAGE_KEY = 'mubajek_patokan_jemput_bike_v1';
const PATOKAN_TUJUAN_BIKE_STORAGE_KEY = 'mubajek_patokan_tujuan_bike_v1';
const PATOKAN_OFFLINE_QUEUE_KEY = 'mubajek_patokan_offline_queue_v1';
const BIKE_JEMPUT_PATOKAN_CHIPS = [
  'Depan Indomaret',
  'Samping Masjid',
  'Depan Sekolah',
  'Depan Puskesmas',
  'Rumah Cat Kuning',
];
const BIKE_TUJUAN_PATOKAN_CHIPS = [
  'Depan Gerbang',
  'Masuk Gang',
  'Samping Toko',
  'Belakang Pasar',
];

function loadStoredPatokanField(storageKey: string): string {
  try {
    const raw = localStorage.getItem(storageKey);
    return raw ? sanitizePatokanInput(raw, PATOKAN_MAX_LENGTH) : '';
  } catch {
    return '';
  }
}

export function CustomerPage({
  config,
  firebaseUser,
  orders,
  latestCustomerOrderId,
  activeDispatchOrder,
  isPublicShareMode,
  isSignedIn,
  userCoords,
  autoPickupAddress,
  gpsStatus,
  onRequestGps,
  onSignInGoogle,
  onCreateOrder,
  onSaveOrderPatokan,
  onReportDriver,
  onResetLatestOrder,
  onCancelOrder,
  onGoToDriver,
  isDedicatedCustomerMode = false,
}: CustomerPageProps) {
  const [serviceType, setServiceType] = useState<ServiceType>('BIKE');
  const [selectedCityId, setSelectedCityId] = useState<string>('sekayu');
  const [customCityName, setCustomCityName] = useState<string>('');

  const [customerName, setCustomerName] = useState('');
  const [pickupAddress, setPickupAddress] = useState('');
  const [destinationAddress, setDestinationAddress] = useState('');
  const [pickupCoords, setPickupCoords] = useState<LatLngPoint | undefined>(
    undefined
  );
  const [destinationCoords, setDestinationCoords] = useState<
    LatLngPoint | undefined
  >(undefined);
  const [deliveryNote, setDeliveryNote] = useState('');

  // Kolom Patokan Alamat Manual BIKE (Persisten di localStorage + Firestore)
  const [patokanJemputBike, setPatokanJemputBike] = useState<string>(() =>
    loadStoredPatokanField(PATOKAN_JEMPUT_BIKE_STORAGE_KEY)
  );
  const [patokanTujuanBike, setPatokanTujuanBike] = useState<string>(() =>
    loadStoredPatokanField(PATOKAN_TUJUAN_BIKE_STORAGE_KEY)
  );
  const [patokanSavingField, setPatokanSavingField] =
    useState<PatokanFieldKey | null>(null);
  const [patokanFeedbackByField, setPatokanFeedbackByField] = useState<
    Partial<Record<PatokanFieldKey, { type: 'success' | 'error'; text: string }>>
  >({});

  const [calculatedKm, setCalculatedKm] = useState<number>(1);
  const [routeDurationSeconds, setRouteDurationSeconds] = useState<
    number | null
  >(null);
  const [routeOutOfRangeMessage, setRouteOutOfRangeMessage] =
    useState<string>('');
  const [distanceSource, setDistanceSource] =
    useState<DistanceMeasurementSource>('haversine_gps');
  const [distanceProof, setDistanceProof] = useState<string>('');
  const [measuringDistance, setMeasuringDistance] = useState<boolean>(false);

  const [mapPickerMode, setMapPickerMode] = useState<
    'pickup' | 'destination' | null
  >(null);
  const [activeMapProvider, setActiveMapProvider] =
    useState<MapProviderChoice>('osm');
  const [savedLocations, setSavedLocations] = useState<SavedCustomerLocation[]>(
    []
  );

  const [resolvingPickup, setResolvingPickup] = useState<boolean>(false);
  const [resolvingDest, setResolvingDest] = useState<boolean>(false);
  const [gpsFieldBusy, setGpsFieldBusy] = useState<
    'pickup' | 'destination' | null
  >(null);
  const [pickupGeocodeNotice, setPickupGeocodeNotice] = useState<string>('');
  const [destGeocodeNotice, setDestGeocodeNotice] = useState<string>('');

  const [formError, setFormError] = useState<string>('');
  const [calcFeedback, setCalcFeedback] = useState<string>('');
  const [heroImgFailed, setHeroImgFailed] = useState<boolean>(false);
  const [submittingOrder, setSubmittingOrder] = useState<boolean>(false);
  const [cancellingOrderId, setCancellingOrderId] = useState<string | null>(null);
  const [cancelFeedback, setCancelFeedback] = useState<string>('');
  const [cancelFeedbackIsError, setCancelFeedbackIsError] =
    useState<boolean>(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  // Darurat & Keamanan (Customer Account Safety Controls)
  const [selectedReportOrderId, setSelectedReportOrderId] = useState<string>('');
  const [reportCustomerName, setReportCustomerName] = useState<string>('');
  const [reportDriverName, setReportDriverName] = useState<string>('');
  const [reportOrderCode, setReportOrderCode] = useState<string>('');
  const [reportContent, setReportContent] = useState<string>('');
  const [reportSending, setReportSending] = useState<boolean>(false);
  const [reportFeedback, setReportFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const summaryRef = useRef<HTMLDivElement>(null);
  const hasAutoFilledRef = useRef<boolean>(false);
  const hasAutoFilledNameRef = useRef<boolean>(false);
  const lastResolvedPickupTextRef = useRef<string>('');
  const lastResolvedDestTextRef = useRef<string>('');
  const pickupResolveInflightRef = useRef<Promise<LatLngPoint | undefined> | null>(
    null
  );
  const destResolveInflightRef = useRef<Promise<LatLngPoint | undefined> | null>(
    null
  );

  const hasNonTerminalOrders = orders.some(
    (o) => !isHistoryOrderStatus(o.status)
  );

  const isTrackingWaitingOrder = orders.some(
    (o) => isWaitingOrderStatus(o.status) && !isOrderWaitingExpired(o, nowMs)
  );

  useEffect(() => {
    if (!isTrackingWaitingOrder && !hasNonTerminalOrders) return;
    const intervalMs =
      isTrackingWaitingOrder && activeDispatchOrder?.turnStartedAt
        ? 1000
        : 15000;
    const id = window.setInterval(() => setNowMs(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [isTrackingWaitingOrder, activeDispatchOrder?.turnStartedAt, hasNonTerminalOrders]);

  // Subscribe customer's Firebase saved locations
  useEffect(() => {
    if (!firebaseUser?.uid) {
      setSavedLocations([]);
      return;
    }
    const unsub = subscribeSavedLocations(firebaseUser.uid, setSavedLocations);
    return () => {
      unsub();
    };
  }, [firebaseUser?.uid]);

  // Pre-fill customer name once from signed-in Google account when blank
  useEffect(() => {
    if (
      !hasAutoFilledNameRef.current &&
      firebaseUser?.displayName &&
      !customerName.trim()
    ) {
      hasAutoFilledNameRef.current = true;
      setCustomerName(firebaseUser.displayName);
    }
  }, [firebaseUser?.displayName, customerName]);

  // Auto-fill pickup location once when initial phone GPS permission succeeds
  useEffect(() => {
    if (
      !hasAutoFilledRef.current &&
      userCoords &&
      autoPickupAddress &&
      !pickupAddress.trim()
    ) {
      hasAutoFilledRef.current = true;
      setPickupAddress(autoPickupAddress);
      setPickupCoords(userCoords);
    }
  }, [userCoords, autoPickupAddress, pickupAddress]);

  const activeCity =
    INDONESIA_CITIES.find((c) => c.id === selectedCityId) || INDONESIA_CITIES[0];
  const activeLandmarks =
    selectedCityId === 'sekayu' ? config.landmarks : activeCity.landmarks;
  const resolvedCityName =
    selectedCityId === 'lainnya' && customCityName.trim()
      ? customCityName.trim()
      : activeCity.name;

  const hasExactRouteCoords = Boolean(pickupCoords && destinationCoords);
  const fareDetails = getFareBreakdown(calculatedKm);
  const pickupOutsideIndonesia = Boolean(
    pickupCoords && !isWithinIndonesia(pickupCoords.lat, pickupCoords.lng)
  );
  const destOutsideIndonesia = Boolean(
    destinationCoords &&
      !isWithinIndonesia(destinationCoords.lat, destinationCoords.lng)
  );
  const distanceTooFar =
    hasExactRouteCoords && calculatedKm > MAX_ROUTE_DISTANCE_KM;
  const durationTooLong =
    hasExactRouteCoords &&
    routeDurationSeconds !== null &&
    routeDurationSeconds > MAX_ROUTE_DURATION_SECONDS;
  const fareCapViolated =
    hasExactRouteCoords &&
    !isFareWithinAutomaticCap(calculatedKm, fareDetails.totalFare);
  const isRouteOutOfRange =
    Boolean(routeOutOfRangeMessage) ||
    pickupOutsideIndonesia ||
    destOutsideIndonesia ||
    distanceTooFar ||
    durationTooLong;
  const hideFareDisplay = isRouteOutOfRange || fareCapViolated;

  const totalDriverPayment = fareDetails.totalFare;

  const activeCustomerOrders = orders.filter(
    (o) => !isOrderTerminalOrExpired(o, nowMs)
  );

  const matchedLatestOrder = latestCustomerOrderId
    ? orders.find(
        (o) =>
          o.id === latestCustomerOrderId &&
          o.status !== 'dibatalkan' &&
          !isOrderWaitingExpired(o, nowMs) &&
          !isOrderActiveExpired(o, nowMs)
      )
    : undefined;
  const rawLatestOrder = matchedLatestOrder || activeCustomerOrders[0] || null;
  const latestOrder: Order | null =
    rawLatestOrder &&
    activeDispatchOrder &&
    activeDispatchOrder.id === rawLatestOrder.id &&
    isWaitingOrderStatus(rawLatestOrder.status) &&
    !isWaitingOrderStatus(activeDispatchOrder.status)
      ? {
          ...rawLatestOrder,
          status: activeDispatchOrder.status,
          driverUid: activeDispatchOrder.driverUid || rawLatestOrder.driverUid,
          driverId: activeDispatchOrder.driverId || rawLatestOrder.driverId,
          driverName:
            rawLatestOrder.driverName ||
            activeDispatchOrder.assignedDriverName ||
            activeDispatchOrder.driverName,
        }
      : rawLatestOrder;

  // Persist 2 kolom patokan BIKE ke localStorage agar aman saat refresh / tutup aplikasi
  useEffect(() => {
    try {
      localStorage.setItem(PATOKAN_JEMPUT_BIKE_STORAGE_KEY, patokanJemputBike);
    } catch {
      // Ignore storage error
    }
  }, [patokanJemputBike]);

  useEffect(() => {
    try {
      localStorage.setItem(PATOKAN_TUJUAN_BIKE_STORAGE_KEY, patokanTujuanBike);
    } catch {
      // Ignore storage error
    }
  }, [patokanTujuanBike]);

  // Hydrate patokan BIKE dari active order bila state lokal kosong
  const hydratedPatokanOrderIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!latestOrder || isHistoryOrderStatus(latestOrder.status)) return;
    if (hydratedPatokanOrderIdRef.current === latestOrder.id) return;
    hydratedPatokanOrderIdRef.current = latestOrder.id;

    if (latestOrder.serviceType === 'BIKE') {
      if (latestOrder.patokanJemputBike) {
        setPatokanJemputBike((prev) =>
          prev.trim() ? prev : latestOrder.patokanJemputBike || ''
        );
      }
      if (latestOrder.patokanTujuanBike) {
        setPatokanTujuanBike((prev) =>
          prev.trim() ? prev : latestOrder.patokanTujuanBike || ''
        );
      }
    }
  }, [latestOrder]);

  const isBikePatokanLockedByDriver = Boolean(
    latestOrder &&
      latestOrder.serviceType === 'BIKE' &&
      !isHistoryOrderStatus(latestOrder.status) &&
      (isActiveOrderStatus(latestOrder.status) || Boolean(latestOrder.driverUid?.trim()))
  );

  // Flush offline queue patokan saat internet kembali online
  useEffect(() => {
    const flushPatokanOfflineQueue = async () => {
      if (!navigator.onLine || !firebaseUser || !onSaveOrderPatokan) return;
      let queue: Array<{
        orderId?: string;
        fieldKey: PatokanFieldKey;
        value: string;
        savedAtMs: number;
      }> = [];
      try {
        const raw = localStorage.getItem(PATOKAN_OFFLINE_QUEUE_KEY);
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed) || parsed.length === 0) return;
        queue = parsed;
      } catch {
        return;
      }

      const remaining = [];
      for (const item of queue) {
        const targetOrderId =
          item.orderId ||
          (latestOrder &&
          isWaitingOrderStatus(latestOrder.status) &&
          !latestOrder.driverUid
            ? latestOrder.id
            : undefined);
        if (!targetOrderId) {
          remaining.push(item);
          continue;
        }
        try {
          await onSaveOrderPatokan(targetOrderId, item.fieldKey, item.value);
          setPatokanFeedbackByField((prev) => ({
            ...prev,
            [item.fieldKey]: {
              type: 'success',
              text: '✓ Patokan offline berhasil disinkronkan ke Driver!',
            },
          }));
        } catch (err) {
          const msg = err instanceof Error ? err.message : '';
          if (
            msg === 'ORDER_ALREADY_ACCEPTED_LOCKED' ||
            msg === 'ORDER_NOT_FOUND'
          ) {
            // Stop retrying permanently locked or removed order
          } else {
            remaining.push(item);
          }
        }
      }

      try {
        if (remaining.length === 0) {
          localStorage.removeItem(PATOKAN_OFFLINE_QUEUE_KEY);
        } else {
          localStorage.setItem(PATOKAN_OFFLINE_QUEUE_KEY, JSON.stringify(remaining));
        }
      } catch {
        // Ignore storage error
      }
    };

    void flushPatokanOfflineQueue();
    const onOnline = () => void flushPatokanOfflineQueue();
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [firebaseUser, latestOrder, onSaveOrderPatokan]);

  const setPatokanFieldValue = (fieldKey: PatokanFieldKey, nextRaw: string) => {
    const clean = sanitizePatokanInput(nextRaw, PATOKAN_MAX_LENGTH);
    if (fieldKey === 'patokanJemputBike') {
      setPatokanJemputBike(clean);
    } else if (fieldKey === 'patokanTujuanBike') {
      setPatokanTujuanBike(clean);
    }
    setPatokanFeedbackByField((prev) => {
      if (!prev[fieldKey]) return prev;
      const next = { ...prev };
      delete next[fieldKey];
      return next;
    });
  };

  const getPatokanFieldValue = (fieldKey: PatokanFieldKey): string => {
    if (fieldKey === 'patokanJemputBike') return patokanJemputBike;
    return patokanTujuanBike;
  };

  const handleAppendPatokanChip = (fieldKey: PatokanFieldKey, chipText: string) => {
    if (isBikePatokanLockedByDriver) return;

    const current = getPatokanFieldValue(fieldKey).trim();
    if (current.toLowerCase().includes(chipText.toLowerCase())) {
      return;
    }
    const separator = !current
      ? ''
      : /[,.\n]$/.test(current)
        ? ' '
        : ', ';
    const combined = `${current}${separator}${chipText}`;
    setPatokanFieldValue(fieldKey, combined.slice(0, PATOKAN_MAX_LENGTH));
  };

  const handleSavePatokanField = async (fieldKey: PatokanFieldKey) => {
    if (patokanSavingField) return;
    if (isBikePatokanLockedByDriver) {
      setPatokanFeedbackByField((prev) => ({
        ...prev,
        [fieldKey]: {
          type: 'error',
          text: 'Patokan terkunci otomatis karena order sudah diterima driver.',
        },
      }));
      return;
    }

    const rawVal = getPatokanFieldValue(fieldKey);
    const cleanVal = sanitizePatokanForSave(rawVal, PATOKAN_MAX_LENGTH);
    if (!cleanVal) {
      setPatokanFeedbackByField((prev) => ({
        ...prev,
        [fieldKey]: {
          type: 'error',
          text: 'Isi patokan dulu bro, biar driver tidak nyasar',
        },
      }));
      return;
    }

    // Simpan ke state + localStorage segera agar teks tidak pernah hilang
    setPatokanFieldValue(fieldKey, cleanVal);

    const targetWaitingOrderId =
      latestOrder &&
      latestOrder.serviceType === 'BIKE' &&
      isWaitingOrderStatus(latestOrder.status) &&
      !latestOrder.driverUid
        ? latestOrder.id
        : null;

    if (!navigator.onLine) {
      try {
        const existing = JSON.parse(
          localStorage.getItem(PATOKAN_OFFLINE_QUEUE_KEY) || '[]'
        );
        const q = Array.isArray(existing) ? existing : [];
        const filtered = q.filter(
          (item: { fieldKey?: string }) => item?.fieldKey !== fieldKey
        );
        filtered.push({
          orderId: targetWaitingOrderId || undefined,
          fieldKey,
          value: cleanVal,
          savedAtMs: Date.now(),
        });
        localStorage.setItem(PATOKAN_OFFLINE_QUEUE_KEY, JSON.stringify(filtered));
      } catch {
        // Ignore storage error
      }
      setPatokanFeedbackByField((prev) => ({
        ...prev,
        [fieldKey]: {
          type: 'success',
          text: 'Sedang offline — patokan tersimpan di HP & otomatis dikirim ke Driver saat internet kembali.',
        },
      }));
      return;
    }

    if (targetWaitingOrderId && onSaveOrderPatokan) {
      setPatokanSavingField(fieldKey);
      try {
        await onSaveOrderPatokan(targetWaitingOrderId, fieldKey, cleanVal);
        setPatokanFeedbackByField((prev) => ({
          ...prev,
          [fieldKey]: {
            type: 'success',
            text: '✓ Patokan tersimpan & dikirim real-time ke Driver!',
          },
        }));
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (msg === 'ORDER_ALREADY_ACCEPTED_LOCKED') {
          setPatokanFeedbackByField((prev) => ({
            ...prev,
            [fieldKey]: {
              type: 'error',
              text: 'Order baru saja diterima driver — patokan terkunci otomatis.',
            },
          }));
        } else {
          setPatokanFeedbackByField((prev) => ({
            ...prev,
            [fieldKey]: {
              type: 'error',
              text: 'Gagal simpan patokan, coba lagi',
            },
          }));
        }
      } finally {
        setPatokanSavingField(null);
      }
      return;
    }

    // Order belum dibuat: tersimpan aman di localStorage dan otomatis terkirim saat PESAN SEKARANG / SIMPAN PESANAN
    setPatokanFeedbackByField((prev) => ({
      ...prev,
      [fieldKey]: {
        type: 'success',
        text: '✓ Patokan tersimpan & otomatis dibaca Driver saat order dibuat!',
      },
    }));
  };

  const ordersWithDriver = orders.filter((o) =>
    Boolean((o.driverUid && o.driverUid.trim()) || (o.driverName && o.driverName.trim()))
  );
  const selectedReportOrder =
    orders.find((o) => o.id === selectedReportOrderId) ||
    (latestOrder && (latestOrder.driverName || latestOrder.driverUid)
      ? latestOrder
      : null) ||
    ordersWithDriver[0] ||
    latestOrder ||
    null;

  useEffect(() => {
    if (selectedReportOrder) {
      setReportCustomerName((prev) =>
        prev.trim()
          ? prev
          : selectedReportOrder.customerName ||
            firebaseUser?.displayName ||
            customerName ||
            ''
      );
      setReportDriverName(selectedReportOrder.driverName || '');
      setReportOrderCode(selectedReportOrder.orderCode || '');
    } else if (firebaseUser?.displayName) {
      setReportCustomerName((prev) =>
        prev.trim() ? prev : firebaseUser.displayName || ''
      );
    }
  }, [selectedReportOrder, firebaseUser?.displayName, customerName]);

  const nearestPolresUrl = buildNearestPolresMapsUrl(userCoords);
  const effectiveReportCustomerName =
    reportCustomerName.trim() ||
    selectedReportOrder?.customerName ||
    firebaseUser?.displayName ||
    customerName.trim() ||
    'Customer MUBA.JEK';
  const effectiveReportDriverName =
    reportDriverName.trim() || selectedReportOrder?.driverName || '';
  const effectiveReportOrderCode =
    reportOrderCode.trim() || selectedReportOrder?.orderCode || '-';
  const effectiveReportContent =
    reportContent.trim() ||
    'Customer melaporkan pelanggaran keamanan / layanan oleh driver.';

  const adminWhatsAppReportUrl = buildAdminWhatsAppReportUrl(
    ADMIN_REPORT_WHATSAPP_NUMBER,
    {
      customerName: effectiveReportCustomerName,
      driverName: effectiveReportDriverName || 'Driver MUBA.JEK',
      orderCode: effectiveReportOrderCode,
      reportContent: effectiveReportContent,
    }
  );

  const handleReportDriverClick = async (
    e: React.MouseEvent<HTMLAnchorElement>
  ) => {
    setReportFeedback(null);
    if (!effectiveReportDriverName) {
      e.preventDefault();
      setReportFeedback({
        type: 'error',
        text: 'Masukkan nama driver yang ingin dilaporkan terlebih dahulu sebelum mengirim laporan.',
      });
      return;
    }

    if (!onReportDriver) return;
    setReportSending(true);
    try {
      const saved = await onReportDriver({
        customerName: effectiveReportCustomerName,
        driverUid: selectedReportOrder?.driverUid || '',
        driverName: effectiveReportDriverName,
        driverPhone: selectedReportOrder?.driverPhone || '',
        orderId: selectedReportOrder?.id || '',
        orderCode: effectiveReportOrderCode,
        reportContent: effectiveReportContent,
      });
      if (saved) {
        setReportFeedback({
          type: 'success',
          text: `Laporan ke Admin (${ADMIN_REPORT_WHATSAPP_NUMBER}) berhasil dicatat di sistem & WhatsApp terbuka otomatis.`,
        });
      } else {
        setReportFeedback({
          type: 'error',
          text: 'WhatsApp terbuka, namun akun Google belum terhubung sehingga laporan belum masuk ke daftar Admin.',
        });
      }
    } catch {
      setReportFeedback({
        type: 'error',
        text: 'WhatsApp terbuka, namun gagal menyimpan salinan laporan ke server.',
      });
    } finally {
      setReportSending(false);
    }
  };

  const applyAutomaticDistanceKm = (
    nextKmRaw: number,
    source: DistanceMeasurementSource,
    proof?: string,
    durationSec?: number | null
  ) => {
    const nextKm = Math.max(0.1, Math.round(nextKmRaw * 10) / 10);
    setDistanceSource(source);
    setDistanceProof(proof || '');
    setCalculatedKm(nextKm);
    if (durationSec !== undefined) {
      setRouteDurationSeconds(durationSec);
    }
    setCalcFeedback('');
  };

  // Automatic server-side OpenStreetMap OSRM + Haversine route measurement & Pengaman Nasional Indonesia
  useEffect(() => {
    if (!pickupCoords || !destinationCoords) {
      setMeasuringDistance(false);
      setDistanceProof('');
      setRouteDurationSeconds(null);
      const anyOutside =
        (pickupCoords && !isWithinIndonesia(pickupCoords.lat, pickupCoords.lng)) ||
        (destinationCoords &&
          !isWithinIndonesia(destinationCoords.lat, destinationCoords.lng));
      setRouteOutOfRangeMessage(anyOutside ? OUT_OF_RANGE_MESSAGE : '');
      return;
    }

    if (
      !isWithinIndonesia(pickupCoords.lat, pickupCoords.lng) ||
      !isWithinIndonesia(destinationCoords.lat, destinationCoords.lng)
    ) {
      setMeasuringDistance(false);
      setDistanceProof('');
      setRouteDurationSeconds(null);
      setRouteOutOfRangeMessage(OUT_OF_RANGE_MESSAGE);
      return;
    }

    let cancelled = false;
    const haversineKm = calculateCoordsDistanceKm(pickupCoords, destinationCoords);
    setRouteDurationSeconds(null);
    if (haversineKm > MAX_ROUTE_DISTANCE_KM) {
      setRouteOutOfRangeMessage(OUT_OF_RANGE_MESSAGE);
      setDistanceProof('');
    } else {
      setRouteOutOfRangeMessage('');
    }
    applyAutomaticDistanceKm(haversineKm, 'haversine_gps', '', null);

    // When Google Maps backup is active, GoogleRouteController computes distance via Route.computeRoutes()
    if (activeMapProvider === 'Google') {
      setMeasuringDistance(true);
      return () => {
        cancelled = true;
      };
    }

    setMeasuringDistance(true);

    fetch('/api/maps/measure-distance', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pickupLat: pickupCoords.lat,
        pickupLng: pickupCoords.lng,
        destLat: destinationCoords.lat,
        destLng: destinationCoords.lng,
      }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: {
            outOfRange?: boolean;
            fareError?: boolean;
            reason?: string;
            distanceKm?: number | null;
            durationSeconds?: number | null;
            measurementSource?: DistanceMeasurementSource;
            distanceProof?: string;
          } | null
        ) => {
          if (cancelled || !data) return;
          if (
            data.outOfRange ||
            data.fareError ||
            (typeof data.distanceKm === 'number' &&
              data.distanceKm > MAX_ROUTE_DISTANCE_KM) ||
            (typeof data.durationSeconds === 'number' &&
              data.durationSeconds > MAX_ROUTE_DURATION_SECONDS)
          ) {
            setRouteOutOfRangeMessage(data.reason || OUT_OF_RANGE_MESSAGE);
            setDistanceProof('');
            if (typeof data.distanceKm === 'number') {
              setCalculatedKm(Math.max(0.1, Math.round(data.distanceKm * 10) / 10));
            }
            if (typeof data.durationSeconds === 'number') {
              setRouteDurationSeconds(data.durationSeconds);
            }
            return;
          }
          if (typeof data.distanceKm !== 'number') return;
          setRouteOutOfRangeMessage('');
          applyAutomaticDistanceKm(
            data.distanceKm,
            data.measurementSource === 'osrm_openstreetmap'
              ? 'osrm_openstreetmap'
              : data.measurementSource === 'google_distance_matrix'
                ? 'google_distance_matrix'
                : 'haversine_gps',
            data.distanceProof || '',
            typeof data.durationSeconds === 'number' ? data.durationSeconds : null
          );
        }
      )
      .catch(() => {
        // Keep Haversine GPS distance cleanly on network hiccup
      })
      .finally(() => {
        if (!cancelled) setMeasuringDistance(false);
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickupCoords, destinationCoords, activeMapProvider]);

  const handleUseGpsClick = () => {
    hasAutoFilledRef.current = false;
    onRequestGps();
    if (userCoords && autoPickupAddress) {
      setPickupAddress(autoPickupAddress);
      setPickupCoords(userCoords);
    }
  };

  // Fallback GPS coordinate lock for Pickup or Destination when address is not in OpenStreetMap (BIKE, DELIVERY)
  const handleApplyPhoneGpsToField = (target: 'pickup' | 'destination') => {
    const applyCoords = (coords: LatLngPoint) => {
      if (!isWithinIndonesia(coords.lat, coords.lng)) {
        const setter =
          target === 'pickup' ? setPickupGeocodeNotice : setDestGeocodeNotice;
        setter(OUT_OF_RANGE_MESSAGE);
        return;
      }
      const coordLabel = `Titik GPS (${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)})`;
      const hadExistingAddress =
        target === 'pickup'
          ? Boolean(pickupAddress.trim())
          : Boolean(destinationAddress.trim());

      if (target === 'pickup') {
        const nextLabel = pickupAddress.trim() || coordLabel;
        lastResolvedPickupTextRef.current = nextLabel;
        setPickupAddress(nextLabel);
        setPickupCoords(coords);
        setPickupGeocodeNotice('');
      } else {
        const nextLabel = destinationAddress.trim() || coordLabel;
        lastResolvedDestTextRef.current = nextLabel;
        setDestinationAddress(nextLabel);
        setDestinationCoords(coords);
        setDestGeocodeNotice('');
      }
      setFormError('');

      if (!hadExistingAddress) {
        const providerParam = activeMapProvider === 'Google' ? 'google' : 'osm';
        void fetch(
          `/api/maps/reverse-geocode?lat=${encodeURIComponent(coords.lat)}&lng=${encodeURIComponent(coords.lng)}&provider=${providerParam}`
        )
          .then((res) => (res.ok ? res.json() : null))
          .then(
            (
              data: {
                address?: string;
                outOfRange?: boolean;
                quotaExceeded?: boolean;
              } | null
            ) => {
              if (data?.quotaExceeded && activeMapProvider === 'Google') {
                window.dispatchEvent(
                  new CustomEvent('gmp-quota-exceeded', {
                    detail: { message: 'Kuota Google Geocoding tercapai.' },
                  })
                );
              }
              const resolvedText =
                data && !data.outOfRange ? data.address?.trim() : '';
              if (!resolvedText) return;
              if (target === 'pickup') {
                if (lastResolvedPickupTextRef.current === coordLabel) {
                  lastResolvedPickupTextRef.current = resolvedText;
                  setPickupAddress(resolvedText);
                }
              } else {
                if (lastResolvedDestTextRef.current === coordLabel) {
                  lastResolvedDestTextRef.current = resolvedText;
                  setDestinationAddress(resolvedText);
                }
              }
            }
          )
          .catch(() => {
            // Keep GPS label cleanly
          });
      }
    };

    if (!navigator.geolocation) {
      if (userCoords) {
        applyCoords(userCoords);
      } else {
        onRequestGps();
      }
      return;
    }

    setGpsFieldBusy(target);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsFieldBusy(null);
        applyCoords({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        });
      },
      () => {
        setGpsFieldBusy(null);
        if (userCoords) {
          applyCoords(userCoords);
        } else {
          const setter =
            target === 'pickup' ? setPickupGeocodeNotice : setDestGeocodeNotice;
          setter(
            'GPS HP belum aktif. Nyalakan GPS atau pilih titik langsung di peta OpenStreetMap.'
          );
        }
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 5000 }
    );
  };

  const resolveAddressCoordinates = async (
    target: 'pickup' | 'destination',
    rawAddressText: string,
    force = false
  ): Promise<LatLngPoint | undefined> => {
    const trimmed = rawAddressText.trim();
    const isPickup = target === 'pickup';
    const currentCoords = isPickup ? pickupCoords : destinationCoords;
    const lastTextRef = isPickup
      ? lastResolvedPickupTextRef
      : lastResolvedDestTextRef;
    const inflightRef = isPickup
      ? pickupResolveInflightRef
      : destResolveInflightRef;
    const setResolving = isPickup ? setResolvingPickup : setResolvingDest;
    const setCoords = isPickup ? setPickupCoords : setDestinationCoords;
    const setNotice = isPickup ? setPickupGeocodeNotice : setDestGeocodeNotice;

    if (!trimmed) {
      setNotice('');
      return undefined;
    }

    if (!force && currentCoords && lastTextRef.current === trimmed) {
      return currentCoords;
    }

    if (inflightRef.current && lastTextRef.current === trimmed) {
      return inflightRef.current;
    }

    // 1. Direct coordinate string support e.g. "-2.8886, 103.8414" (Tolak di luar Indonesia)
    const coordMatch = trimmed.match(
      /^(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)$/
    );
    if (coordMatch) {
      const lat = Number(coordMatch[1]);
      const lng = Number(coordMatch[2]);
      if (isWithinIndonesia(lat, lng)) {
        const pt = { lat, lng };
        lastTextRef.current = trimmed;
        setCoords(pt);
        setNotice('');
        return pt;
      }
      setCoords(undefined);
      setNotice(OUT_OF_RANGE_MESSAGE);
      return undefined;
    }

    // 2. Exact match in active city landmarks
    const lower = trimmed.toLowerCase();
    const exactLandmark = activeLandmarks.find(
      (loc) => loc.name.toLowerCase() === lower
    );
    if (exactLandmark && isWithinIndonesia(exactLandmark.lat, exactLandmark.lng)) {
      const pt = { lat: exactLandmark.lat, lng: exactLandmark.lng };
      lastTextRef.current = trimmed;
      setCoords(pt);
      setNotice('');
      return pt;
    }

    if (trimmed.length < 3) {
      setNotice('Ketik minimal 3 huruf agar alamat bisa dicari otomatis.');
      return undefined;
    }

    lastTextRef.current = trimmed;
    setNotice('');
    setResolving(true);

    const runResolve = async (): Promise<LatLngPoint | undefined> => {
      try {
        // Bias hanya memakai lokasi HP user jika di dalam Indonesia (tanpa kunci Sekayu)
        const biasPoint =
          userCoords && isWithinIndonesia(userCoords.lat, userCoords.lng)
            ? userCoords
            : undefined;
        const explicitCityHint =
          selectedCityId !== 'sekayu' ? resolvedCityName : undefined;

        const res = await fetch('/api/maps/resolve-address', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            address: trimmed,
            cityName: explicitCityHint,
            biasLat: biasPoint?.lat,
            biasLng: biasPoint?.lng,
            provider: activeMapProvider === 'Google' ? 'google' : 'osm',
          }),
        });

        const data = (await res.json().catch(() => ({}))) as {
          found?: boolean;
          outOfRange?: boolean;
          quotaExceeded?: boolean;
          error?: string;
          lat?: number;
          lng?: number;
        };

        if (data.quotaExceeded && activeMapProvider === 'Google') {
          window.dispatchEvent(
            new CustomEvent('gmp-quota-exceeded', {
              detail: { message: 'Kuota pencarian Google Maps tercapai.' },
            })
          );
        }

        if (data.outOfRange) {
          setCoords(undefined);
          setNotice(OUT_OF_RANGE_MESSAGE);
          return undefined;
        }

        if (
          res.ok &&
          data.found &&
          typeof data.lat === 'number' &&
          typeof data.lng === 'number' &&
          isWithinIndonesia(data.lat, data.lng)
        ) {
          const pt = { lat: data.lat, lng: data.lng };
          setCoords(pt);
          setNotice('');
          setFormError('');
          return pt;
        }

        // 3. Fuzzy landmark match fallback if user picked that city or has no GPS bias
        const fuzzyLandmark =
          lower.length >= 4 && (!biasPoint || selectedCityId !== 'sekayu')
            ? activeLandmarks.find(
                (loc) =>
                  loc.name.toLowerCase().includes(lower) ||
                  lower.includes(loc.name.toLowerCase())
              )
            : undefined;
        if (fuzzyLandmark && isWithinIndonesia(fuzzyLandmark.lat, fuzzyLandmark.lng)) {
          const pt = { lat: fuzzyLandmark.lat, lng: fuzzyLandmark.lng };
          setCoords(pt);
          setNotice('');
          setFormError('');
          return pt;
        }

        // 4. Client-side OpenStreetMap Nominatim direct fallback (countrycodes=id + 50 KM viewbox + nearest sort)
        try {
          const fullQuery =
            explicitCityHint && !lower.includes(explicitCityHint.toLowerCase())
              ? `${trimmed}, ${explicitCityHint}, Indonesia`
              : lower.includes('indonesia')
                ? trimmed
                : `${trimmed}, Indonesia`;
          const nomUrl = new URL('https://nominatim.openstreetmap.org/search');
          nomUrl.searchParams.set('format', 'json');
          nomUrl.searchParams.set('limit', '8');
          nomUrl.searchParams.set('countrycodes', 'id');
          nomUrl.searchParams.set('accept-language', 'id');
          nomUrl.searchParams.set('q', fullQuery);
          if (biasPoint) {
            const dLat = 50 / 111.32;
            const dLng =
              50 / (111.32 * Math.max(0.2, Math.cos((biasPoint.lat * Math.PI) / 180)));
            const minLng = Math.max(INDONESIA_BOUNDS.minLng, biasPoint.lng - dLng);
            const maxLng = Math.min(INDONESIA_BOUNDS.maxLng, biasPoint.lng + dLng);
            const minLat = Math.max(INDONESIA_BOUNDS.minLat, biasPoint.lat - dLat);
            const maxLat = Math.min(INDONESIA_BOUNDS.maxLat, biasPoint.lat + dLat);
            nomUrl.searchParams.set(
              'viewbox',
              `${minLng.toFixed(6)},${maxLat.toFixed(6)},${maxLng.toFixed(6)},${minLat.toFixed(6)}`
            );
          }
          const nomRes = await fetch(nomUrl.toString());
          if (nomRes.ok) {
            const rows = (await nomRes.json()) as Array<{
              lat?: string;
              lon?: string;
            }>;
            const validHits = (rows || [])
              .map((r) => {
                const lat = Number(r?.lat);
                const lng = Number(r?.lon);
                if (!isWithinIndonesia(lat, lng)) return null;
                return {
                  lat,
                  lng,
                  dist: biasPoint
                    ? calculateHaversineDistanceKm(biasPoint, { lat, lng })
                    : 0,
                };
              })
              .filter((v): v is NonNullable<typeof v> => v !== null)
              .sort((a, b) => (biasPoint ? a.dist - b.dist : 0));

            if (validHits.length > 0) {
              const nomPoint = { lat: validHits[0].lat, lng: validHits[0].lng };
              setCoords(nomPoint);
              setNotice('');
              setFormError('');
              return nomPoint;
            }
          }
        } catch {
          // Ignore direct Nominatim error and show helpful notice
        }

        setNotice(
          `Alamat "${trimmed}" belum ditemukan di ${
            activeMapProvider === 'Google' ? 'Google Maps' : 'OpenStreetMap'
          }. Ketuk "Pilih Titik di Peta" atau gunakan koordinat GPS HP.`
        );
        return undefined;
      } catch {
        setNotice(
          'Gagal mencari koordinat alamat. Periksa koneksi atau gunakan "Pilih Titik di Peta" / GPS HP.'
        );
        return undefined;
      } finally {
        setResolving(false);
        inflightRef.current = null;
      }
    };

    const promise = runResolve();
    inflightRef.current = promise;
    return promise;
  };

  // Gentle debounce auto-geocode if user finishes typing manually and pauses without blurring yet
  useEffect(() => {
    const trimmed = pickupAddress.trim();
    if (
      trimmed.length < 5 ||
      pickupCoords ||
      lastResolvedPickupTextRef.current === trimmed
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      void resolveAddressCoordinates('pickup', trimmed);
    }, 950);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickupAddress, pickupCoords, resolvedCityName]);

  useEffect(() => {
    const trimmed = destinationAddress.trim();
    if (
      trimmed.length < 5 ||
      destinationCoords ||
      lastResolvedDestTextRef.current === trimmed
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      void resolveAddressCoordinates('destination', trimmed);
    }, 950);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [destinationAddress, destinationCoords, resolvedCityName]);

  const triggerReverseGeocodeForTarget = (
    target: 'pickup' | 'destination',
    coords: LatLngPoint,
    markerText: string
  ) => {
    const providerParam = activeMapProvider === 'Google' ? 'google' : 'osm';
    fetch(
      `/api/maps/reverse-geocode?lat=${encodeURIComponent(coords.lat)}&lng=${encodeURIComponent(coords.lng)}&provider=${providerParam}`
    )
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: {
            address?: string;
            outOfRange?: boolean;
            quotaExceeded?: boolean;
          } | null
        ) => {
          if (data?.quotaExceeded && activeMapProvider === 'Google') {
            window.dispatchEvent(
              new CustomEvent('gmp-quota-exceeded', {
                detail: { message: 'Kuota Google Geocoding tercapai.' },
              })
            );
          }
          const resolvedText =
            data && !data.outOfRange ? data.address?.trim() : '';
          if (!resolvedText) return;
          if (target === 'pickup') {
            if (lastResolvedPickupTextRef.current === markerText) {
              lastResolvedPickupTextRef.current = resolvedText;
              setPickupAddress(resolvedText);
            }
          } else {
            if (lastResolvedDestTextRef.current === markerText) {
              lastResolvedDestTextRef.current = resolvedText;
              setDestinationAddress(resolvedText);
            }
          }
        }
      )
      .catch(() => {
        // Keep coordinate label cleanly
      });
  };

  const handleLocationPickedFromMaps = (address: string, coords: LatLngPoint) => {
    const target = mapPickerMode;
    const cleanAddr = address.trim();
    const isCoordOnly =
      /^(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)$/.test(cleanAddr);

    if (target === 'pickup') {
      lastResolvedPickupTextRef.current = cleanAddr;
      setPickupAddress(address);
      setPickupCoords(coords);
      setPickupGeocodeNotice('');
      if (isCoordOnly) {
        triggerReverseGeocodeForTarget('pickup', coords, cleanAddr);
      }
    } else if (target === 'destination') {
      lastResolvedDestTextRef.current = cleanAddr;
      setDestinationAddress(address);
      setDestinationCoords(coords);
      setDestGeocodeNotice('');
      if (isCoordOnly) {
        triggerReverseGeocodeForTarget('destination', coords, cleanAddr);
      }
    }
    setFormError('');
  };

  const handleInlineMapPickPoint = (
    target: 'pickup' | 'destination',
    coords: LatLngPoint
  ) => {
    if (!isWithinIndonesia(coords.lat, coords.lng)) {
      const setter =
        target === 'pickup' ? setPickupGeocodeNotice : setDestGeocodeNotice;
      setter(OUT_OF_RANGE_MESSAGE);
      return;
    }
    const coordLabel = `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}`;
    if (target === 'pickup') {
      lastResolvedPickupTextRef.current = coordLabel;
      setPickupAddress(coordLabel);
      setPickupCoords(coords);
      setPickupGeocodeNotice('');
    } else {
      lastResolvedDestTextRef.current = coordLabel;
      setDestinationAddress(coordLabel);
      setDestinationCoords(coords);
      setDestGeocodeNotice('');
    }
    setFormError('');

    triggerReverseGeocodeForTarget(target, coords, coordLabel);
  };

  const handleInlinePlacePicked = (
    target: 'pickup' | 'destination',
    coords: LatLngPoint,
    address: string
  ) => {
    if (!isWithinIndonesia(coords.lat, coords.lng)) {
      const setter =
        target === 'pickup' ? setPickupGeocodeNotice : setDestGeocodeNotice;
      setter(OUT_OF_RANGE_MESSAGE);
      return;
    }
    const cleanAddr =
      address.trim() || `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}`;
    if (target === 'pickup') {
      lastResolvedPickupTextRef.current = cleanAddr;
      setPickupAddress(cleanAddr);
      setPickupCoords(coords);
      setPickupGeocodeNotice('');
    } else {
      lastResolvedDestTextRef.current = cleanAddr;
      setDestinationAddress(cleanAddr);
      setDestinationCoords(coords);
      setDestGeocodeNotice('');
    }
    setFormError('');
  };

  const handleGoogleRouteComputed = (result: GoogleRouteResult) => {
    setMeasuringDistance(false);
    if (result.outOfRange) {
      setRouteOutOfRangeMessage(result.errorMessage || OUT_OF_RANGE_MESSAGE);
      setDistanceProof('');
      return;
    }
    if (result.distanceKm > 0) {
      setRouteOutOfRangeMessage('');
      applyAutomaticDistanceKm(
        result.distanceKm,
        'google_routes',
        `google_routes:${Date.now()}`,
        result.durationSeconds
      );
    }
  };

  const handleOrderSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submittingOrder) return;

    if (!customerName.trim()) {
      setFormError('Nama penumpang wajib diisi.');
      return;
    }
    if (!pickupAddress.trim()) {
      setFormError('Alamat jemput wajib diisi.');
      return;
    }
    if (!destinationAddress.trim()) {
      setFormError('Alamat tujuan wajib diisi.');
      return;
    }

    setFormError('');
    setSubmittingOrder(true);

    try {
      // Ensure manually typed addresses are resolved immediately even if user clicked PESAN SEKARANG straight away
      const [resolvedPickup, resolvedDest] = await Promise.all([
        pickupCoords
          ? Promise.resolve(pickupCoords)
          : resolveAddressCoordinates('pickup', pickupAddress, true),
        destinationCoords
          ? Promise.resolve(destinationCoords)
          : resolveAddressCoordinates('destination', destinationAddress, true),
      ]);

      if (!resolvedPickup || !resolvedDest) {
        setFormError(
          'Alamat jemput atau tujuan belum memiliki koordinat. Gunakan tombol "Pilih Titik di Peta" atau tombol "Pakai GPS".'
        );
        return;
      }

      if (
        !isWithinIndonesia(resolvedPickup.lat, resolvedPickup.lng) ||
        !isWithinIndonesia(resolvedDest.lat, resolvedDest.lng)
      ) {
        setRouteOutOfRangeMessage(OUT_OF_RANGE_MESSAGE);
        setFormError(OUT_OF_RANGE_MESSAGE);
        return;
      }

      if (isRouteOutOfRange) {
        setFormError(OUT_OF_RANGE_MESSAGE);
        return;
      }

      // Preserve already-measured KM when proof exists, or compute/measure fresh KM
      let authoritativeKm =
        pickupCoords && destinationCoords
          ? Math.max(0.1, Math.round(calculatedKm * 10) / 10)
          : Math.max(
              0.1,
              Math.round(
                calculateCoordsDistanceKm(resolvedPickup, resolvedDest) * 10
              ) / 10
            );
      let authoritativeDuration: number | null =
        pickupCoords && destinationCoords ? routeDurationSeconds : null;
      let authoritativeSource: DistanceMeasurementSource =
        pickupCoords && destinationCoords ? distanceSource : 'haversine_gps';
      let authoritativeProof =
        pickupCoords && destinationCoords ? distanceProof : '';

      const hasValidGoogleRoute =
        activeMapProvider === 'Google' &&
        Boolean(pickupCoords && destinationCoords) &&
        authoritativeSource === 'google_routes';

      if (
        !hasValidGoogleRoute &&
        (!pickupCoords || !destinationCoords || !authoritativeProof)
      ) {
        try {
          const dmRes = await fetch('/api/maps/measure-distance', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              pickupLat: resolvedPickup.lat,
              pickupLng: resolvedPickup.lng,
              destLat: resolvedDest.lat,
              destLng: resolvedDest.lng,
            }),
          });
          const dmData = (await dmRes.json().catch(() => ({}))) as {
            outOfRange?: boolean;
            fareError?: boolean;
            reason?: string;
            distanceKm?: number | null;
            durationSeconds?: number | null;
            measurementSource?: DistanceMeasurementSource;
            distanceProof?: string;
          };
          if (dmData.outOfRange || dmData.fareError) {
            const msg = dmData.reason || OUT_OF_RANGE_MESSAGE;
            setRouteOutOfRangeMessage(msg);
            setFormError(msg);
            return;
          }
          if (dmRes.ok && typeof dmData.distanceKm === 'number') {
            authoritativeKm = Math.max(
              0.1,
              Math.round(dmData.distanceKm * 10) / 10
            );
            authoritativeDuration =
              typeof dmData.durationSeconds === 'number'
                ? dmData.durationSeconds
                : null;
            authoritativeSource =
              dmData.measurementSource === 'osrm_openstreetmap'
                ? 'osrm_openstreetmap'
                : dmData.measurementSource === 'google_distance_matrix'
                  ? 'google_distance_matrix'
                  : 'haversine_gps';
            authoritativeProof = dmData.distanceProof || '';
          }
        } catch {
          // Keep freshly computed Haversine KM cleanly
        }
      }

      if (
        authoritativeKm > MAX_ROUTE_DISTANCE_KM ||
        (authoritativeDuration !== null &&
          authoritativeDuration > MAX_ROUTE_DURATION_SECONDS)
      ) {
        setRouteOutOfRangeMessage(OUT_OF_RANGE_MESSAGE);
        setFormError(OUT_OF_RANGE_MESSAGE);
        return;
      }

      const authoritativeFare = calculateFare(authoritativeKm);
      if (!isFareWithinAutomaticCap(authoritativeKm, authoritativeFare)) {
        setFormError(
          'Error: Hitungan ongkos melebihi batas maksimal jarak. Order ditolak.'
        );
        return;
      }

      if (!isSignedIn) {
        await onSignInGoogle();
      }

      const created = await onCreateOrder({
        serviceType,
        cityName: resolvedCityName,
        customerName: customerName.trim(),
        customerPhone: '',
        pickupAddress: pickupAddress.trim(),
        destinationAddress: destinationAddress.trim(),
        destAddress: destinationAddress.trim(),
        pickupCoords: resolvedPickup,
        destinationCoords: resolvedDest,
        customerCoords: userCoords || resolvedPickup,
        distanceKm: authoritativeKm,
        distanceSource: authoritativeSource,
        mapyangdipakai: activeMapProvider,
        mapProvider: activeMapProvider,
        distanceProof: authoritativeProof,
        fareAmount: authoritativeFare,
        foodItems: [],
        foodTotalAmount: 0,
        deliveryNote: serviceType === 'DELIVERY' ? deliveryNote.trim() : undefined,
        serviceFeeAmount: 0,
        paymentProofUrl: '',
        paymentProofStatus: 'direct',
        paymentMethod: 'NO. DANA',
        ...(serviceType === 'BIKE'
          ? {
              patokanJemputBike:
                sanitizePatokanForSave(patokanJemputBike) || undefined,
              patokanTujuanBike:
                sanitizePatokanForSave(patokanTujuanBike) || undefined,
            }
          : {}),
      });

      if (!created) {
        setFormError(
          'Login Google diperlukan agar order terkirim langsung ke Driver Online melalui Firebase Firestore.'
        );
        return;
      }

      playCustomerOrderSound(serviceType);

      setCustomerName('');
      setPickupAddress(autoPickupAddress || '');
      setPickupCoords(userCoords || undefined);
      lastResolvedPickupTextRef.current = autoPickupAddress || '';
      setPickupGeocodeNotice('');
      setDestinationAddress('');
      setDestinationCoords(undefined);
      lastResolvedDestTextRef.current = '';
      setDestGeocodeNotice('');
      setDeliveryNote('');
      setCalculatedKm(1);
      setRouteDurationSeconds(null);
      setRouteOutOfRangeMessage('');
      setDistanceSource('haversine_gps');
      setDistanceProof('');
      setCalcFeedback('');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.toLowerCase().includes('permission')) {
        setFormError(
          'Izin akses Firestore ditolak untuk akun ini. Pastikan Anda sudah login Google dengan benar dan coba kirim order lagi.'
        );
      } else {
        setFormError(
          'Gagal mengirim order ke server Firebase. Periksa koneksi internet Anda dan coba lagi.'
        );
      }
    } finally {
      setSubmittingOrder(false);
    }
  };

  const safeLogoUrl = isSafeImageSrc(config.logoUrl)
    ? config.logoUrl
    : DEFAULT_LOGO_URL;

  const cashPaymentInstruction =
    serviceType === 'DELIVERY'
      ? 'Customer wajib membayar secara TUNAI melalui Driver MUBA.JEK setelah paket/barang sudah sampai ke lokasi tujuan penghantaran (bukan saat pengambilan paket).'
      : 'Penumpang wajib membayar secara TUNAI melalui Driver MUBA.JEK apabila sudah sampai di titik lokasi tujuan penumpang (bukan di titik jemput).';

  const quickPickupLandmarks = activeLandmarks.slice(0, 5);
  const quickDestLandmarks = activeLandmarks.slice(
    activeLandmarks.length > 5 ? 1 : 0,
    6
  );

  return (
    <div className="space-y-6">
      {/* Front Screen Hero Banner with Large Clear Logo & Big Share Button */}
      <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
        <div className="grid grid-cols-1 lg:grid-cols-12 items-stretch">
          <div className="lg:col-span-7 p-5 sm:p-7 flex flex-col justify-between gap-5">
            <div className="flex flex-col sm:flex-row items-center sm:items-start gap-5">
              <div className="w-36 h-36 sm:w-44 sm:h-44 rounded-full bg-white border-2 border-teal-100 shadow-md overflow-hidden shrink-0 flex items-center justify-center">
                <img
                  src={safeLogoUrl}
                  alt={`Logo Resmi ${config.appName}`}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover scale-[1.28]"
                />
              </div>

              <div className="space-y-2.5 text-center sm:text-left">
                <p className="text-xs font-bold tracking-wide text-teal-800">
                  {config.appName} · {config.regionLabel.toUpperCase()}
                </p>
                <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight leading-tight text-balance">
                  {config.heroTitle}
                </h1>
                <p className="text-sm sm:text-base text-slate-600 max-w-xl leading-relaxed">
                  {config.heroSubtitle}
                </p>
              </div>
            </div>

            <div className="pt-1 flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-3">
              <PWAInstallButton
                appName={config.appName}
                logoUrl={config.logoUrl}
                variant="customer"
              />
            </div>

            <div className="flex flex-wrap items-center justify-center sm:justify-start gap-x-4 gap-y-1 text-xs font-medium text-slate-600 pt-3 border-t border-slate-100">
              <span>BIKE · DELIVERY</span>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <span>Peta OpenStreetMap &amp; GPS Otomatis</span>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <span>Tarif 0–1 km mulai {formatRupiah(5000)}</span>
            </div>
          </div>

          <div className="lg:col-span-5 relative min-h-[180px] lg:min-h-full bg-gradient-to-br from-teal-50 via-teal-100/60 to-white">
            {!heroImgFailed ? (
              <img
                src="/src/assets/images/mubajek_sekayu_hero_1795318825342.jpg"
                alt="Ilustrasi driver MUBA.JEK melintasi jembatan sungai Musi di Sekayu"
                referrerPolicy="no-referrer"
                onError={() => setHeroImgFailed(true)}
                className="w-full h-48 sm:h-56 lg:h-full object-cover"
              />
            ) : (
              <div className="w-full h-48 lg:h-full flex flex-col items-center justify-center p-6 text-center">
                <Navigation className="w-10 h-10 text-teal-700 mb-2" />
                <p className="text-sm font-bold text-teal-900">{config.appName}</p>
                <p className="text-xs text-teal-700">{config.regionLabel}</p>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Cancel Feedback Banner */}
      {cancelFeedback && (
        <div
          className={`border rounded-2xl px-4 py-3 text-xs sm:text-sm font-bold flex items-center justify-between gap-3 ${
            cancelFeedbackIsError
              ? 'bg-rose-50 border-rose-300 text-rose-900'
              : 'bg-emerald-50 border-emerald-300 text-emerald-950'
          }`}
        >
          <span>{cancelFeedback}</span>
          <button
            type="button"
            onClick={() => {
              setCancelFeedback('');
              setCancelFeedbackIsError(false);
            }}
            className={`px-2.5 py-1 rounded-lg bg-white border text-xs font-bold shrink-0 ${
              cancelFeedbackIsError
                ? 'border-rose-200 text-rose-900 hover:bg-rose-100'
                : 'border-emerald-200 text-emerald-900 hover:bg-emerald-100'
            }`}
          >
            Tutup
          </button>
        </div>
      )}

      {/* Active Customer Order Tracker (Realtime Firebase Firestore) */}
      {latestOrder && (
        <section
          aria-live="polite"
          className={`border-2 rounded-2xl p-5 sm:p-6 space-y-4 shadow-xs ${
            isActiveOrderStatus(latestOrder.status)
              ? 'bg-emerald-50/70 border-emerald-300'
              : 'bg-teal-50/70 border-teal-200'
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-teal-800">
                Pesanan Aktif ({latestOrder.serviceType}) ·{' '}
                <span className="font-mono">{latestOrder.orderCode}</span> ·{' '}
                {latestOrder.cityName} · {formatTimeWib(latestOrder.createdAt)} WIB
              </p>
              <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 mt-1 flex items-center gap-2">
                {isWaitingOrderStatus(latestOrder.status) && (
                  <>
                    <Clock className="w-5 h-5 text-amber-600 shrink-0 animate-pulse" />
                    <span>
                      Mencari Driver {config.appName} yang Sedang Online...
                    </span>
                  </>
                )}
                {isActiveOrderStatus(latestOrder.status) && (
                  <>
                    <Bike className="w-5 h-5 text-emerald-700 shrink-0" />
                    <span>
                      Driver Diterima — {latestOrder.driverName || 'Driver MUBA.JEK'}
                    </span>
                  </>
                )}
                {latestOrder.status === 'selesai' && (
                  <>
                    <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0" />
                    <span>Perjalanan Selesai · Terima Kasih</span>
                  </>
                )}
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {!isPublicShareMode && !isDedicatedCustomerMode && (
                <button
                  type="button"
                  onClick={onGoToDriver}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-white border border-teal-300 hover:bg-teal-100/60 text-xs font-semibold text-teal-900 transition-colors whitespace-nowrap"
                >
                  Lihat di Halaman Driver
                </button>
              )}
              {onCancelOrder && !isHistoryOrderStatus(latestOrder.status) && (
                <button
                  type="button"
                  disabled={cancellingOrderId === latestOrder.id}
                  onClick={async () => {
                    setCancelFeedback('');
                    setCancelFeedbackIsError(false);
                    setCancellingOrderId(latestOrder.id);
                    try {
                      await onCancelOrder(
                        latestOrder.id,
                        'Dibatalkan oleh customer'
                      );
                      onResetLatestOrder();
                      setCancelFeedbackIsError(false);
                      setCancelFeedback(
                        `Order ${latestOrder.orderCode} berhasil dibatalkan dan tersimpan di Riwayat Pesanan Driver.`
                      );
                    } catch (err) {
                      const raw = err instanceof Error ? err.message : '';
                      let detail = raw;
                      if (raw.startsWith('{')) {
                        try {
                          const parsed = JSON.parse(raw) as { error?: string };
                          detail = parsed.error || raw;
                        } catch {
                          detail = raw;
                        }
                      }
                      setCancelFeedbackIsError(true);
                      setCancelFeedback(
                        detail
                          ? `Gagal membatalkan order ${latestOrder.orderCode}: ${detail}`
                          : `Gagal membatalkan order ${latestOrder.orderCode}. Coba ulangi beberapa detik lagi.`
                      );
                    } finally {
                      setCancellingOrderId(null);
                    }
                  }}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-xs font-extrabold text-white inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shadow-xs"
                >
                  <XCircle className="w-4 h-4" />
                  <span>
                    {cancellingOrderId === latestOrder.id
                      ? 'Membatalkan...'
                      : 'BATALKAN ORDER'}
                  </span>
                </button>
              )}
              {latestOrder.status === 'selesai' && (
                <button
                  type="button"
                  onClick={onResetLatestOrder}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-xs font-semibold text-white transition-colors whitespace-nowrap"
                >
                  Tutup Info
                </button>
              )}
            </div>
          </div>

          {/* Realtime 3-Step Status Bar */}
          <div className="grid grid-cols-3 gap-2 pt-1 text-[11px] font-bold">
            <div
              className={`rounded-xl px-3 py-2 border text-center ${
                isWaitingOrderStatus(latestOrder.status)
                  ? 'bg-amber-100 border-amber-300 text-amber-900'
                  : 'bg-white/80 border-teal-200 text-teal-800'
              }`}
            >
              1. Mencari Driver
            </div>
            <div
              className={`rounded-xl px-3 py-2 border text-center ${
                isActiveOrderStatus(latestOrder.status)
                  ? 'bg-emerald-600 border-emerald-700 text-white shadow-xs'
                  : latestOrder.status === 'selesai'
                    ? 'bg-white/80 border-emerald-200 text-emerald-800'
                    : 'bg-white/60 border-slate-200 text-slate-400'
              }`}
            >
              2. Driver Diterima
            </div>
            <div
              className={`rounded-xl px-3 py-2 border text-center ${
                latestOrder.status === 'selesai'
                  ? 'bg-emerald-600 border-emerald-700 text-white'
                  : 'bg-white/60 border-slate-200 text-slate-400'
              }`}
            >
              3. Selesai
            </div>
          </div>

          {/* Active Priority Driver & 3-Minute Auto-Rotation Info */}
          {isWaitingOrderStatus(latestOrder.status) &&
            (!activeDispatchOrder ||
              activeDispatchOrder.id !== latestOrder.id ||
              isWaitingOrderStatus(activeDispatchOrder.status)) &&
            (activeDispatchOrder?.priorityDriverName ||
              latestOrder.customerCoords) && (
              <div className="bg-white/90 border border-amber-300 rounded-xl px-4 py-3 text-xs text-slate-700 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  {activeDispatchOrder?.priorityDriverName ? (
                    <p className="font-bold text-slate-900">
                      Menawarkan ke Driver Terdekat:{' '}
                      <span className="text-teal-800">
                        {activeDispatchOrder.priorityDriverName}
                      </span>
                    </p>
                  ) : (
                    <p className="font-bold text-slate-900">
                      Menyiapkan driver online terdekat (radius maks 80 km)...
                    </p>
                  )}
                  {latestOrder.customerCoords && (
                    <p className="text-[11px] font-mono text-slate-500 mt-0.5 tabular-nums">
                      GPS Customer Tersimpan di Firebase:{' '}
                      {latestOrder.customerCoords.lat.toFixed(5)},{' '}
                      {latestOrder.customerCoords.lng.toFixed(5)}
                    </p>
                  )}
                </div>

                {activeDispatchOrder?.priorityDriverUid &&
                  activeDispatchOrder?.turnStartedAt && (() => {
                    const elapsed = Math.max(
                      0,
                      nowMs - Date.parse(activeDispatchOrder.turnStartedAt)
                    );
                    const remainingSec = Math.max(
                      0,
                      Math.ceil((180000 - elapsed) / 1000)
                    );
                    const mm = String(Math.floor(remainingSec / 60)).padStart(
                      2,
                      '0'
                    );
                    const ss = String(remainingSec % 60).padStart(2, '0');
                    return (
                      <span className="font-mono font-bold text-amber-900 bg-amber-100 border border-amber-300 px-3 py-1 rounded-lg tabular-nums shrink-0">
                        Beralih ke driver lain dlm {mm}:{ss}
                      </span>
                    );
                  })()}
              </div>
            )}

          {/* Assigned Driver Info & Contact Card (Shown Realtime Once Accepted) */}
          {(isActiveOrderStatus(latestOrder.status) ||
            latestOrder.status === 'selesai') &&
            (latestOrder.driverName || latestOrder.driverPhone) && (
              <div className="bg-white border-2 border-emerald-300 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <p className="text-[11px] font-bold text-emerald-800 uppercase tracking-wide">
                    Driver Diterima · Menjemput Pesanan Anda
                  </p>
                  <p className="text-base font-extrabold text-slate-900">
                    Nama Driver: {latestOrder.driverName || 'Driver MUBA.JEK'}
                  </p>
                  <p className="text-xs sm:text-sm font-mono font-bold text-slate-700">
                    No. HP / WA Driver:{' '}
                    {latestOrder.driverPhone || 'Nomor sedang dimuat'}
                  </p>
                </div>

                {latestOrder.driverPhone && (
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <a
                      href={`tel:${latestOrder.driverPhone.replace(/[^+\d]/g, '')}`}
                      className="min-h-[44px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs"
                    >
                      <Phone className="w-4 h-4" />
                      <span>Telepon Driver</span>
                    </a>
                    <a
                      href={`https://wa.me/${latestOrder.driverPhone
                        .replace(/\D/g, '')
                        .replace(/^0/, '62')}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[44px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs"
                    >
                      <ExternalLink className="w-4 h-4" />
                      <span>WhatsApp Driver</span>
                    </a>
                  </div>
                )}
              </div>
            )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3 border-t border-teal-200/70 text-xs text-slate-700">
            <div className="space-y-1">
              <p className="text-slate-500">
                Rute Perjalanan ({latestOrder.distanceKm} km)
              </p>
              <p className="font-semibold text-slate-900">
                {latestOrder.pickupAddress} → {latestOrder.destinationAddress}
              </p>
              <div className="flex flex-wrap gap-2 pt-0.5">
                <a
                  href={buildGoogleMapsSearchUrl(
                    latestOrder.pickupAddress,
                    latestOrder.pickupCoords
                  )}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-teal-800 hover:underline"
                >
                  <ExternalLink className="w-3 h-3" />
                  <span>Lihat Lokasi Jemput di Google Maps</span>
                </a>
              </div>
            </div>
            <div>
              <p className="text-slate-500">
                Bayar TUNAI ke Driver Saat Tiba{' '}
                {latestOrder.foodTotalAmount > 0 ? '(Makanan + Ongkos)' : '(Ongkos)'}
              </p>
              <p className="font-bold text-slate-900 tabular-nums mt-0.5">
                {formatRupiah(latestOrder.fareAmount + latestOrder.foodTotalAmount)}
              </p>
            </div>
          </div>
        </section>
      )}

      {/* Bagian Darurat & Keamanan Akun Customer */}
      <section
        aria-label="Darurat dan Keamanan Customer"
        className="bg-white border-2 border-rose-200 rounded-2xl p-5 sm:p-6 shadow-xs space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-rose-100 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-rose-600 text-white flex items-center justify-center shrink-0">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-extrabold text-slate-900">
                Darurat &amp; Keamanan Akun Customer
              </h2>
              <p className="text-xs text-slate-600">
                Akses cepat panggilan polisi 110, Polres terdekat, dan laporan driver langsung ke Admin {config.appName}.
              </p>
            </div>
          </div>
          <span className="text-[11px] font-bold text-rose-800 bg-rose-50 border border-rose-200 px-3 py-1 rounded-lg self-start sm:self-center">
            Siaga 24 Jam
          </span>
        </div>

        {/* Big Red 110 Button & Cari Polres Terdekat */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <a
            href="tel:110"
            className="min-h-[64px] px-5 py-4 rounded-2xl bg-rose-600 hover:bg-rose-700 active:scale-[0.99] text-white font-extrabold text-base sm:text-lg tracking-wide flex items-center justify-center gap-3 shadow-md shadow-rose-600/25 transition-all"
          >
            <PhoneCall className="w-6 h-6 shrink-0" />
            <span>LAPOR POLISI - TELEPON 110</span>
          </a>

          <a
            href={nearestPolresUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[64px] px-5 py-4 rounded-2xl bg-slate-900 hover:bg-slate-800 active:scale-[0.99] text-white font-extrabold text-sm sm:text-base flex items-center justify-center gap-2.5 shadow-sm transition-all"
          >
            <MapPin className="w-5 h-5 text-amber-400 shrink-0" />
            <span>Cari Polres Terdekat (Google Maps)</span>
            <ExternalLink className="w-4 h-4 opacity-80 shrink-0" />
          </a>
        </div>

        {/* Laporkan Driver ke Admin (WhatsApp Admin + Firestore Admin Queue) */}
        <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-extrabold text-slate-900">
                Laporkan Driver ke Admin ({ADMIN_REPORT_WHATSAPP_NUMBER})
              </h3>
              <p className="text-xs text-slate-600">
                Otomatis mengirim pesan WhatsApp ke Admin &amp; mencatat laporan ke menu Admin untuk penindakan blokir permanen.
              </p>
            </div>
            {ordersWithDriver.length > 1 && (
              <select
                aria-label="Pilih order yang dilaporkan"
                value={selectedReportOrder?.id || ''}
                onChange={(e) => {
                  const chosen = orders.find((o) => o.id === e.target.value);
                  setSelectedReportOrderId(e.target.value);
                  if (chosen) {
                    setReportCustomerName(
                      chosen.customerName || firebaseUser?.displayName || ''
                    );
                    setReportDriverName(chosen.driverName || '');
                    setReportOrderCode(chosen.orderCode || '');
                  }
                }}
                className="min-h-[38px] px-3 py-1.5 bg-white border border-slate-300 rounded-xl text-xs font-bold text-slate-800"
              >
                {ordersWithDriver.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.orderCode} · {o.driverName || 'Driver'}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div>
              <label
                htmlFor="report-customer-name"
                className="block text-[11px] font-semibold text-slate-700 mb-1"
              >
                Nama Customer
              </label>
              <input
                id="report-customer-name"
                type="text"
                value={reportCustomerName}
                onChange={(e) => setReportCustomerName(e.target.value)}
                placeholder="Nama Anda"
                className="w-full min-h-[40px] px-3 py-2 bg-white border border-slate-200 focus:border-teal-600 focus:outline-none rounded-xl text-xs text-slate-900"
              />
            </div>

            <div>
              <label
                htmlFor="report-driver-name"
                className="block text-[11px] font-semibold text-slate-700 mb-1"
              >
                Nama Driver yang Dilaporkan
              </label>
              <input
                id="report-driver-name"
                type="text"
                value={reportDriverName}
                onChange={(e) => setReportDriverName(e.target.value)}
                placeholder="Nama driver di order"
                className="w-full min-h-[40px] px-3 py-2 bg-white border border-slate-200 focus:border-teal-600 focus:outline-none rounded-xl text-xs text-slate-900"
              />
            </div>

            <div>
              <label
                htmlFor="report-order-code"
                className="block text-[11px] font-semibold text-slate-700 mb-1"
              >
                Nomor Order
              </label>
              <input
                id="report-order-code"
                type="text"
                value={reportOrderCode}
                onChange={(e) => setReportOrderCode(e.target.value)}
                placeholder="Contoh: MJ-1234"
                className="w-full min-h-[40px] px-3 py-2 bg-white border border-slate-200 focus:border-teal-600 focus:outline-none rounded-xl text-xs font-mono text-slate-900"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="report-content-input"
              className="block text-[11px] font-semibold text-slate-700 mb-1"
            >
              Isi Laporan Keamanan / Keluhan
            </label>
            <textarea
              id="report-content-input"
              rows={2}
              value={reportContent}
              onChange={(e) => setReportContent(e.target.value)}
              placeholder="Jelaskan kejadian atau pelanggaran driver (misal: perilaku tidak sopan, tarif tidak sesuai, atau tindakan berbahaya)..."
              className="w-full px-3 py-2 bg-white border border-slate-200 focus:border-teal-600 focus:outline-none rounded-xl text-xs text-slate-900"
            />
          </div>

          {reportFeedback && (
            <div
              role="status"
              className={`rounded-xl px-3.5 py-2.5 border text-xs font-semibold flex items-start gap-2 ${
                reportFeedback.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-rose-50 border-rose-200 text-rose-800'
              }`}
            >
              {reportFeedback.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
              )}
              <span>{reportFeedback.text}</span>
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <p className="text-[11px] text-slate-500">
              Pesan otomatis WhatsApp Admin menyertakan: Nama Customer, Nama Driver, dan Nomor Order.
            </p>
            <a
              href={adminWhatsAppReportUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={handleReportDriverClick}
              aria-disabled={reportSending}
              className="min-h-[46px] px-5 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-extrabold text-xs sm:text-sm inline-flex items-center justify-center gap-2 shadow-xs transition-colors whitespace-nowrap shrink-0"
            >
              <MessageCircle className="w-4 h-4 shrink-0" />
              <span>
                {reportSending
                  ? 'Mengirim Laporan...'
                  : 'Laporkan Driver ke Admin (WhatsApp)'}
              </span>
            </a>
          </div>
        </div>
      </section>

      {/* Main 2-Column Workspace */}
      <form
        onSubmit={handleOrderSubmit}
        className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start"
      >
        {/* Left Column: Service Picker, Indonesia Location + Maps Picker, Customer Form */}
        <div className="lg:col-span-7 space-y-6">
          {/* Service Type Selector: BIKE & DELIVERY */}
          <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 shadow-xs space-y-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Pilih Layanan MUBA.JEK
              </h2>
              <p className="text-xs text-teal-800 font-semibold mt-0.5 leading-relaxed">
                Mulai dari 0 - 1 KM Rp. 5.000, kamu sudah bisa menikmati jasa Layanan BIKE dan DELIVERY di aplikasi MUBA.JEK. Yuk pesan sekarang.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3">
              {(
                [
                  {
                    type: 'BIKE',
                    title: 'BIKE',
                    sub: 'Mulai Rp 5.000',
                    Icon: Bike,
                  },
                  {
                    type: 'DELIVERY',
                    title: 'DELIVERY',
                    sub: 'Mulai Rp 5.000',
                    Icon: Package,
                  },
                ] as {
                  type: ServiceType;
                  title: string;
                  sub: string;
                  Icon: typeof Bike;
                }[]
              ).map(({ type, title, sub, Icon }) => {
                const active = serviceType === type;
                return (
                  <button
                    key={type}
                    type="button"
                    onClick={() => setServiceType(type)}
                    className={`min-h-[78px] p-3 rounded-2xl border-2 flex flex-col items-center justify-center text-center gap-1 transition-all cursor-pointer ${
                      active
                        ? 'bg-teal-700 border-teal-700 text-white shadow-sm shadow-teal-900/15'
                        : 'bg-slate-50 border-slate-200 text-slate-800 hover:border-teal-400 hover:bg-teal-50/40'
                    }`}
                  >
                    <Icon
                      className={`w-5 h-5 ${
                        active ? 'text-white' : 'text-teal-700'
                      }`}
                    />
                    <span className="text-xs sm:text-sm font-extrabold tracking-tight whitespace-nowrap">
                      {title}
                    </span>
                    <span
                      className={`text-[10px] sm:text-[11px] font-medium tabular-nums ${
                        active ? 'text-teal-100' : 'text-slate-500'
                      }`}
                    >
                      {sub}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Customer Form + All-Indonesia City + Auto GPS & Google Maps Picker */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 shadow-xs space-y-5">
            <div className="border-b border-slate-100 pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900">
                  Form Pemesanan {serviceType}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Pilih titik di peta OpenStreetMap atau pakai GPS otomatis · Seluruh Indonesia
                </p>
              </div>
              <button
                type="button"
                onClick={handleUseGpsClick}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-teal-50 hover:bg-teal-100 text-teal-900 border border-teal-200 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
              >
                <Compass className="w-4 h-4 text-teal-700" />
                <span>Deteksi GPS Saya</span>
              </button>
            </div>

            {gpsStatus && (
              <div className="text-xs font-medium text-teal-900 bg-teal-50 border border-teal-200 rounded-xl px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                <span>{gpsStatus}</span>
                {userCoords && (
                  <span className="font-mono text-[11px] font-bold text-teal-800 tabular-nums shrink-0">
                    GPS: {userCoords.lat.toFixed(5)}, {userCoords.lng.toFixed(5)}
                  </span>
                )}
              </div>
            )}

            {/* Kota / Area Seluruh Indonesia */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5 sm:col-span-2">
                <label
                  htmlFor="city-select"
                  className="block text-sm font-semibold text-slate-800"
                >
                  Pilih Kota / Wilayah Layanan (Seluruh Indonesia)
                </label>
                <div className="relative">
                  <Globe2 className="w-4 h-4 text-teal-700 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <select
                    id="city-select"
                    value={selectedCityId}
                    onChange={(e) => setSelectedCityId(e.target.value)}
                    className="w-full min-h-[46px] pl-10 pr-4 py-2.5 bg-slate-50 border border-slate-200 focus:bg-white focus:border-teal-600 focus:outline-none rounded-xl text-sm font-semibold text-slate-900"
                  >
                    {INDONESIA_CITIES.map((city) => (
                      <option key={city.id} value={city.id}>
                        {city.name} — {city.province}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {selectedCityId === 'lainnya' && (
                <div className="space-y-1.5 sm:col-span-2">
                  <label
                    htmlFor="custom-city"
                    className="block text-sm font-semibold text-slate-800"
                  >
                    Tulis Nama Kota / Kabupaten Anda di Indonesia
                  </label>
                  <input
                    id="custom-city"
                    type="text"
                    value={customCityName}
                    onChange={(e) => setCustomCityName(e.target.value)}
                    placeholder="Contoh: Jambi, Pekanbaru, Malang, Solo, Balikpapan"
                    className="w-full min-h-[46px] px-3.5 py-2.5 bg-slate-50 border border-slate-200 focus:bg-white focus:border-teal-600 focus:outline-none rounded-xl text-sm text-slate-900"
                  />
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 gap-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="customer-name"
                  className="block text-sm font-semibold text-slate-800"
                >
                  Nama Lengkap
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="customer-name"
                    type="text"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Contoh: Budi Santoso"
                    className="w-full min-h-[46px] pl-10 pr-3.5 py-2.5 bg-slate-50 border border-slate-200 focus:bg-white focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 transition-colors"
                  />
                </div>
              </div>
            </div>

            {/* Alamat Jemput + Pilih Titik di Peta OpenStreetMap + GPS Fallback */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="pickup-address"
                  className="block text-sm font-semibold text-slate-800"
                >
                  {serviceType === 'DELIVERY'
                    ? `Alamat Ambil Paket (${resolvedCityName})`
                    : `Alamat Jemput (${resolvedCityName})`}
                </label>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={gpsFieldBusy === 'pickup'}
                    onClick={() => handleApplyPhoneGpsToField('pickup')}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl bg-teal-50 hover:bg-teal-100 text-teal-900 border border-teal-300 text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
                  >
                    <Compass className="w-3.5 h-3.5 text-teal-700" />
                    <span>
                      {gpsFieldBusy === 'pickup' ? 'GPS...' : 'Pakai GPS'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMapPickerMode('pickup')}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors shadow-xs"
                  >
                    <MapIcon className="w-3.5 h-3.5" />
                    <span>Pilih Titik di Peta</span>
                  </button>
                </div>
              </div>

              <div className="relative">
                <MapPin className="w-4 h-4 text-teal-700 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="pickup-address"
                  type="text"
                  value={pickupAddress}
                  onChange={(e) => {
                    const val = e.target.value;
                    setPickupAddress(val);
                    setPickupGeocodeNotice('');
                    setFormError('');
                    const matched = activeLandmarks.find(
                      (loc) => loc.name.toLowerCase() === val.trim().toLowerCase()
                    );
                    if (matched) {
                      lastResolvedPickupTextRef.current = val.trim();
                      setPickupCoords({ lat: matched.lat, lng: matched.lng });
                    } else {
                      lastResolvedPickupTextRef.current = '';
                      setPickupCoords(undefined);
                    }
                  }}
                  onBlur={() => {
                    if (pickupAddress.trim() && !pickupCoords) {
                      void resolveAddressCoordinates('pickup', pickupAddress);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void resolveAddressCoordinates('pickup', pickupAddress, true);
                    }
                  }}
                  placeholder={
                    serviceType === 'DELIVERY'
                      ? `Ketik alamat ambil paket atau pilih di peta (${resolvedCityName})`
                      : `Ketik alamat jemput atau pilih di peta (${resolvedCityName})`
                  }
                  className="w-full min-h-[46px] pl-10 pr-10 py-2.5 bg-slate-50 border border-slate-200 focus:bg-white focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 transition-colors"
                />
                {resolvingPickup && (
                  <Loader2 className="w-4 h-4 text-teal-700 animate-spin absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                {resolvingPickup ? (
                  <span className="text-[11px] font-semibold text-teal-800 inline-flex items-center gap-1">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    <span>Mencari koordinat alamat otomatis...</span>
                  </span>
                ) : pickupCoords ? (
                  <span className="text-[11px] font-mono text-emerald-700 font-semibold tabular-nums">
                    Pin Terkunci: {pickupCoords.lat.toFixed(5)}, {pickupCoords.lng.toFixed(5)}
                  </span>
                ) : pickupGeocodeNotice ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] text-rose-700 font-medium">
                      {pickupGeocodeNotice}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleApplyPhoneGpsToField('pickup')}
                      className="px-2.5 py-1 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-[11px] font-bold inline-flex items-center gap-1"
                    >
                      <Compass className="w-3 h-3" />
                      <span>Pakai Koordinat GPS Saya</span>
                    </button>
                  </div>
                ) : (
                  <span className="text-[11px] text-slate-500 font-medium">
                    Ketuk &ldquo;Pilih Titik di Peta&rdquo;, tombol GPS, atau ketik alamat lalu keluar kolom
                  </span>
                )}
              </div>

              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {savedLocations.slice(0, 4).map((loc) => (
                  <button
                    key={`saved-pickup-${loc.id}`}
                    type="button"
                    onClick={() => {
                      const coords = { lat: loc.lat, lng: loc.lng };
                      lastResolvedPickupTextRef.current = loc.address;
                      setPickupAddress(loc.address);
                      setPickupCoords(coords);
                      setPickupGeocodeNotice('');
                    }}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap ${
                      pickupAddress === loc.address
                        ? 'bg-emerald-700 text-white border-emerald-700'
                        : 'bg-emerald-50 text-emerald-900 border-emerald-200 hover:border-emerald-400'
                    }`}
                  >
                    ★ {loc.label}
                  </button>
                ))}
                {quickPickupLandmarks.map((loc) => (
                  <button
                    key={`pickup-${loc.name}`}
                    type="button"
                    onClick={() => {
                      const coords = { lat: loc.lat, lng: loc.lng };
                      lastResolvedPickupTextRef.current = loc.name;
                      setPickupAddress(loc.name);
                      setPickupCoords(coords);
                      setPickupGeocodeNotice('');
                    }}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap ${
                      pickupAddress === loc.name
                        ? 'bg-teal-700 text-white border-teal-700'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-teal-400 hover:text-teal-800'
                    }`}
                  >
                    {loc.name}
                  </button>
                ))}
              </div>

              {/* KOLOM BARU BIKE: PATOKAN ALAMAT TITIK JEMPUT - KETIK MANUAL */}
              {serviceType === 'BIKE' && (
                <div className="mt-3 border-2 border-orange-400 bg-orange-50/45 rounded-2xl p-3.5 sm:p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor="patokan-jemput-bike"
                      className="text-xs sm:text-sm font-extrabold text-orange-950 flex items-center gap-1.5"
                    >
                      <span aria-hidden="true">📍</span>
                      <span>PATOKAN ALAMAT TITIK JEMPUT - KETIK MANUAL</span>
                    </label>
                    {isBikePatokanLockedByDriver && (
                      <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-amber-100 border border-amber-300 text-amber-900 inline-flex items-center gap-1">
                        <Lock className="w-3 h-3" />
                        <span>Terkunci Driver</span>
                      </span>
                    )}
                  </div>

                  <div className="relative">
                    <textarea
                      id="patokan-jemput-bike"
                      rows={3}
                      disabled={isBikePatokanLockedByDriver}
                      maxLength={PATOKAN_MAX_LENGTH}
                      value={patokanJemputBike}
                      onChange={(e) =>
                        setPatokanFieldValue('patokanJemputBike', e.target.value)
                      }
                      placeholder="Ketik patokan detail titik jemput... contoh: Di depan Indomaret Randik, samping gapura hijau, rumah cat kuning, ada motor merah di depan, tanya ke warung Bu Ani"
                      className="w-full px-3.5 py-2.5 pb-6 bg-white border border-orange-300 focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-400/25 rounded-xl text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 overflow-y-auto resize-y disabled:bg-slate-100 disabled:text-slate-600"
                    />
                    <span className="absolute bottom-2 right-3 text-[11px] font-mono font-bold text-orange-800 bg-white/90 px-1.5 rounded tabular-nums pointer-events-none">
                      {patokanJemputBike.length}/300
                    </span>
                  </div>

                  <p className="text-[11px] font-semibold text-orange-900">
                    Patokan ini akan dibaca driver secara real-time
                  </p>

                  <div className="flex flex-wrap gap-1.5">
                    {BIKE_JEMPUT_PATOKAN_CHIPS.map((chip) => (
                      <button
                        key={`bike-jemput-chip-${chip}`}
                        type="button"
                        disabled={isBikePatokanLockedByDriver}
                        onClick={() =>
                          handleAppendPatokanChip('patokanJemputBike', chip)
                        }
                        className="px-2.5 py-1 rounded-lg bg-white hover:bg-orange-100 disabled:opacity-50 border border-orange-300 text-orange-950 text-[11px] font-bold transition-colors"
                      >
                        [{chip}]
                      </button>
                    ))}
                  </div>

                  {patokanFeedbackByField.patokanJemputBike && (
                    <p
                      role="status"
                      className={`text-xs font-bold rounded-xl px-3 py-2 border ${
                        patokanFeedbackByField.patokanJemputBike.type === 'success'
                          ? 'bg-emerald-100 border-emerald-300 text-emerald-950'
                          : 'bg-rose-50 border-rose-300 text-rose-800'
                      }`}
                    >
                      {patokanFeedbackByField.patokanJemputBike.text}
                    </p>
                  )}

                  <button
                    type="button"
                    disabled={
                      isBikePatokanLockedByDriver ||
                      patokanSavingField === 'patokanJemputBike'
                    }
                    onClick={() =>
                      void handleSavePatokanField('patokanJemputBike')
                    }
                    className="w-full sm:w-auto min-h-[40px] px-4 py-2 rounded-xl bg-orange-600 hover:bg-orange-700 disabled:opacity-50 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 shadow-xs transition-colors"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>
                      {patokanSavingField === 'patokanJemputBike'
                        ? 'MENYIMPAN PATOKAN...'
                        : 'SIMPAN PATOKAN JEMPUT'}
                    </span>
                  </button>
                </div>
              )}
            </div>

            {/* Alamat Tujuan + Pilih Titik di Peta OpenStreetMap + GPS Fallback */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="destination-address"
                  className="block text-sm font-semibold text-slate-800"
                >
                  Alamat Tujuan / Pengantaran
                </label>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={gpsFieldBusy === 'destination'}
                    onClick={() => handleApplyPhoneGpsToField('destination')}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl bg-teal-50 hover:bg-teal-100 text-teal-900 border border-teal-300 text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
                  >
                    <Compass className="w-3.5 h-3.5 text-teal-700" />
                    <span>
                      {gpsFieldBusy === 'destination' ? 'GPS...' : 'Pakai GPS'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMapPickerMode('destination')}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors shadow-xs"
                  >
                    <MapIcon className="w-3.5 h-3.5" />
                    <span>Pilih Titik di Peta</span>
                  </button>
                </div>
              </div>

              <div className="relative">
                <Navigation className="w-4 h-4 text-amber-600 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="destination-address"
                  type="text"
                  value={destinationAddress}
                  onChange={(e) => {
                    const val = e.target.value;
                    setDestinationAddress(val);
                    setDestGeocodeNotice('');
                    setFormError('');
                    const matched = activeLandmarks.find(
                      (loc) => loc.name.toLowerCase() === val.trim().toLowerCase()
                    );
                    if (matched) {
                      lastResolvedDestTextRef.current = val.trim();
                      setDestinationCoords({ lat: matched.lat, lng: matched.lng });
                    } else {
                      lastResolvedDestTextRef.current = '';
                      setDestinationCoords(undefined);
                    }
                  }}
                  onBlur={() => {
                    if (destinationAddress.trim() && !destinationCoords) {
                      void resolveAddressCoordinates(
                        'destination',
                        destinationAddress
                      );
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void resolveAddressCoordinates(
                        'destination',
                        destinationAddress,
                        true
                      );
                    }
                  }}
                  placeholder={
                    serviceType === 'DELIVERY'
                      ? `Ketik alamat tujuan paket atau pilih di peta (${resolvedCityName})`
                      : `Ketik alamat tujuan atau pilih di peta (${resolvedCityName})`
                  }
                  className="w-full min-h-[46px] pl-10 pr-10 py-2.5 bg-slate-50 border border-slate-200 focus:bg-white focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 transition-colors"
                />
                {resolvingDest && (
                  <Loader2 className="w-4 h-4 text-teal-700 animate-spin absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                {resolvingDest ? (
                  <span className="text-[11px] font-semibold text-teal-800 inline-flex items-center gap-1">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    <span>Mencari koordinat alamat otomatis...</span>
                  </span>
                ) : destinationCoords ? (
                  <span className="text-[11px] font-mono text-emerald-700 font-semibold tabular-nums">
                    Pin Terkunci: {destinationCoords.lat.toFixed(5)},{' '}
                    {destinationCoords.lng.toFixed(5)}
                  </span>
                ) : destGeocodeNotice ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] text-rose-700 font-medium">
                      {destGeocodeNotice}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleApplyPhoneGpsToField('destination')}
                      className="px-2.5 py-1 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-[11px] font-bold inline-flex items-center gap-1"
                    >
                      <Compass className="w-3 h-3" />
                      <span>Pakai Koordinat GPS Saya</span>
                    </button>
                  </div>
                ) : (
                  <span className="text-[11px] text-slate-500 font-medium">
                    Ketuk &ldquo;Pilih Titik di Peta&rdquo;, tombol GPS, atau ketik alamat lalu keluar kolom
                  </span>
                )}
              </div>

              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {savedLocations.slice(0, 4).map((loc) => (
                  <button
                    key={`saved-dest-${loc.id}`}
                    type="button"
                    onClick={() => {
                      const coords = { lat: loc.lat, lng: loc.lng };
                      lastResolvedDestTextRef.current = loc.address;
                      setDestinationAddress(loc.address);
                      setDestinationCoords(coords);
                      setDestGeocodeNotice('');
                    }}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap ${
                      destinationAddress === loc.address
                        ? 'bg-emerald-700 text-white border-emerald-700'
                        : 'bg-emerald-50 text-emerald-900 border-emerald-200 hover:border-emerald-400'
                    }`}
                  >
                    ★ {loc.label}
                  </button>
                ))}
                {quickDestLandmarks.map((loc) => (
                  <button
                    key={`dest-${loc.name}`}
                    type="button"
                    onClick={() => {
                      const coords = { lat: loc.lat, lng: loc.lng };
                      lastResolvedDestTextRef.current = loc.name;
                      setDestinationAddress(loc.name);
                      setDestinationCoords(coords);
                      setDestGeocodeNotice('');
                    }}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap ${
                      destinationAddress === loc.name
                        ? 'bg-teal-700 text-white border-teal-700'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-teal-400 hover:text-teal-800'
                    }`}
                  >
                    {loc.name}
                  </button>
                ))}
              </div>

              {/* KOLOM BARU BIKE: PATOKAN ALAMAT TITIK TUJUAN - KETIK MANUAL */}
              {serviceType === 'BIKE' && (
                <div className="mt-3 border-2 border-orange-400 bg-orange-50/45 rounded-2xl p-3.5 sm:p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor="patokan-tujuan-bike"
                      className="text-xs sm:text-sm font-extrabold text-orange-950 flex items-center gap-1.5"
                    >
                      <span aria-hidden="true">📍</span>
                      <span>PATOKAN ALAMAT TITIK TUJUAN - KETIK MANUAL</span>
                    </label>
                    {isBikePatokanLockedByDriver && (
                      <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-amber-100 border border-amber-300 text-amber-900 inline-flex items-center gap-1">
                        <Lock className="w-3 h-3" />
                        <span>Terkunci Driver</span>
                      </span>
                    )}
                  </div>

                  <div className="relative">
                    <textarea
                      id="patokan-tujuan-bike"
                      rows={3}
                      disabled={isBikePatokanLockedByDriver}
                      maxLength={PATOKAN_MAX_LENGTH}
                      value={patokanTujuanBike}
                      onChange={(e) =>
                        setPatokanFieldValue('patokanTujuanBike', e.target.value)
                      }
                      placeholder="Ketik patokan detail tujuan... contoh: Turun di depan gerbang SMA 1 Sekayu, masuk gang kedua, rumah kedua sebelah kiri, ada pohon mangga besar, tanya Pak RT"
                      className="w-full px-3.5 py-2.5 pb-6 bg-white border border-orange-300 focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-400/25 rounded-xl text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 overflow-y-auto resize-y disabled:bg-slate-100 disabled:text-slate-600"
                    />
                    <span className="absolute bottom-2 right-3 text-[11px] font-mono font-bold text-orange-800 bg-white/90 px-1.5 rounded tabular-nums pointer-events-none">
                      {patokanTujuanBike.length}/300
                    </span>
                  </div>

                  <p className="text-[11px] font-semibold text-orange-900">
                    Patokan ini akan dibaca driver secara real-time
                  </p>

                  <div className="flex flex-wrap gap-1.5">
                    {BIKE_TUJUAN_PATOKAN_CHIPS.map((chip) => (
                      <button
                        key={`bike-tujuan-chip-${chip}`}
                        type="button"
                        disabled={isBikePatokanLockedByDriver}
                        onClick={() =>
                          handleAppendPatokanChip('patokanTujuanBike', chip)
                        }
                        className="px-2.5 py-1 rounded-lg bg-white hover:bg-orange-100 disabled:opacity-50 border border-orange-300 text-orange-950 text-[11px] font-bold transition-colors"
                      >
                        [{chip}]
                      </button>
                    ))}
                  </div>

                  {patokanFeedbackByField.patokanTujuanBike && (
                    <p
                      role="status"
                      className={`text-xs font-bold rounded-xl px-3 py-2 border ${
                        patokanFeedbackByField.patokanTujuanBike.type === 'success'
                          ? 'bg-emerald-100 border-emerald-300 text-emerald-950'
                          : 'bg-rose-50 border-rose-300 text-rose-800'
                      }`}
                    >
                      {patokanFeedbackByField.patokanTujuanBike.text}
                    </p>
                  )}

                  <button
                    type="button"
                    disabled={
                      isBikePatokanLockedByDriver ||
                      patokanSavingField === 'patokanTujuanBike'
                    }
                    onClick={() =>
                      void handleSavePatokanField('patokanTujuanBike')
                    }
                    className="w-full sm:w-auto min-h-[40px] px-4 py-2 rounded-xl bg-orange-600 hover:bg-orange-700 disabled:opacity-50 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 shadow-xs transition-colors"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>
                      {patokanSavingField === 'patokanTujuanBike'
                        ? 'MENYIMPAN PATOKAN...'
                        : 'SIMPAN PATOKAN TUJUAN'}
                    </span>
                  </button>
                </div>
              )}
            </div>

            {/* Dual Map Interaktif: OpenStreetMap Utama + Tombol Cadangan Google Maps (Lazy-Load) */}
            <CustomerInlineDualMap
              activeMapProvider={activeMapProvider}
              onChangeMapProvider={setActiveMapProvider}
              serviceType={serviceType}
              pickupCoords={pickupCoords}
              destinationCoords={destinationCoords}
              userCoords={userCoords}
              fallbackCenter={
                activeLandmarks[0]
                  ? { lat: activeLandmarks[0].lat, lng: activeLandmarks[0].lng }
                  : { lat: -2.8886, lng: 103.8414 }
              }
              onPickPoint={handleInlineMapPickPoint}
              onPickPlace={handleInlinePlacePicked}
              onRequestGps={onRequestGps}
              onGoogleRouteComputed={handleGoogleRouteComputed}
              onGoogleRouteComputingChange={setMeasuringDistance}
            />

            {serviceType === 'DELIVERY' && (
              <div className="space-y-1.5">
                <label
                  htmlFor="delivery-note"
                  className="block text-sm font-semibold text-slate-800"
                >
                  Keterangan Paket / Barang (Opsional)
                </label>
                <input
                  id="delivery-note"
                  type="text"
                  value={deliveryNote}
                  onChange={(e) => setDeliveryNote(e.target.value)}
                  placeholder="Contoh: Paket dokumen penting / dus makanan"
                  className="w-full min-h-[46px] px-3.5 py-2.5 bg-slate-50 border border-slate-200 focus:bg-white focus:border-teal-600 focus:outline-none rounded-xl text-sm text-slate-900"
                />
              </div>
            )}

            {/* Jarak Tempuh 100% Otomatis Terkunci Sistem (Tanpa Input Manual) */}
            <div className="pt-2 border-t border-slate-100 space-y-2.5">
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Lock className="w-4 h-4 text-teal-700 shrink-0" />
                    <span className="text-sm font-bold text-slate-900">
                      Jarak Tempuh Otomatis (Terkunci Sistem)
                    </span>
                  </div>

                  {measuringDistance || resolvingPickup || resolvingDest ? (
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-teal-800">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>
                        {resolvingPickup || resolvingDest
                          ? 'Mencari koordinat alamat...'
                          : 'Mengukur rute...'}
                      </span>
                    </span>
                  ) : isRouteOutOfRange ? (
                    <span className="text-xs font-bold text-rose-800 bg-rose-50 border border-rose-200 px-2.5 py-1 rounded-lg">
                      Di Luar Jangkauan
                    </span>
                  ) : hasExactRouteCoords ? (
                    <span className="text-lg font-extrabold font-mono text-teal-900 bg-white border border-teal-200 px-3 py-1 rounded-xl tabular-nums">
                      {calculatedKm} km
                    </span>
                  ) : (
                    <span className="text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-lg">
                      Menunggu Alamat / Pin Lokasi
                    </span>
                  )}
                </div>

                {isRouteOutOfRange ? (
                  <p className="text-xs font-semibold text-rose-800 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2 leading-relaxed">
                    {OUT_OF_RANGE_MESSAGE}
                  </p>
                ) : (
                  <p className="text-[11px] text-slate-600 leading-relaxed">
                    {hasExactRouteCoords ? (
                      <>
                        Diukur otomatis oleh sistem (
                        <strong>
                          {distanceSource === 'osrm_openstreetmap'
                            ? 'OpenStreetMap (Nominatim + OSRM)'
                            : distanceSource === 'google_routes'
                              ? 'Google Maps Routes (Compute Routes)'
                              : distanceSource === 'google_distance_matrix'
                                ? 'Google Maps Distance Matrix'
                                : 'GPS Haversine Otomatis'}
                        </strong>
                        ) dari titik jemput &amp; tujuan lalu disimpan ke Firebase. Jarak dan tarif tidak dapat diubah manual oleh customer maupun driver.
                      </>
                    ) : (
                      'Ketik alamat jemput dan tujuan lalu keluar dari kolom, gunakan "Pilih Titik di Peta", tombol "Pakai GPS", maupun Lokasi Cepat.'
                    )}
                  </p>
                )}
              </div>

              {calcFeedback && (
                <p className="text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded-xl px-3.5 py-2.5">
                  {calcFeedback}
                </p>
              )}
            </div>
          </div>
        </div>

        {/* Right Column: Fare Summary, Food Subtotal, & PESAN SEKARANG */}
        <div
          ref={summaryRef}
          className="lg:col-span-5 space-y-4 lg:sticky lg:top-24"
        >
          {/* Price Breakdown Card */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 shadow-xs space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Rincian Tarif {serviceType}
                </h2>
                <p className="text-xs text-slate-500 tabular-nums">
                  {hideFareDisplay
                    ? 'Lokasi di luar jangkauan layanan'
                    : `${resolvedCityName} · Jarak ${calculatedKm} km`}
                </p>
              </div>
              <Receipt className="w-5 h-5 text-teal-700" />
            </div>

            {hideFareDisplay ? (
              <div className="bg-rose-50 border border-rose-200 rounded-xl p-4 text-xs sm:text-sm font-semibold text-rose-800 flex items-start gap-2.5 leading-relaxed">
                <AlertCircle className="w-5 h-5 shrink-0 mt-0.5 text-rose-700" />
                <span>{OUT_OF_RANGE_MESSAGE}</span>
              </div>
            ) : (
              <div className="space-y-2.5 text-sm">
                <div className="flex items-center justify-between text-slate-600">
                  <span>
                    Tarif {serviceType} ({fareDetails.tierLabel})
                  </span>
                  <span className="font-mono font-semibold text-slate-900 tabular-nums">
                    {formatRupiah(fareDetails.base2KmFare)}
                  </span>
                </div>

                {fareDetails.extraKmAbove2 > 0 && (
                  <div className="flex items-center justify-between text-slate-600">
                    <span>
                      Tambahan &gt; 2 km ({fareDetails.extraKmAbove2} km × Rp 2.000)
                    </span>
                    <span className="font-mono font-semibold text-slate-900 tabular-nums">
                      +{formatRupiah(fareDetails.extraFare)}
                    </span>
                  </div>
                )}

                <div className="pt-2.5 border-t border-slate-100 flex items-center justify-between">
                  <div>
                    <p className="font-bold text-slate-900">
                      Ongkos Driver / Kurir (TUNAI)
                    </p>
                    <p className="text-[11px] font-semibold text-slate-500">
                      Harga otomatis sistem · Tidak dapat diubah penumpang
                    </p>
                  </div>
                  <span className="text-xl font-extrabold text-slate-900 font-mono tabular-nums">
                    {formatRupiah(totalDriverPayment)}
                  </span>
                </div>

                {/* Mandatory Service-Specific Cash Rule Banner */}
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-950 leading-relaxed">
                  <p className="font-extrabold text-amber-900 mb-0.5">
                    Wajib Bayar TUNAI Saat Sampai Tujuan ({serviceType}):
                  </p>
                  <p>{cashPaymentInstruction}</p>
                </div>
              </div>
            )}

            {/* PESAN SEKARANG CTA */}
            <div className="pt-4 border-t border-slate-200 space-y-3">
              {formError && (
                <div className="flex items-start gap-2 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-xl p-3">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{formError}</span>
                </div>
              )}

              {/* Primary CTA: PESAN SEKARANG */}
              <div className="space-y-2 pt-1">
                <button
                  type="submit"
                  disabled={submittingOrder || hideFareDisplay}
                  className={`w-full min-h-[52px] px-5 py-3.5 rounded-xl font-extrabold text-sm tracking-wide flex items-center justify-center gap-2 transition-all ${
                    submittingOrder || hideFareDisplay
                      ? 'bg-slate-200 text-slate-500 border border-slate-300 cursor-not-allowed'
                      : 'bg-teal-700 hover:bg-teal-800 active:scale-[0.99] text-white shadow-md shadow-teal-900/20'
                  }`}
                >
                  {submittingOrder ? (
                    <>
                      <Clock className="w-4 h-4 animate-spin" />
                      <span>MENCARI DRIVER ONLINE...</span>
                    </>
                  ) : (
                    <>
                      <span>PESAN SEKARANG</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>

                <p className="text-[11px] text-teal-800 font-medium text-center">
                  Tekan PESAN SEKARANG untuk langsung mengirim order ke Driver Online di Firebase.
                </p>
              </div>
            </div>
          </div>

          {/* Transparent Fare Schedule */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3">
            <h3 className="text-xs font-bold text-slate-900">
              Ketentuan Tarif Ongkos {config.appName}
            </h3>
            <p className="text-[11px] text-teal-900 font-semibold bg-teal-50 border border-teal-200 rounded-xl px-3 py-2 leading-relaxed">
              Mulai dari 0 - 1 KM Rp. 5.000, kamu sudah bisa menikmati jasa Layanan BIKE dan DELIVERY di aplikasi {config.appName}. Yuk pesan sekarang.
            </p>
            <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs pt-1">
              <div className="flex items-center justify-between py-1">
                <span className="text-slate-600">0 – 1 km</span>
                <span className="font-mono font-semibold text-slate-900 tabular-nums">
                  Rp 5.000
                </span>
              </div>
              <div className="flex items-center justify-between py-1">
                <span className="text-slate-600">&gt; 1 – 1,5 km</span>
                <span className="font-mono font-semibold text-slate-900 tabular-nums">
                  Rp 7.000
                </span>
              </div>
              <div className="flex items-center justify-between py-1">
                <span className="text-slate-600">&gt; 1,5 – 2 km</span>
                <span className="font-mono font-semibold text-slate-900 tabular-nums">
                  Rp 8.000
                </span>
              </div>
              <div className="flex items-center justify-between py-1">
                <span className="text-slate-600">&gt; 2 km (+ceil km)</span>
                <span className="font-mono font-semibold text-slate-900 tabular-nums">
                  +Rp 2.000/km
                </span>
              </div>
            </div>
          </div>
        </div>
      </form>

      <OsmLeafletPickerModal
        isOpen={mapPickerMode !== null}
        mode={mapPickerMode || 'pickup'}
        serviceType={serviceType}
        activeMapProvider={activeMapProvider}
        onChangeMapProvider={setActiveMapProvider}
        cityName={resolvedCityName}
        initialAddress={
          mapPickerMode === 'destination' ? destinationAddress : pickupAddress
        }
        initialCoords={
          mapPickerMode === 'destination' ? destinationCoords : pickupCoords
        }
        userCoords={userCoords}
        landmarks={activeLandmarks}
        savedLocations={savedLocations}
        isSignedIn={isSignedIn}
        onClose={() => setMapPickerMode(null)}
        onSelectLocation={handleLocationPickedFromMaps}
        onSaveLocation={
          firebaseUser
            ? (payload) => saveCustomerLocationToFirestore(firebaseUser, payload)
            : undefined
        }
        onDeleteSavedLocation={
          firebaseUser
            ? (locId) => deleteSavedLocationFromFirestore(firebaseUser, locId)
            : undefined
        }
        onRequireSignIn={onSignInGoogle}
      />

    </div>
  );
}
