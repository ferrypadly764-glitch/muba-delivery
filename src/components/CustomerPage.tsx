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
  Video,
  XCircle,
} from 'lucide-react';
import {
  deleteSavedLocationFromFirestore,
  saveCustomerLocationToFirestore,
  subscribeSavedLocations,
} from '../services/firestoreSync';
import {
  measureGeoapifyRoute,
  reverseGeocodeGeoapify,
  searchPlacesGeoapify,
  snapPointToRoad,
} from '../services/geoapifyService';
import {
  ADMIN_REPORT_WHATSAPP_NUMBER,
  AppConfig,
  buildAdminWhatsAppReportUrl,
  buildNearestPolresMapsUrl,
  DEFAULT_LOGO_URL,
  DistanceMeasurementSource,
  formatRupiah,
  formatTimeWib,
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
  OnlineDriverPresence,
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
import { DriverRouteMapModal } from './DriverRouteMapModal';
import { isSafeImageSrc } from './MubaJekLogo';
import { OsmLeafletPickerModal } from './OsmLeafletPickerModal';
import { PWAInstallButton } from './PWAInstallButton';
import {
  OrderVideoCallModal,
  OutgoingVideoCallRequest,
} from './OrderVideoCallModal';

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
  gpsError?: string;
  onlineDrivers?: OnlineDriverPresence[];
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
  gpsError = '',
  onlineDrivers = [],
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
  const [outgoingVcRequest, setOutgoingVcRequest] =
    useState<OutgoingVideoCallRequest | null>(null);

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
    useState<DistanceMeasurementSource>('geoapify_routing');
  const [distanceProof, setDistanceProof] = useState<string>('');
  const [routePolyline, setRoutePolyline] = useState<Array<[number, number]>>([]);
  const [missingApiKeyError, setMissingApiKeyError] = useState<string>('');
  const [measuringDistance, setMeasuringDistance] = useState<boolean>(false);

  const [mapPickerMode, setMapPickerMode] = useState<
    'pickup' | 'destination' | null
  >(null);
  const [pickupPinLocked, setPickupPinLocked] = useState<boolean>(false);
  const [destinationPinLocked, setDestinationPinLocked] =
    useState<boolean>(false);
  const [fixPickupUsed, setFixPickupUsed] = useState<boolean>(false);
  const [isFixingPickupOnce, setIsFixingPickupOnce] = useState<boolean>(false);
  const [liveTrackingOrder, setLiveTrackingOrder] = useState<Order | null>(
    null
  );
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

  // Auto-fill pickup location once when initial phone GPS permission succeeds & auto-snap + lock pin
  useEffect(() => {
    if (
      !hasAutoFilledRef.current &&
      userCoords &&
      autoPickupAddress &&
      !pickupAddress.trim() &&
      !pickupPinLocked
    ) {
      hasAutoFilledRef.current = true;
      setPickupAddress(autoPickupAddress);
      lastResolvedPickupTextRef.current = autoPickupAddress;
      setPickupCoords(userCoords);
      setPickupPinLocked(true);
      void snapPointToRoad(userCoords).then((snapped) => {
        if (isWithinIndonesia(snapped.lat, snapped.lng)) {
          setPickupCoords({ lat: snapped.lat, lng: snapped.lng });
        }
      });
    }
  }, [userCoords, autoPickupAddress, pickupAddress, pickupPinLocked]);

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

  // Automatic single-system Geoapify motorcycle road routing measurement (no OSRM / Haversine / Google double systems)
  useEffect(() => {
    if (!pickupCoords || !destinationCoords) {
      setMeasuringDistance(false);
      setDistanceProof('');
      setRouteDurationSeconds(null);
      setRoutePolyline([]);
      setMissingApiKeyError('');
      setCalcFeedback('');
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
      setRoutePolyline([]);
      setRouteOutOfRangeMessage(OUT_OF_RANGE_MESSAGE);
      return;
    }

    let cancelled = false;
    setMeasuringDistance(true);
    setMissingApiKeyError('');
    setCalcFeedback('');

    measureGeoapifyRoute([pickupCoords, destinationCoords])
      .then((res) => {
        if (cancelled) return;
        if (res.missingApiKey) {
          setRoutePolyline([]);
          setDistanceProof('');
          setMissingApiKeyError(
            res.error || 'GEOAPIFY_API_KEY belum dikonfigurasi.'
          );
          return;
        }
        if (
          res.outOfRange ||
          (typeof res.distanceKm === 'number' &&
            res.distanceKm > MAX_ROUTE_DISTANCE_KM) ||
          (typeof res.durationSeconds === 'number' &&
            res.durationSeconds > MAX_ROUTE_DURATION_SECONDS)
        ) {
          setRouteOutOfRangeMessage(res.error || OUT_OF_RANGE_MESSAGE);
          setRoutePolyline([]);
          setDistanceProof('');
          if (typeof res.distanceKm === 'number') {
            setCalculatedKm(Math.max(0.1, Math.round(res.distanceKm * 10) / 10));
          }
          if (typeof res.durationSeconds === 'number') {
            setRouteDurationSeconds(res.durationSeconds);
          }
          return;
        }
        if (res.error) {
          setCalcFeedback(res.error);
          setRoutePolyline([]);
          return;
        }
        if (typeof res.distanceKm === 'number') {
          setRouteOutOfRangeMessage('');
          setRoutePolyline(res.polyline || []);
          applyAutomaticDistanceKm(
            res.distanceKm,
            'geoapify_routing',
            res.distanceProof || `geoapify_routing:${Date.now()}`,
            res.durationSeconds
          );
        }
      })
      .finally(() => {
        if (!cancelled) setMeasuringDistance(false);
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickupCoords, destinationCoords]);

  const lockPickupWithCoords = (coords: LatLngPoint, label: string) => {
    lastResolvedPickupTextRef.current = label;
    setPickupAddress(label);
    setPickupCoords(coords);
    setPickupGeocodeNotice('');
    setPickupPinLocked(true);
    if (isFixingPickupOnce) {
      setIsFixingPickupOnce(false);
      setFixPickupUsed(true);
    }
  };

  const lockDestWithCoords = (coords: LatLngPoint, label: string) => {
    lastResolvedDestTextRef.current = label;
    setDestinationAddress(label);
    setDestinationCoords(coords);
    setDestGeocodeNotice('');
    setDestinationPinLocked(true);
  };

  const handleUseGpsClick = () => {
    if (pickupPinLocked && !isFixingPickupOnce) {
      setPickupGeocodeNotice(
        fixPickupUsed
          ? 'Pin jemput sudah terkunci permanen untuk order ini.'
          : 'Pin jemput terkunci. Tekan "Perbaiki Lokasi Saya (1x)" jika ingin ubah 1x.'
      );
      return;
    }
    onRequestGps();
    if (userCoords && isWithinIndonesia(userCoords.lat, userCoords.lng)) {
      void snapPointToRoad(userCoords).then((snapped) => {
        const pt = { lat: snapped.lat, lng: snapped.lng };
        const label =
          autoPickupAddress ||
          snapped.roadName ||
          `Titik GPS (${pt.lat.toFixed(5)}, ${pt.lng.toFixed(5)})`;
        lockPickupWithCoords(pt, label);
      });
    }
  };

  // GPS coordinate lock + Geoapify Snap-to-Road for Pickup or Destination
  const handleApplyPhoneGpsToField = (target: 'pickup' | 'destination') => {
    if (target === 'pickup' && pickupPinLocked && !isFixingPickupOnce) {
      setPickupGeocodeNotice(
        fixPickupUsed
          ? 'Pin jemput sudah terkunci permanen.'
          : 'Tekan tombol "Perbaiki Lokasi Saya (1x)" terlebih dahulu untuk mengubah pin jemput 1x.'
      );
      return;
    }
    if (target === 'destination' && destinationPinLocked) {
      setDestGeocodeNotice(
        'Pin tujuan sudah terkunci. Tekan "Ganti Tujuan" jika ingin mengubah titik tujuan.'
      );
      return;
    }

    const applyCoords = async (rawCoords: LatLngPoint) => {
      if (!isWithinIndonesia(rawCoords.lat, rawCoords.lng)) {
        const setter =
          target === 'pickup' ? setPickupGeocodeNotice : setDestGeocodeNotice;
        setter(OUT_OF_RANGE_MESSAGE);
        return;
      }

      const snapped = await snapPointToRoad(rawCoords);
      const coords: LatLngPoint = { lat: snapped.lat, lng: snapped.lng };
      const coordLabel =
        snapped.roadName?.trim() ||
        `Titik GPS (${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)})`;

      if (target === 'pickup') {
        lockPickupWithCoords(coords, coordLabel);
      } else {
        lockDestWithCoords(coords, coordLabel);
      }
      setFormError('');

      try {
        const rev = await reverseGeocodeGeoapify(coords);
        if (!rev.outOfRange && rev.address) {
          if (target === 'pickup') {
            if (lastResolvedPickupTextRef.current === coordLabel) {
              lastResolvedPickupTextRef.current = rev.address;
              setPickupAddress(rev.address);
            }
          } else {
            if (lastResolvedDestTextRef.current === coordLabel) {
              lastResolvedDestTextRef.current = rev.address;
              setDestinationAddress(rev.address);
            }
          }
        }
      } catch {
        // Keep road name / GPS coordinates cleanly
      }
    };

    if (!navigator.geolocation) {
      if (userCoords) {
        void applyCoords(userCoords);
      } else {
        onRequestGps();
      }
      return;
    }

    setGpsFieldBusy(target);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsFieldBusy(null);
        void applyCoords({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        });
      },
      () => {
        setGpsFieldBusy(null);
        if (userCoords) {
          void applyCoords(userCoords);
        } else {
          const setter =
            target === 'pickup' ? setPickupGeocodeNotice : setDestGeocodeNotice;
          setter(
            'Aktifkan GPS di HP Anda agar peta bisa melacak, atau ketuk langsung di peta OpenStreetMap.'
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

    // 1. Direct coordinate string support e.g. "-2.8886, 103.8414"
    const coordMatch = trimmed.match(
      /^(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)$/
    );
    if (coordMatch) {
      const lat = Number(coordMatch[1]);
      const lng = Number(coordMatch[2]);
      if (isWithinIndonesia(lat, lng)) {
        const snapped = await snapPointToRoad({ lat, lng });
        const pt = { lat: snapped.lat, lng: snapped.lng };
        if (isPickup) {
          lockPickupWithCoords(pt, trimmed);
        } else {
          lockDestWithCoords(pt, trimmed);
        }
        return pt;
      }
      setNotice(OUT_OF_RANGE_MESSAGE);
      return undefined;
    }

    // 2. Exact match in active city landmarks
    const lower = trimmed.toLowerCase();
    const exactLandmark = activeLandmarks.find(
      (loc) => loc.name.toLowerCase() === lower
    );
    if (
      exactLandmark &&
      isWithinIndonesia(exactLandmark.lat, exactLandmark.lng)
    ) {
      const snapped = await snapPointToRoad({
        lat: exactLandmark.lat,
        lng: exactLandmark.lng,
      });
      const pt = { lat: snapped.lat, lng: snapped.lng };
      if (isPickup) {
        lockPickupWithCoords(pt, exactLandmark.name);
      } else {
        lockDestWithCoords(pt, exactLandmark.name);
      }
      return pt;
    }

    if (trimmed.length < 3) {
      setNotice(
        'Ketuk langsung di peta OpenStreetMap untuk langsung mengunci titik ke jalan terdekat.'
      );
      return undefined;
    }

    lastTextRef.current = trimmed;
    setNotice('');
    setResolving(true);

    const runResolve = async (): Promise<LatLngPoint | undefined> => {
      try {
        const biasPoint =
          userCoords && isWithinIndonesia(userCoords.lat, userCoords.lng)
            ? userCoords
            : undefined;
        const explicitCityHint =
          selectedCityId !== 'sekayu' ? resolvedCityName : undefined;

        const places = await searchPlacesGeoapify({
          query: trimmed,
          cityName: explicitCityHint,
          biasLat: biasPoint?.lat,
          biasLng: biasPoint?.lng,
        });

        const firstHit = places[0];
        if (firstHit && isWithinIndonesia(firstHit.lat, firstHit.lng)) {
          const snapped = await snapPointToRoad({
            lat: firstHit.lat,
            lng: firstHit.lng,
          });
          const pt = { lat: snapped.lat, lng: snapped.lng };
          if (isPickup) {
            lockPickupWithCoords(pt, trimmed);
          } else {
            lockDestWithCoords(pt, trimmed);
          }
          setFormError('');
          return pt;
        }

        // Fallback landmark match
        const fuzzyLandmark =
          lower.length >= 4 && (!biasPoint || selectedCityId !== 'sekayu')
            ? activeLandmarks.find(
                (loc) =>
                  loc.name.toLowerCase().includes(lower) ||
                  lower.includes(loc.name.toLowerCase())
              )
            : undefined;
        if (
          fuzzyLandmark &&
          isWithinIndonesia(fuzzyLandmark.lat, fuzzyLandmark.lng)
        ) {
          const snapped = await snapPointToRoad({
            lat: fuzzyLandmark.lat,
            lng: fuzzyLandmark.lng,
          });
          const pt = { lat: snapped.lat, lng: snapped.lng };
          if (isPickup) {
            lockPickupWithCoords(pt, fuzzyLandmark.name);
          } else {
            lockDestWithCoords(pt, fuzzyLandmark.name);
          }
          setFormError('');
          return pt;
        }

        // Never show "lokasi tidak ditemukan" — guide user to tap OpenStreetMap directly
        setNotice(
          'Ketuk langsung di peta OpenStreetMap di bawah untuk mengunci titik ke jalan terdekat secara otomatis.'
        );
        return undefined;
      } catch {
        setNotice(
          'Ketuk langsung di peta OpenStreetMap atau tekan "Pilih Titik di Peta" untuk mengunci titik ke jalan.'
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

  // Gentle debounce auto-geocode when field unlocked and typing manually
  useEffect(() => {
    const trimmed = pickupAddress.trim();
    if (
      (pickupPinLocked && !isFixingPickupOnce) ||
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
  }, [
    pickupAddress,
    pickupCoords,
    resolvedCityName,
    pickupPinLocked,
    isFixingPickupOnce,
  ]);

  useEffect(() => {
    const trimmed = destinationAddress.trim();
    if (
      destinationPinLocked ||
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
  }, [destinationAddress, destinationCoords, resolvedCityName, destinationPinLocked]);

  const triggerReverseGeocodeForTarget = (
    target: 'pickup' | 'destination',
    coords: LatLngPoint,
    markerText: string
  ) => {
    reverseGeocodeGeoapify(coords)
      .then((rev) => {
        const resolvedText = !rev.outOfRange ? rev.address?.trim() : '';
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
      })
      .catch(() => {
        // Keep coordinate / road label cleanly
      });
  };

  const handleLocationPickedFromMaps = (
    address: string,
    coords: LatLngPoint
  ) => {
    const target = mapPickerMode;
    const cleanAddr =
      address.trim() || `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}`;
    const isCoordOnly =
      /^(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)$/.test(cleanAddr);

    if (target === 'pickup') {
      lockPickupWithCoords(coords, cleanAddr);
      if (isCoordOnly) {
        triggerReverseGeocodeForTarget('pickup', coords, cleanAddr);
      }
    } else if (target === 'destination') {
      lockDestWithCoords(coords, cleanAddr);
      if (isCoordOnly) {
        triggerReverseGeocodeForTarget('destination', coords, cleanAddr);
      }
    }
    setFormError('');
  };

  const handleInlineMapPickPoint = (
    target: 'pickup' | 'destination',
    coords: LatLngPoint,
    roadName?: string
  ) => {
    if (!isWithinIndonesia(coords.lat, coords.lng)) {
      const setter =
        target === 'pickup' ? setPickupGeocodeNotice : setDestGeocodeNotice;
      setter(OUT_OF_RANGE_MESSAGE);
      return;
    }
    const baseLabel =
      roadName?.trim() || `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}`;
    if (target === 'pickup') {
      lockPickupWithCoords(coords, baseLabel);
    } else {
      lockDestWithCoords(coords, baseLabel);
    }
    setFormError('');
    triggerReverseGeocodeForTarget(target, coords, baseLabel);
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
          'Ketuk titik jemput dan titik tujuan langsung di peta OpenStreetMap (otomatis menempel ke jalan & mengunci koordinat).'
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

      // Single Geoapify Motorcycle Routing measurement (NO Haversine / OSRM / Google fallback)
      let authoritativeKm =
        pickupCoords && destinationCoords && distanceProof
          ? Math.max(0.1, Math.round(calculatedKm * 10) / 10)
          : 0;
      let authoritativeDuration: number | null =
        pickupCoords && destinationCoords ? routeDurationSeconds : null;
      let authoritativeProof =
        pickupCoords && destinationCoords ? distanceProof : '';

      if (!authoritativeProof || authoritativeKm <= 0) {
        const routeRes = await measureGeoapifyRoute([
          resolvedPickup,
          resolvedDest,
        ]);
        if (routeRes.missingApiKey) {
          const msg =
            routeRes.error || 'GEOAPIFY_API_KEY belum dikonfigurasi.';
          setMissingApiKeyError(msg);
          setFormError(msg);
          return;
        }
        if (routeRes.outOfRange) {
          const msg = routeRes.error || OUT_OF_RANGE_MESSAGE;
          setRouteOutOfRangeMessage(msg);
          setFormError(msg);
          return;
        }
        if (typeof routeRes.distanceKm !== 'number') {
          setFormError(
            routeRes.error ||
              'Gagal menghitung jarak jalan Geoapify. Coba pilih ulang titik di peta OpenStreetMap.'
          );
          return;
        }
        authoritativeKm = Math.max(
          0.1,
          Math.round(routeRes.distanceKm * 10) / 10
        );
        authoritativeDuration = routeRes.durationSeconds;
        authoritativeProof =
          routeRes.distanceProof || `geoapify_routing:${Date.now()}`;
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
        distanceSource: 'geoapify_routing',
        mapyangdipakai: 'osm',
        mapProvider: 'osm',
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
      setPickupPinLocked(Boolean(userCoords));
      setFixPickupUsed(false);
      setIsFixingPickupOnce(false);
      lastResolvedPickupTextRef.current = autoPickupAddress || '';
      setPickupGeocodeNotice('');
      setDestinationAddress('');
      setDestinationCoords(undefined);
      setDestinationPinLocked(false);
      lastResolvedDestTextRef.current = '';
      setDestGeocodeNotice('');
      setDeliveryNote('');
      setCalculatedKm(1);
      setRouteDurationSeconds(null);
      setRouteOutOfRangeMessage('');
      setDistanceSource('geoapify_routing');
      setDistanceProof('');
      setRoutePolyline([]);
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

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {latestOrder.driverPhone && (
                    <>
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
                    </>
                  )}
                  {isActiveOrderStatus(latestOrder.status) &&
                    (latestOrder.driverUid || latestOrder.driverId) && (
                      <button
                        type="button"
                        onClick={() =>
                          setOutgoingVcRequest({
                            order: latestOrder,
                            nonce: Date.now(),
                          })
                        }
                        className="min-h-[44px] px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs"
                      >
                        <Video className="w-4 h-4" />
                        <span>Video Call Driver</span>
                      </button>
                    )}
                </div>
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
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setLiveTrackingOrder(latestOrder)}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-extrabold inline-flex items-center gap-2 shadow-xs"
                >
                  <MapIcon className="w-4 h-4" />
                  <span>Lacak Driver Live (Peta Full Layar OpenStreetMap)</span>
                </button>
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
            <span>Cari Polres Terdekat (OpenStreetMap)</span>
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

            {/* Alamat Jemput (Auto-Lock + Perbaiki Lokasi Saya 1x) */}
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
                  {pickupPinLocked && !isFixingPickupOnce && !fixPickupUsed && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsFixingPickupOnce(true);
                        setPickupPinLocked(false);
                        setPickupGeocodeNotice(
                          'Silakan perbaiki lokasi jemput Anda 1x lewat GPS atau ketuk di peta OpenStreetMap (setelah dipilih akan terkunci permanen).'
                        );
                      }}
                      className="min-h-[38px] px-3 py-1.5 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-400 text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors"
                    >
                      <Compass className="w-3.5 h-3.5 text-amber-800" />
                      <span>Perbaiki Lokasi Saya (1x)</span>
                    </button>
                  )}

                  {(!pickupPinLocked || isFixingPickupOnce) && (
                    <>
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
                    </>
                  )}
                </div>
              </div>

              <div className="relative">
                <MapPin className="w-4 h-4 text-teal-700 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="pickup-address"
                  type="text"
                  readOnly={pickupPinLocked && !isFixingPickupOnce}
                  value={pickupAddress}
                  onChange={(e) => {
                    if (pickupPinLocked && !isFixingPickupOnce) return;
                    const val = e.target.value;
                    setPickupAddress(val);
                    setPickupGeocodeNotice('');
                    setFormError('');
                    const matched = activeLandmarks.find(
                      (loc) => loc.name.toLowerCase() === val.trim().toLowerCase()
                    );
                    if (matched) {
                      void snapPointToRoad({
                        lat: matched.lat,
                        lng: matched.lng,
                      }).then((snapped) => {
                        lockPickupWithCoords(
                          { lat: snapped.lat, lng: snapped.lng },
                          matched.name
                        );
                      });
                    } else {
                      lastResolvedPickupTextRef.current = '';
                      setPickupCoords(undefined);
                    }
                  }}
                  onBlur={() => {
                    if (
                      (!pickupPinLocked || isFixingPickupOnce) &&
                      pickupAddress.trim() &&
                      !pickupCoords
                    ) {
                      void resolveAddressCoordinates('pickup', pickupAddress);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      if (!pickupPinLocked || isFixingPickupOnce) {
                        void resolveAddressCoordinates(
                          'pickup',
                          pickupAddress,
                          true
                        );
                      }
                    }
                  }}
                  placeholder={
                    serviceType === 'DELIVERY'
                      ? `Ketuk di peta atau isi alamat ambil paket (${resolvedCityName})`
                      : `Ketuk di peta atau isi alamat jemput (${resolvedCityName})`
                  }
                  className={`w-full min-h-[46px] pl-10 pr-10 py-2.5 border rounded-xl text-sm transition-colors ${
                    pickupPinLocked && !isFixingPickupOnce
                      ? 'bg-emerald-50/70 border-emerald-300 text-slate-900 font-semibold cursor-not-allowed'
                      : 'bg-slate-50 border-slate-200 focus:bg-white focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 text-slate-900 placeholder:text-slate-400'
                  }`}
                />
                {resolvingPickup && (
                  <Loader2 className="w-4 h-4 text-teal-700 animate-spin absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                {resolvingPickup ? (
                  <span className="text-[11px] font-semibold text-teal-800 inline-flex items-center gap-1">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    <span>Mengunci titik jemput ke jalan...</span>
                  </span>
                ) : pickupCoords ? (
                  <span className="text-[11px] font-mono text-emerald-700 font-bold tabular-nums inline-flex items-center gap-1">
                    <Lock className="w-3 h-3" />
                    <span>
                      {fixPickupUsed
                        ? `Pin Terkunci Permanen: ${pickupCoords.lat.toFixed(5)}, ${pickupCoords.lng.toFixed(5)}`
                        : `Pin Terkunci (Nempel Jalan): ${pickupCoords.lat.toFixed(5)}, ${pickupCoords.lng.toFixed(5)}`}
                    </span>
                  </span>
                ) : pickupGeocodeNotice ? (
                  <span className="text-[11px] text-amber-800 font-semibold">
                    {pickupGeocodeNotice}
                  </span>
                ) : (
                  <span className="text-[11px] text-slate-500 font-medium">
                    Ketuk langsung di peta OpenStreetMap atau tekan &ldquo;Pakai GPS&rdquo;
                  </span>
                )}
              </div>

              {(!pickupPinLocked || isFixingPickupOnce) && (
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {savedLocations.slice(0, 4).map((loc) => (
                    <button
                      key={`saved-pickup-${loc.id}`}
                      type="button"
                      onClick={() => {
                        void snapPointToRoad({ lat: loc.lat, lng: loc.lng }).then(
                          (snapped) => {
                            lockPickupWithCoords(
                              { lat: snapped.lat, lng: snapped.lng },
                              loc.address
                            );
                          }
                        );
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
                        void snapPointToRoad({ lat: loc.lat, lng: loc.lng }).then(
                          (snapped) => {
                            lockPickupWithCoords(
                              { lat: snapped.lat, lng: snapped.lng },
                              loc.name
                            );
                          }
                        );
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
              )}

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

            {/* Alamat Tujuan (Auto-Snap & Lock Geoapify) */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="destination-address"
                  className="block text-sm font-semibold text-slate-800"
                >
                  Alamat Tujuan / Pengantaran
                </label>
                <div className="flex flex-wrap items-center gap-1.5">
                  {destinationPinLocked ? (
                    <button
                      type="button"
                      onClick={() => {
                        setDestinationPinLocked(false);
                        setDestinationCoords(undefined);
                        setDestinationAddress('');
                        lastResolvedDestTextRef.current = '';
                        setDestGeocodeNotice('');
                        setRoutePolyline([]);
                        setDistanceProof('');
                      }}
                      className="min-h-[38px] px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      <MapIcon className="w-3.5 h-3.5 text-teal-700" />
                      <span>Ganti Tujuan</span>
                    </button>
                  ) : (
                    <>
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
                    </>
                  )}
                </div>
              </div>

              <div className="relative">
                <Navigation className="w-4 h-4 text-amber-600 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="destination-address"
                  type="text"
                  readOnly={destinationPinLocked}
                  value={destinationAddress}
                  onChange={(e) => {
                    if (destinationPinLocked) return;
                    const val = e.target.value;
                    setDestinationAddress(val);
                    setDestGeocodeNotice('');
                    setFormError('');
                    const matched = activeLandmarks.find(
                      (loc) => loc.name.toLowerCase() === val.trim().toLowerCase()
                    );
                    if (matched) {
                      void snapPointToRoad({
                        lat: matched.lat,
                        lng: matched.lng,
                      }).then((snapped) => {
                        lockDestWithCoords(
                          { lat: snapped.lat, lng: snapped.lng },
                          matched.name
                        );
                      });
                    } else {
                      lastResolvedDestTextRef.current = '';
                      setDestinationCoords(undefined);
                    }
                  }}
                  onBlur={() => {
                    if (
                      !destinationPinLocked &&
                      destinationAddress.trim() &&
                      !destinationCoords
                    ) {
                      void resolveAddressCoordinates(
                        'destination',
                        destinationAddress
                      );
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      if (!destinationPinLocked) {
                        void resolveAddressCoordinates(
                          'destination',
                          destinationAddress,
                          true
                        );
                      }
                    }
                  }}
                  placeholder={
                    serviceType === 'DELIVERY'
                      ? `Ketuk di peta atau isi alamat tujuan paket (${resolvedCityName})`
                      : `Ketuk di peta atau isi alamat tujuan (${resolvedCityName})`
                  }
                  className={`w-full min-h-[46px] pl-10 pr-10 py-2.5 border rounded-xl text-sm transition-colors ${
                    destinationPinLocked
                      ? 'bg-amber-50/60 border-amber-300 text-slate-900 font-semibold cursor-not-allowed'
                      : 'bg-slate-50 border-slate-200 focus:bg-white focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 text-slate-900 placeholder:text-slate-400'
                  }`}
                />
                {resolvingDest && (
                  <Loader2 className="w-4 h-4 text-teal-700 animate-spin absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                {resolvingDest ? (
                  <span className="text-[11px] font-semibold text-teal-800 inline-flex items-center gap-1">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    <span>Mengunci titik tujuan ke jalan...</span>
                  </span>
                ) : destinationCoords ? (
                  <span className="text-[11px] font-mono text-emerald-700 font-bold tabular-nums inline-flex items-center gap-1">
                    <Lock className="w-3 h-3" />
                    <span>
                      Pin Tujuan Terkunci: {destinationCoords.lat.toFixed(5)},{' '}
                      {destinationCoords.lng.toFixed(5)}
                    </span>
                  </span>
                ) : destGeocodeNotice ? (
                  <span className="text-[11px] text-amber-800 font-semibold">
                    {destGeocodeNotice}
                  </span>
                ) : (
                  <span className="text-[11px] text-slate-500 font-medium">
                    Ketuk langsung di peta OpenStreetMap atau pilih landmark di bawah
                  </span>
                )}
              </div>

              {!destinationPinLocked && (
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {savedLocations.slice(0, 4).map((loc) => (
                    <button
                      key={`saved-dest-${loc.id}`}
                      type="button"
                      onClick={() => {
                        void snapPointToRoad({ lat: loc.lat, lng: loc.lng }).then(
                          (snapped) => {
                            lockDestWithCoords(
                              { lat: snapped.lat, lng: snapped.lng },
                              loc.address
                            );
                          }
                        );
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
                        void snapPointToRoad({ lat: loc.lat, lng: loc.lng }).then(
                          (snapped) => {
                            lockDestWithCoords(
                              { lat: snapped.lat, lng: snapped.lng },
                              loc.name
                            );
                          }
                        );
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
              )}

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

            {/* Single OpenStreetMap Interactive Map + Geoapify Snap & Polyline */}
            <CustomerInlineDualMap
              serviceType={serviceType}
              pickupCoords={pickupCoords}
              destinationCoords={destinationCoords}
              userCoords={userCoords}
              fallbackCenter={
                activeLandmarks[0]
                  ? { lat: activeLandmarks[0].lat, lng: activeLandmarks[0].lng }
                  : { lat: -2.8886, lng: 103.8414 }
              }
              routePolyline={routePolyline}
              pickupLocked={pickupPinLocked}
              destinationLocked={destinationPinLocked}
              allowFixPickupOnce={isFixingPickupOnce}
              onPickPoint={handleInlineMapPickPoint}
              onRequestGps={onRequestGps}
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

                {missingApiKeyError ? (
                  <p className="text-xs font-semibold text-rose-800 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2 leading-relaxed">
                    {missingApiKeyError}
                  </p>
                ) : isRouteOutOfRange ? (
                  <p className="text-xs font-semibold text-rose-800 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2 leading-relaxed">
                    {OUT_OF_RANGE_MESSAGE}
                  </p>
                ) : (
                  <p className="text-[11px] text-slate-600 leading-relaxed">
                    {hasExactRouteCoords ? (
                      <>
                        Diukur otomatis oleh sistem (
                        <strong>Geoapify Routing (Mode Motor · Nempel Jalan)</strong>
                        ) dari titik jemput &amp; tujuan lalu disimpan ke Firebase. Jarak, pin, dan tarif terkunci otomatis dan tidak dapat diubah manual.
                      </>
                    ) : (
                      'Ketuk langsung di peta OpenStreetMap di atas untuk mengunci titik jemput dan tujuan ke jalan terdekat secara otomatis.'
                    )}
                  </p>
                )}
              </div>

              {calcFeedback && (
                <p className="text-xs font-medium text-amber-900 bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2.5">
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

      {/* Fullscreen Live OpenStreetMap Driver Tracking Modal for Customer */}
      {(() => {
        const trackedOrder = liveTrackingOrder
          ? orders.find((o) => o.id === liveTrackingOrder.id) ||
            latestOrder ||
            liveTrackingOrder
          : null;
        const assignedDriverUid =
          trackedOrder?.driverUid || trackedOrder?.driverId || '';
        const assignedDriverPresence = assignedDriverUid
          ? onlineDrivers.find((d) => d.uid === assignedDriverUid)
          : undefined;
        return (
          <DriverRouteMapModal
            isOpen={Boolean(trackedOrder)}
            role="customer"
            order={trackedOrder}
            driverCoords={
              assignedDriverPresence &&
              isWithinIndonesia(
                assignedDriverPresence.lat,
                assignedDriverPresence.lng
              )
                ? {
                    lat: assignedDriverPresence.lat,
                    lng: assignedDriverPresence.lng,
                  }
                : null
            }
            customerCoords={
              userCoords ||
              trackedOrder?.customerCoords ||
              trackedOrder?.pickupCoords ||
              null
            }
            localGpsCoords={userCoords}
            gpsError={gpsError}
            onRequestGps={onRequestGps}
            onClose={() => setLiveTrackingOrder(null)}
          />
        );
      })()}

      {/* Video Call Driver - Customer (WebRTC STUN+TURN + Firestore Signaling) */}
      <OrderVideoCallModal
        orders={orders}
        localUid={firebaseUser?.uid || ''}
        localRole="customer"
        localPhotoFallback={firebaseUser?.photoURL || ''}
        outgoingRequest={outgoingVcRequest}
        onClearOutgoingRequest={() => setOutgoingVcRequest(null)}
      />

    </div>
  );
}
