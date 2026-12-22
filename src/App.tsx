import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bike,
  Compass,
  Lock,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { AdminPage } from './components/AdminPage';
import { CustomerPage } from './components/CustomerPage';
import { DriverGatePage } from './components/DriverGatePage';
import { DriverPage } from './components/DriverPage';
import { FirebaseAccountBanner } from './components/FirebaseAccountBanner';
import { IntroSplashSequence } from './components/IntroSplashSequence';
import { MubaJekLogo } from './components/MubaJekLogo';
import { useFirebase } from './contexts/FirebaseContext';
import { auth } from './firebase';
import {
  acceptFirestoreOrderTransaction,
  activateDriverGoOrderAdminInFirestore,
  activateDriverMitraPackageInFirestore,
  autoExpireOrderIfNeeded,
  blockDriverPermanentlyInFirestore,
  cancelFirestoreOrderAtomic,
  completeFirestoreOrderAtomic,
  createCustomerReportInFirestore,
  createFirestoreOrderAtomic,
  deactivateDriverGoOrderAdminInFirestore,
  declineFirestoreOrder,
  deleteOrderCompletelyAsAdmin,
  deleteOrdersByCodesAsAdmin,
  deleteShareLinkFromFirestore,
  DriverCloudProfile,
  ensureDefaultAppSettingsInFirestore,
  ensureDefaultDriverPackagesInFirestore,
  expireDriverMitraPackageInFirestore,
  getDriverDetailFromFirestore,
  pickNextPriorityDriver,
  rotateDispatchTurnTransaction,
  saveAppSettingsToFirestore,
  saveDriverIdentityInFirestore,
  saveDriverPackageInFirestore,
  saveDriverProfileInFirestore,
  saveShareLinkToFirestore,
  subscribeAdminShareLinks,
  subscribeAllDriverPackageOrdersForAdmin,
  subscribeAllDriversForAdmin,
  subscribeAllOrdersForAdmin,
  subscribeAllPaymentVerificationsForAdmin,
  subscribeAllUsersForAdmin,
  subscribeAppSettings,
  subscribeCustomerOrders,
  subscribeCustomerReportsForAdmin,
  subscribeDriverAssignedOrders,
  subscribeDriverCancelledDispatch,
  subscribeDriverDeclinedOrders,
  subscribeDriverOpenDispatch,
  subscribeDriverPackages,
  subscribeDriverPaymentVerifications,
  subscribeDriverProfile,
  subscribeOnlineDriversPresence,
  subscribeSingleOpenDispatch,
  syncApprovedVerificationForDriverInFirestore,
  unblockDriverInFirestore,
  updateDriverBlockDirectInFirestore,
  updateDriverGpsInFirestore,
  updateOrderPatokanFieldInFirestore,
  updatePendingOrderFoodItemsAtomic,
  reviewPaymentVerificationAsAdminInFirestore,
} from './services/firestoreSync';
import {
  AdminShareLink,
  AppConfig,
  calculateHaversineDistanceMeters,
  CustomerReport,
  DEFAULT_APP_CONFIG,
  DistanceMeasurementSource,
  DRIVER_GPS_UPDATE_INTERVAL_MS,
  DRIVER_MITRA_PACKAGES,
  DRIVER_TURN_TIMEOUT_MS,
  DriverAccountDetail,
  DriverMitraPackageDefinition,
  DriverPackageOrderRecord,
  getOrderAnchorCoords,
  isDriverMitraAccessActive,
  isFareWithinAutomaticCap,
  isOrderActiveExpired,
  isOrderTerminalOrExpired,
  isOrderWaitingExpired,
  isWaitingOrderStatus,
  isWithinIndonesia,
  LatLngPoint,
  MapProviderChoice,
  MAX_ROUTE_DISTANCE_KM,
  OnlineDriverPresence,
  Order,
  OrderedFoodItem,
  OUT_OF_RANGE_MESSAGE,
  PaidDriverMitraPackageId,
  PatokanFieldKey,
  PaymentMethodChoice,
  PaymentVerificationRecord,
  PesanNamaMakananMinumanItem,
  RegisteredUserRecord,
  ServiceType,
  ShareLinkType,
} from './types/order';
import { calculateFare } from './utils/fare';
import {
  FIRESTORE_SAVE_TIMEOUT_MS,
  formatFirestoreSaveError,
  withFirestoreTimeout,
} from './utils/firestoreWriteGuard';
import { playDriverIncomingSound } from './utils/sound';

type ActivePage = 'customer' | 'driver' | 'admin';

export default function App() {
  const {
    user,
    authReady,
    userProfile,
    signInWithGoogle,
    isCloudAdmin,
    isBlockedDriverAccount,
    triggerBlockedSignOut,
  } = useFirebase();

  const [urlAppMode] = useState<'none' | 'customer' | 'driver' | 'public'>(
    () => {
      const params = new URLSearchParams(window.location.search);
      const mode = (params.get('mode') || '').trim().toLowerCase();
      if (mode === 'customer' || mode === 'driver' || mode === 'public') {
        return mode;
      }
      return 'none';
    }
  );
  const [showIntroSplash, setShowIntroSplash] = useState<boolean>(true);
  const [activePage, setActivePage] = useState<ActivePage>(() =>
    urlAppMode === 'driver' ? 'driver' : 'customer'
  );
  const [config, setConfig] = useState<AppConfig>(DEFAULT_APP_CONFIG);
  const [gmpQuotaExceeded, setGmpQuotaExceeded] = useState<boolean>(false);
  const handleIntroComplete = useCallback(() => {
    setShowIntroSplash(false);
  }, []);

  useEffect(() => {
    const handleQuotaEvent = () => setGmpQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handleQuotaEvent);
    return () => {
      window.removeEventListener('gmp-quota-exceeded', handleQuotaEvent);
    };
  }, []);
  const [cloudCustomerOrders, setCloudCustomerOrders] = useState<Order[]>([]);
  const [cloudDriverAssigned, setCloudDriverAssigned] = useState<Order[]>([]);
  const [cloudOpenDispatch, setCloudOpenDispatch] = useState<Order[]>([]);
  const [cloudCancelledDispatch, setCloudCancelledDispatch] = useState<Order[]>(
    []
  );
  const [cloudTakenByOthers, setCloudTakenByOthers] = useState<Order[]>([]);
  const [onlineDrivers, setOnlineDrivers] = useState<OnlineDriverPresence[]>(
    []
  );
  const [driverPackages, setDriverPackages] = useState<
    DriverMitraPackageDefinition[]
  >(DRIVER_MITRA_PACKAGES);
  const [activeCustomerDispatch, setActiveCustomerDispatch] =
    useState<Order | null>(null);
  const [declinedOrderIds, setDeclinedOrderIds] = useState<Set<string>>(
    new Set()
  );
  const [adminCustomerReports, setAdminCustomerReports] = useState<
    CustomerReport[]
  >([]);
  const [adminShareLinks, setAdminShareLinks] = useState<AdminShareLink[]>([]);
  const [adminAllOrders, setAdminAllOrders] = useState<Order[]>([]);
  const [adminDrivers, setAdminDrivers] = useState<DriverAccountDetail[]>([]);
  const [adminUsers, setAdminUsers] = useState<RegisteredUserRecord[]>([]);
  const [adminPackageOrders, setAdminPackageOrders] = useState<
    DriverPackageOrderRecord[]
  >([]);
  const [adminPaymentVerifications, setAdminPaymentVerifications] = useState<
    PaymentVerificationRecord[]
  >([]);
  const autoExpireAttemptedRef = useRef<Map<string, number>>(new Map());
  const adminSeededRef = useRef<boolean>(false);

  const [driverIsOnline, setDriverIsOnline] = useState<boolean>(false);
  const [driverProfile, setDriverProfile] = useState<DriverCloudProfile | null>(
    null
  );
  const [driverPaymentVerifications, setDriverPaymentVerifications] = useState<
    PaymentVerificationRecord[]
  >([]);
  const [driverName, setDriverName] = useState<string>('');
  const [driverPhone, setDriverPhone] = useState<string>('');
  const [driverOnlineLoaded, setDriverOnlineLoaded] = useState<boolean>(false);
  const [driverOnlineBusy, setDriverOnlineBusy] = useState<boolean>(false);
  const [driverGpsLastSyncedAt, setDriverGpsLastSyncedAt] = useState<
    string | null
  >(null);
  const expireDriverSyncAttemptRef = useRef<number>(0);
  const syncedApprovedVerificationRef = useRef<Set<string>>(new Set());

  const [latestCustomerOrderId, setLatestCustomerOrderId] = useState<
    string | null
  >(null);
  const dismissedCompletedOrderIdsRef = useRef<Set<string>>(new Set());

  // Clean up any legacy browser-local storage keys so Firestore is the single source of truth
  useEffect(() => {
    try {
      localStorage.removeItem('mubajek_local_config_v4');
      localStorage.removeItem('mubajek_latest_order_id_v1');
    } catch {
      // Ignore storage cleanup errors
    }
  }, []);

  // Held strictly in React memory (never persisted to localStorage/sessionStorage)
  const [adminToken, setAdminToken] = useState<string | null>(null);

  // Phone GPS Auto-Detection State
  const [userCoords, setUserCoords] = useState<LatLngPoint | null>(null);
  const [autoPickupAddress, setAutoPickupAddress] = useState<string>('');
  const [gpsStatus, setGpsStatus] = useState<string>('');
  const [gpsError, setGpsError] = useState<string>('');

  const userCoordsRef = useRef<LatLngPoint | null>(null);
  const userProfileRef = useRef<RegisteredUserRecord | null>(null);
  const driverMetaRef = useRef<{ displayName: string; phone: string }>({
    displayName: '',
    phone: '',
  });
  const onlineDriversRef = useRef<OnlineDriverPresence[]>([]);

  useEffect(() => {
    userCoordsRef.current = userCoords;
  }, [userCoords]);

  useEffect(() => {
    userProfileRef.current = userProfile;
  }, [userProfile]);

  useEffect(() => {
    driverMetaRef.current = { displayName: driverName, phone: driverPhone };
  }, [driverName, driverPhone]);

  useEffect(() => {
    onlineDriversRef.current = onlineDrivers;
  }, [onlineDrivers]);

  // Public Share Link verification state
  const [shareCheckStatus, setShareCheckStatus] = useState<
    'none' | 'checking' | 'valid' | 'invalid'
  >(() => {
    const params = new URLSearchParams(window.location.search);
    return params.has('share') || params.has('h') || params.has('sig')
      ? 'checking'
      : 'none';
  });
  const [shareRejectReason, setShareRejectReason] = useState<string>('');
  const [publicChosenRole, setPublicChosenRole] = useState<boolean>(false);

  // Attach Firestore realtime listeners ONLY when auth is ready and user is authenticated
  useEffect(() => {
    if (!authReady || !user) {
      setCloudCustomerOrders([]);
      setCloudDriverAssigned([]);
      setCloudOpenDispatch([]);
      setCloudCancelledDispatch([]);
      setCloudTakenByOthers([]);
      setOnlineDrivers([]);
      setDriverPackages(DRIVER_MITRA_PACKAGES);
      setActiveCustomerDispatch(null);
      setDeclinedOrderIds(new Set());
      setDriverIsOnline(false);
      setDriverProfile(null);
      setDriverPaymentVerifications([]);
      setDriverName('');
      setDriverPhone('');
      setDriverOnlineLoaded(false);
      setDriverGpsLastSyncedAt(null);
      syncedApprovedVerificationRef.current.clear();
      dismissedCompletedOrderIdsRef.current = new Set();
      return;
    }

    if (isCloudAdmin && !adminSeededRef.current) {
      adminSeededRef.current = true;
      void ensureDefaultAppSettingsInFirestore(user, DEFAULT_APP_CONFIG);
      void ensureDefaultDriverPackagesInFirestore(user);
    }

    const unsubSettings = subscribeAppSettings((partial) => {
      setConfig((prev) => ({ ...prev, ...partial }));
    });
    const unsubPackages = subscribeDriverPackages(setDriverPackages);
    const unsubCust = subscribeCustomerOrders(user.uid, (items) => {
      setCloudCustomerOrders(items);
      if (items.length > 0) {
        setLatestCustomerOrderId((prev) => {
          if (prev) {
            const prevOrder = items.find((o) => o.id === prev);
            if (
              prevOrder &&
              prevOrder.status !== 'dibatalkan' &&
              !isOrderWaitingExpired(prevOrder) &&
              !isOrderActiveExpired(prevOrder) &&
              !dismissedCompletedOrderIdsRef.current.has(prevOrder.id)
            ) {
              return prev;
            }
          }
          const activeOrder = items.find((o) => !isOrderTerminalOrExpired(o));
          if (activeOrder) {
            return activeOrder.id;
          }
          const nowTs = Date.now();
          const recentlyCompleted = items.find((o) => {
            if (
              o.status !== 'selesai' ||
              dismissedCompletedOrderIdsRef.current.has(o.id)
            ) {
              return false;
            }
            const doneMs = Date.parse(
              o.completedAt || o.updatedAt || o.createdAt || ''
            );
            return Number.isFinite(doneMs) && nowTs - doneMs <= 5 * 60 * 1000;
          });
          return recentlyCompleted ? recentlyCompleted.id : null;
        });
      } else {
        setLatestCustomerOrderId(null);
      }
    });
    const unsubDrvAssigned = subscribeDriverAssignedOrders(
      user.uid,
      setCloudDriverAssigned
    );
    const unsubDrvCancelled = subscribeDriverCancelledDispatch(
      user.uid,
      setCloudCancelledDispatch
    );
    const unsubDriverProfile = subscribeDriverProfile(user.uid, (profile) => {
      if (
        !isCloudAdmin &&
        (profile.isBlocked === true ||
          profile.accountStatus === 'blocked_permanent')
      ) {
        setDriverIsOnline(false);
        setDriverProfile(profile);
        void triggerBlockedSignOut(
          'Akun driver Anda telah DIBLOKIR PERMANEN oleh Admin MUBA.JEK. Anda tidak dapat login dan tidak dapat menerima orderan lagi selamanya.'
        );
        return;
      }
      const mitraActive = isDriverMitraAccessActive(profile);
      setDriverProfile(profile);
      setDriverIsOnline(profile.isOnline && mitraActive);
      setDriverName(
        profile.displayName ||
          userProfileRef.current?.fullName ||
          user.displayName ||
          user.email?.split('@')[0] ||
          ''
      );
      setDriverPhone(profile.phone || userProfileRef.current?.phone || '');
      if (profile.gpsUpdatedAt) {
        setDriverGpsLastSyncedAt(profile.gpsUpdatedAt);
      }
      setDriverOnlineLoaded(true);

      if (
        profile.mitraPackageType === 'go_order_admin' &&
        !profile.isOnline &&
        (profile.systemButtonUnlocked === true ||
          profile.mitraPackageStatus === 'active')
      ) {
        void deactivateDriverGoOrderAdminInFirestore(user);
      } else if (
        !mitraActive &&
        (profile.mitraPackageStatus === 'active' ||
          profile.systemButtonUnlocked === true ||
          profile.isOnline === true)
      ) {
        const nowMs = Date.now();
        if (nowMs - expireDriverSyncAttemptRef.current > 15_000) {
          expireDriverSyncAttemptRef.current = nowMs;
          void expireDriverMitraPackageInFirestore(user, profile);
        }
      }
    });
    const unsubDeclined = subscribeDriverDeclinedOrders(
      user.uid,
      setDeclinedOrderIds
    );
    const unsubDriverVerif = subscribeDriverPaymentVerifications(
      user.uid,
      setDriverPaymentVerifications
    );
    const unsubPresence = subscribeOnlineDriversPresence(setOnlineDrivers);

    return () => {
      unsubSettings();
      unsubPackages();
      unsubCust();
      unsubDrvAssigned();
      unsubDrvCancelled();
      unsubDriverProfile();
      unsubDeclined();
      unsubDriverVerif();
      unsubPresence();
    };
  }, [authReady, user, isCloudAdmin, triggerBlockedSignOut]);

  // Automatically unlock driver & bridge verified payment record when Admin sets paymentVerifications status = 'approved'
  useEffect(() => {
    if (!authReady || !user || !driverOnlineLoaded || isBlockedDriverAccount) {
      return;
    }
    const approvedVerif = driverPaymentVerifications.find(
      (v) => v.status === 'approved'
    );
    if (!approvedVerif) return;

    const pkgPool =
      driverPackages && driverPackages.length > 0
        ? driverPackages
        : DRIVER_MITRA_PACKAGES;
    const expectedAmt = Math.round(Number(approvedVerif.expectedAmount) || 0);
    const matchedPkg =
      pkgPool.find((p) => p.price === expectedAmt) ||
      DRIVER_MITRA_PACKAGES.find((p) => p.price === expectedAmt) ||
      pkgPool[0] ||
      DRIVER_MITRA_PACKAGES[0];

    const nowMs = Date.now();
    const parsedApprovedMs = Date.parse(
      approvedVerif.updatedAt || approvedVerif.createdAt || ''
    );
    const approvedAtMs = Number.isFinite(parsedApprovedMs)
      ? parsedApprovedMs
      : nowMs;
    if (approvedAtMs + matchedPkg.durationMs <= nowMs) {
      return;
    }

    const alreadyExpiredAfterApproval =
      driverProfile?.mitraPackageStatus === 'expired' &&
      typeof driverProfile.mitraPackageExpiresAtMs === 'number' &&
      driverProfile.mitraPackageExpiresAtMs >= approvedAtMs;
    if (alreadyExpiredAfterApproval) {
      return;
    }

    const needsUnlock = !isDriverMitraAccessActive(driverProfile, nowMs);
    const needsPaymentBridge = Boolean(
      driverProfile?.mitraPackageType !== 'go_order_admin' &&
        !driverProfile?.mitraPaymentId
    );
    if (!needsUnlock && !needsPaymentBridge) {
      return;
    }

    const syncKey = `${approvedVerif.id}:${needsUnlock ? 'u' : ''}:${needsPaymentBridge ? 'p' : ''}`;
    if (syncedApprovedVerificationRef.current.has(syncKey)) {
      return;
    }
    syncedApprovedVerificationRef.current.add(syncKey);

    void syncApprovedVerificationForDriverInFirestore(user, approvedVerif, {
      matchedPkg,
      existingProfile: driverProfile,
      displayName: driverMetaRef.current.displayName,
      phone: driverMetaRef.current.phone,
    }).catch((err) => {
      syncedApprovedVerificationRef.current.delete(syncKey);
      console.error('Gagal sinkronisasi approval admin ke dokumen driver:', err);
    });
  }, [
    authReady,
    user,
    driverOnlineLoaded,
    isBlockedDriverAccount,
    driverProfile,
    driverPaymentVerifications,
    driverPackages,
  ]);

  useEffect(() => {
    if (!userProfile) return;
    setDriverName((prev) => prev || userProfile.fullName || userProfile.displayName || '');
    setDriverPhone((prev) => prev || userProfile.phone || '');
  }, [userProfile]);

  // Automatic Expiration Watch for Driver Mitra Packages (24h / 7d / 30d)
  useEffect(() => {
    if (!authReady || !user || !driverProfile) return;
    if (
      driverProfile.mitraPackageType === 'go_order_admin' ||
      driverProfile.mitraPackageStatus !== 'active'
    ) {
      return;
    }

    const checkPackageExpiry = () => {
      const nowMs = Date.now();
      if (!isDriverMitraAccessActive(driverProfile, nowMs)) {
        if (nowMs - expireDriverSyncAttemptRef.current > 15_000) {
          expireDriverSyncAttemptRef.current = nowMs;
          setDriverIsOnline(false);
          void expireDriverMitraPackageInFirestore(user, driverProfile);
        }
      }
    };

    checkPackageExpiry();
    const timer = window.setInterval(checkPackageExpiry, 5000);
    return () => {
      window.clearInterval(timer);
    };
  }, [authReady, user, driverProfile]);

  // Monitor customer's active waiting order in openDispatch for 3-minute rotation & priority display
  const activeWaitingCustomerOrderId = useMemo(() => {
    const waiting = cloudCustomerOrders.find(
      (o) => isWaitingOrderStatus(o.status) && !isOrderWaitingExpired(o)
    );
    return waiting?.id || null;
  }, [cloudCustomerOrders]);

  useEffect(() => {
    if (!authReady || !user || !activeWaitingCustomerOrderId) {
      setActiveCustomerDispatch(null);
      return;
    }
    const unsub = subscribeSingleOpenDispatch(
      activeWaitingCustomerOrderId,
      setActiveCustomerDispatch
    );
    return () => {
      unsub();
    };
  }, [authReady, user, activeWaitingCustomerOrderId]);

  // Only subscribe to incoming openDispatch queue while driver status in Firestore is GO ONLINE (isOnline=true)
  useEffect(() => {
    if (!authReady || !user || !driverIsOnline) {
      setCloudOpenDispatch([]);
      setCloudTakenByOthers([]);
      return;
    }

    const unsubOpen = subscribeDriverOpenDispatch(
      user.uid,
      ({ openOrders, takenByOthers }) => {
        setCloudOpenDispatch(openOrders);
        setCloudTakenByOthers(takenByOthers);
      }
    );
    return () => {
      unsubOpen();
    };
  }, [authReady, user, driverIsOnline]);

  const detectCurrentCoords = useCallback((): Promise<LatLngPoint | null> => {
    return new Promise((resolve) => {
      if (!navigator.geolocation) {
        const msg =
          'Browser atau HP ini tidak mendukung GPS. Gunakan browser modern dengan GPS aktif.';
        setGpsError(msg);
        setGpsStatus(
          'Browser ini tidak mendukung GPS otomatis. Gunakan tombol Pilih Titik di Peta atau isi alamat manual.'
        );
        resolve(null);
        return;
      }

      setGpsStatus('Mendeteksi koordinat GPS HP secara live...');
      navigator.geolocation.getCurrentPosition(
        async (pos) => {
          const coords: LatLngPoint = {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
          };
          userCoordsRef.current = coords;
          setUserCoords(coords);
          setGpsError('');

          const fallbackAddr = `Lokasi GPS (${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)})`;
          try {
            const res = await fetch(
              `/api/maps/reverse-geocode?lat=${encodeURIComponent(coords.lat)}&lng=${encodeURIComponent(coords.lng)}`
            );
            const data = (await res.json().catch(() => ({}))) as {
              address?: string;
              fallbackLabel?: string;
            };
            const resolved = data.address || data.fallbackLabel || fallbackAddr;
            setAutoPickupAddress(resolved);
            setGpsStatus(`GPS aktif & terdeteksi: ${resolved}`);
          } catch {
            setAutoPickupAddress(fallbackAddr);
            setGpsStatus(
              `GPS aktif (${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}).`
            );
          }
          resolve(coords);
        },
        () => {
          const msg =
            'GPS HP belum aktif atau izin lokasi ditolak. Nyalakan GPS / Lokasi pada HP Anda lalu coba lagi.';
          setGpsError(msg);
          setGpsStatus(
            'Izin lokasi HP belum aktif. Nyalakan GPS agar posisi Anda tersimpan & order terdekat dapat terdeteksi.'
          );
          resolve(null);
        },
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 5000 }
      );
    });
  }, []);

  const requestUserGps = useCallback(() => {
    void detectCurrentCoords();
  }, [detectCurrentCoords]);

  // Automatically ask for phone GPS permission on initial app load
  useEffect(() => {
    requestUserGps();
  }, [requestUserGps]);

  // MANDATORY DRIVER GPS + REALTIME FIRESTORE UPDATE EVERY 10 SECONDS WHILE ONLINE
  useEffect(() => {
    if (!authReady || !user || !driverIsOnline) {
      return;
    }

    let cancelled = false;
    let watchId: number | null = null;

    const pushDriverGpsSnapshot = async (coords: LatLngPoint | null) => {
      if (cancelled || !coords) return;
      if (!isWithinIndonesia(coords.lat, coords.lng)) {
        setGpsError(OUT_OF_RANGE_MESSAGE);
        return;
      }
      try {
        await updateDriverGpsInFirestore(user, {
          isOnline: true,
          displayName:
            driverMetaRef.current.displayName ||
            user.displayName ||
            user.email?.split('@')[0] ||
            'Driver MUBA.JEK',
          phone: driverMetaRef.current.phone,
          coords,
        });
        if (!cancelled) {
          setDriverGpsLastSyncedAt(new Date().toISOString());
          setGpsError('');
        }
      } catch (err) {
        console.error('Gagal update GPS driver ke Firestore:', err);
      }
    };

    const syncNow = () => {
      if (!navigator.geolocation) {
        setGpsError(
          'GPS perangkat tidak tersedia. Driver wajib menggunakan perangkat dengan GPS aktif.'
        );
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          if (cancelled) return;
          const fresh: LatLngPoint = {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
          };
          userCoordsRef.current = fresh;
          setUserCoords(fresh);
          setGpsError('');
          void pushDriverGpsSnapshot(fresh);
        },
        () => {
          if (cancelled) return;
          if (userCoordsRef.current) {
            void pushDriverGpsSnapshot(userCoordsRef.current);
          } else {
            setGpsError(
              'GPS Driver belum aktif! Nyalakan GPS HP Anda agar lokasi driver tersimpan setiap 10 detik ke Firebase.'
            );
          }
        },
        { enableHighAccuracy: true, timeout: 7000, maximumAge: 5000 }
      );
    };

    if (navigator.geolocation) {
      watchId = navigator.geolocation.watchPosition(
        (pos) => {
          if (cancelled) return;
          const fresh: LatLngPoint = {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
          };
          userCoordsRef.current = fresh;
          setUserCoords(fresh);
          setGpsError('');
        },
        () => {
          if (!cancelled && !userCoordsRef.current) {
            setGpsError(
              'Izin GPS wajib diaktifkan selama Driver Online untuk mendeteksi order terdekat.'
            );
          }
        },
        { enableHighAccuracy: true, maximumAge: 5000 }
      );
    }

    syncNow();
    const intervalId = window.setInterval(
      syncNow,
      DRIVER_GPS_UPDATE_INTERVAL_MS
    );

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      if (watchId !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchId);
      }
    };
  }, [authReady, user, driverIsOnline]);

  // AUTO-ROTATE PRIORITY DRIVER AFTER 3 MINUTES (> 180 SECONDS) WITHOUT ACCEPTANCE
  useEffect(() => {
    if (!authReady || !user) return;

    const waitingPool = new Map<string, Order>();
    cloudOpenDispatch.forEach((o) => {
      if (isWaitingOrderStatus(o.status) && !isOrderWaitingExpired(o)) {
        waitingPool.set(o.id, o);
      }
    });
    if (
      activeCustomerDispatch &&
      isWaitingOrderStatus(activeCustomerDispatch.status) &&
      !isOrderWaitingExpired(activeCustomerDispatch)
    ) {
      waitingPool.set(activeCustomerDispatch.id, activeCustomerDispatch);
    }

    if (waitingPool.size === 0) return;

    const checkRotations = () => {
      const now = Date.now();
      const drivers = onlineDriversRef.current;

      waitingPool.forEach((order) => {
        const anchor = getOrderAnchorCoords(order);
        const currentPriorityUid = order.priorityDriverUid || '';

        if (!currentPriorityUid && drivers.length > 0) {
          const picked = pickNextPriorityDriver({
            orderCoords: anchor,
            onlineDrivers: drivers,
            skippedUids: order.skippedDriverUids,
          });
          if (picked) {
            void rotateDispatchTurnTransaction(order.id, {
              nextDriverUid: picked.uid,
              nextDriverName: picked.displayName,
              requireTimeout: false,
            });
          }
          return;
        }

        if (currentPriorityUid && order.turnStartedAt) {
          const startedMs = Date.parse(order.turnStartedAt);
          if (Number.isFinite(startedMs) && now - startedMs >= DRIVER_TURN_TIMEOUT_MS) {
            const nextDriver = pickNextPriorityDriver({
              orderCoords: anchor,
              onlineDrivers: drivers,
              skippedUids: order.skippedDriverUids,
              excludeUid: currentPriorityUid,
            });
            if (nextDriver) {
              void rotateDispatchTurnTransaction(order.id, {
                skipUid: currentPriorityUid,
                nextDriverUid: nextDriver.uid,
                nextDriverName: nextDriver.displayName,
                requireTimeout: true,
              });
            } else {
              void rotateDispatchTurnTransaction(order.id, {
                nextDriverUid: '',
                nextDriverName: '',
                requireTimeout: true,
                resetSkipped: true,
              });
            }
          }
        }
      });
    };

    checkRotations();
    const timer = window.setInterval(checkRotations, 4000);
    return () => {
      window.clearInterval(timer);
    };
  }, [authReady, user, cloudOpenDispatch, activeCustomerDispatch, onlineDrivers]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const hasShareParams =
      params.has('share') || params.has('h') || params.has('sig');
    if (!hasShareParams) {
      setShareCheckStatus('none');
      return;
    }

    const id = params.get('share') || '';
    const h = params.get('h') || '';
    const sig = params.get('sig') || '';

    let active = true;
    const verifyShare = async () => {
      try {
        const res = await fetch(
          `/api/share-links/verify?id=${encodeURIComponent(id)}&h=${encodeURIComponent(h)}&sig=${encodeURIComponent(sig)}`
        );
        const data = (await res.json().catch(() => ({}))) as {
          valid?: boolean;
          reason?: string;
        };
        if (!active) return;
        if (res.ok && data.valid === true) {
          setShareCheckStatus('valid');
        } else {
          setShareCheckStatus('invalid');
          setShareRejectReason(
            data.reason ||
              'Link publik tidak valid atau telah diubah. Akses ditolak.'
          );
        }
      } catch {
        if (!active) return;
        setShareCheckStatus('invalid');
        setShareRejectReason('Gagal memverifikasi keaslian hash SHA-256 link.');
      }
    };
    verifyShare();
    return () => {
      active = false;
    };
  }, []);

  const isDedicatedCustomerMode = urlAppMode === 'customer';
  const isDedicatedDriverMode = urlAppMode === 'driver';
  const isSingleRoleApp = isDedicatedCustomerMode || isDedicatedDriverMode;
  const isPublicShareMode =
    shareCheckStatus === 'valid' || urlAppMode === 'public';

  useEffect(() => {
    if (
      !authReady ||
      !user ||
      !isCloudAdmin ||
      !adminToken ||
      isPublicShareMode ||
      isSingleRoleApp
    ) {
      setAdminCustomerReports([]);
      setAdminShareLinks([]);
      setAdminAllOrders([]);
      setAdminDrivers([]);
      setAdminUsers([]);
      setAdminPackageOrders([]);
      setAdminPaymentVerifications([]);
      return;
    }
    const unsubReports = subscribeCustomerReportsForAdmin(
      setAdminCustomerReports
    );
    const unsubLinks = subscribeAdminShareLinks(setAdminShareLinks);
    const unsubOrders = subscribeAllOrdersForAdmin(setAdminAllOrders);
    const unsubDrivers = subscribeAllDriversForAdmin(setAdminDrivers);
    const unsubUsers = subscribeAllUsersForAdmin(setAdminUsers);
    const unsubPkgOrders = subscribeAllDriverPackageOrdersForAdmin(
      setAdminPackageOrders
    );
    const unsubVerifications = subscribeAllPaymentVerificationsForAdmin(
      setAdminPaymentVerifications
    );
    return () => {
      unsubReports();
      unsubLinks();
      unsubOrders();
      unsubDrivers();
      unsubUsers();
      unsubPkgOrders();
      unsubVerifications();
    };
  }, [
    authReady,
    user,
    isCloudAdmin,
    adminToken,
    isPublicShareMode,
    isSingleRoleApp,
  ]);

  // Lock active screen strictly in dedicated Customer, Driver, or Public Share Mode
  const safeActivePage: ActivePage = isDedicatedCustomerMode
    ? 'customer'
    : isDedicatedDriverMode
      ? 'driver'
      : isPublicShareMode && activePage === 'admin'
        ? 'customer'
        : activePage;

  // Strictly Cloud Firestore orders (zero fake/local-only orders)
  const customerOrders = useMemo(() => {
    return [...cloudCustomerOrders].sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt)
    );
  }, [cloudCustomerOrders]);

  const driverOrders = useMemo(() => {
    const map = new Map<string, Order>();
    // Cancelled open dispatch orders so Driver Riwayat Pesanan stays synced even if customer cancelled before acceptance
    cloudCancelledDispatch.forEach((o) => {
      map.set(o.id, o);
    });
    // Waiting open dispatch orders (excluding ones this driver explicitly declined)
    cloudOpenDispatch.forEach((o) => {
      if (!declinedOrderIds.has(o.id)) {
        map.set(o.id, o);
      }
    });
    // Assigned orders belonging to this driver (full PII details)
    cloudDriverAssigned.forEach((o) => {
      map.set(o.id, o);
    });
    return Array.from(map.values()).sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt)
    );
  }, [
    cloudCancelledDispatch,
    cloudOpenDispatch,
    cloudDriverAssigned,
    declinedOrderIds,
  ]);

  // National Launch Auto-Expiration Rule:
  // 1) Waiting ('mencari-driver' / 'menunggu') > 15 minutes -> automatically cancel ('dibatalkan')
  // 2) Active driver-accepted ('diterima driver' / 'diproses') > 3 hours -> automatically complete ('selesai')
  useEffect(() => {
    if (!authReady || !user) return;

    const runExpirationSweep = () => {
      const nowMs = Date.now();
      const combined = new Map<string, Order>();
      cloudCustomerOrders.forEach((o) => combined.set(o.id, o));
      cloudDriverAssigned.forEach((o) => combined.set(o.id, o));
      cloudOpenDispatch.forEach((o) => combined.set(o.id, o));
      adminAllOrders.forEach((o) => combined.set(o.id, o));

      combined.forEach((order) => {
        if (
          !isOrderWaitingExpired(order, nowMs) &&
          !isOrderActiveExpired(order, nowMs)
        ) {
          return;
        }
        const lastAttempt = autoExpireAttemptedRef.current.get(order.id) || 0;
        if (nowMs - lastAttempt < 30_000) return;
        autoExpireAttemptedRef.current.set(order.id, nowMs);
        void autoExpireOrderIfNeeded(order);
      });
    };

    runExpirationSweep();
    const timer = window.setInterval(runExpirationSweep, 15_000);
    return () => {
      window.clearInterval(timer);
    };
  }, [
    authReady,
    user,
    cloudCustomerOrders,
    cloudDriverAssigned,
    cloudOpenDispatch,
    adminAllOrders,
  ]);

  const handleSaveConfig = async (nextConfig: AppConfig): Promise<boolean> => {
    if (!adminToken || isPublicShareMode || !user || !isCloudAdmin) {
      return false;
    }
    const savedConfig = await withFirestoreTimeout(
      saveAppSettingsToFirestore(user, nextConfig),
      FIRESTORE_SAVE_TIMEOUT_MS
    );
    setConfig(savedConfig);
    return true;
  };

  const handleResetConfig = async (): Promise<boolean> => {
    if (!adminToken || isPublicShareMode || !user || !isCloudAdmin) {
      return false;
    }
    await withFirestoreTimeout(
      saveAppSettingsToFirestore(user, DEFAULT_APP_CONFIG),
      FIRESTORE_SAVE_TIMEOUT_MS
    );
    setConfig(DEFAULT_APP_CONFIG);
    return true;
  };

  const handleCreateOrder = async (payload: {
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
  }): Promise<Order | null> => {
    let activeUser = user || auth.currentUser;
    if (!activeUser) {
      activeUser = await signInWithGoogle('customer');
    }
    if (!activeUser) return null;

    const liveCustomerCoords =
      payload.customerCoords ||
      userCoordsRef.current ||
      (await detectCurrentCoords()) ||
      payload.pickupCoords;

    const orderAnchorCoords = payload.pickupCoords || liveCustomerCoords;
    const initialPriorityDriver = pickNextPriorityDriver({
      orderCoords: orderAnchorCoords,
      onlineDrivers: onlineDriversRef.current,
    });

    const lockedFare = calculateFare(payload.distanceKm);
    if (
      !payload.pickupCoords ||
      !payload.destinationCoords ||
      !isWithinIndonesia(payload.pickupCoords.lat, payload.pickupCoords.lng) ||
      !isWithinIndonesia(payload.destinationCoords.lat, payload.destinationCoords.lng) ||
      payload.distanceKm > MAX_ROUTE_DISTANCE_KM ||
      !isFareWithinAutomaticCap(payload.distanceKm, lockedFare)
    ) {
      throw new Error(OUT_OF_RANGE_MESSAGE);
    }
    const now = new Date().toISOString();
    const orderId = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const orderNumber = Math.floor(1000 + Math.random() * 9000);
    const created: Order = {
      id: orderId,
      orderCode: `MJ-${orderNumber}`,
      customerUid: activeUser.uid,
      customerId: activeUser.uid,
      customerNama: payload.customerName,
      driverUid: '',
      driverId: null,
      driverName: '',
      driverPhone: '',
      serviceType: payload.serviceType,
      cityName: payload.cityName,
      customerName: payload.customerName,
      customerPhone: payload.customerPhone || '',
      pickupAddress: payload.pickupAddress,
      destinationAddress: payload.destinationAddress,
      destAddress: payload.destAddress || payload.destinationAddress,
      pickupCoords: payload.pickupCoords || liveCustomerCoords,
      destinationCoords: payload.destinationCoords,
      customerCoords: liveCustomerCoords,
      restoLat: (payload.pickupCoords || liveCustomerCoords)?.lat,
      restoLng: (payload.pickupCoords || liveCustomerCoords)?.lng,
      distanceKm: payload.distanceKm,
      distanceKM: payload.distanceKm,
      jarakKM: payload.distanceKm,
      distanceSource: payload.distanceSource || 'haversine_gps',
      mapyangdipakai:
        payload.mapProvider === 'Google' || payload.mapyangdipakai === 'Google'
          ? 'Google'
          : 'osm',
      mapProvider:
        payload.mapProvider === 'Google' || payload.mapyangdipakai === 'Google'
          ? 'Google'
          : 'osm',
      measurementId: `meas_${orderId}`,
      distanceProof: payload.distanceProof,
      fareAmount: lockedFare,
      price: lockedFare,
      ongkosKirim: lockedFare,
      priceLocked: true,
      foodItems: payload.foodItems,
      foodTotalAmount: payload.foodTotalAmount,
      pesanNamaMakananMinuman: payload.pesanNamaMakananMinuman,
      pesanManual: payload.pesanManual,
      totalBayar: payload.foodTotalAmount + lockedFare,
      statusOrder: 'menunggu',
      sourceMenu: payload.sourceMenu,
      deliveryNote: payload.deliveryNote,
      serviceFeeAmount: payload.serviceFeeAmount,
      serviceFeePaid: true,
      paymentProofUrl: payload.paymentProofUrl,
      paymentProofStatus: payload.paymentProofStatus || 'verified-strict',
      paymentMethod: payload.paymentMethod,
      mencariPesan: 'sekarang',
      status: 'mencari-driver',
      createdAt: now,
      ...(payload.patokanJemputBike
        ? { patokanJemputBike: payload.patokanJemputBike }
        : {}),
      ...(payload.patokanTujuanBike
        ? { patokanTujuanBike: payload.patokanTujuanBike }
        : {}),
      ...(payload.patokanRestoGoFood
        ? { patokanRestoGoFood: payload.patokanRestoGoFood }
        : {}),
      ...(payload.patokanTujuanGoFood
        ? { patokanTujuanGoFood: payload.patokanTujuanGoFood }
        : {}),
    };

    await createFirestoreOrderAtomic(activeUser, created, initialPriorityDriver);

    setLatestCustomerOrderId(created.id);
    return created;
  };

  const handleUpdatePendingFoodOrder = async (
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
  ): Promise<{
    orderId: string;
    foodTotalAmount: number;
    fareAmount: number;
    totalBayar: number;
  }> => {
    let activeUser = user || auth.currentUser;
    if (!activeUser) {
      activeUser = await signInWithGoogle('customer');
    }
    if (!activeUser) {
      throw new Error('AUTH_REQUIRED');
    }
    return updatePendingOrderFoodItemsAtomic(activeUser, orderId, payload);
  };

  const handleSaveOrderPatokan = async (
    orderId: string,
    fieldKey: PatokanFieldKey,
    patokanValue: string
  ): Promise<{ orderId: string; fieldKey: PatokanFieldKey; savedValue: string }> => {
    let activeUser = user || auth.currentUser;
    if (!activeUser) {
      activeUser = await signInWithGoogle('customer');
    }
    if (!activeUser) {
      throw new Error('AUTH_REQUIRED');
    }
    return withFirestoreTimeout(
      updateOrderPatokanFieldInFirestore(activeUser, orderId, fieldKey, patokanValue),
      FIRESTORE_SAVE_TIMEOUT_MS
    );
  };

  const handleAcceptOrder = async (
    orderId: string,
    dName: string,
    dPhone: string
  ): Promise<{ ok: boolean; error?: string }> => {
    let activeUser = user || auth.currentUser;
    if (!activeUser) {
      activeUser = await signInWithGoogle('driver');
    }
    if (!activeUser) {
      return {
        ok: false,
        error: 'Login akun driver diperlukan untuk menerima order.',
      };
    }

    if (!isDriverMitraAccessActive(driverProfile)) {
      return {
        ok: false,
        error:
          'Tombol GO ONLINE masih terkunci! Beli Paket Hemat (Paket MINI / HEMAT / JUARA) dan unggah bukti pembayaran sah, atau gunakan tombol GO ORDER khusus Admin.',
      };
    }

    const effectiveDriverName =
      dName.trim() ||
      driverProfile?.displayName ||
      userProfile?.fullName ||
      activeUser.displayName ||
      'Driver MUBA.JEK';
    const effectiveDriverPhone =
      dPhone.trim() ||
      driverProfile?.phone ||
      userProfile?.phone ||
      activeUser.phoneNumber ||
      '';

    const driverLiveCoords: LatLngPoint | null =
      userCoordsRef.current ||
      (typeof driverProfile?.driverLat === 'number' &&
      typeof driverProfile?.driverLng === 'number' &&
      isWithinIndonesia(driverProfile.driverLat, driverProfile.driverLng)
        ? { lat: driverProfile.driverLat, lng: driverProfile.driverLng }
        : null);

    if (!driverLiveCoords) {
      void detectCurrentCoords();
    }

    if (
      driverLiveCoords &&
      !isWithinIndonesia(driverLiveCoords.lat, driverLiveCoords.lng)
    ) {
      return {
        ok: false,
        error: OUT_OF_RANGE_MESSAGE,
      };
    }

    const targetOrder = driverOrders.find((o) => o.id === orderId);
    if (
      targetOrder &&
      (targetOrder.distanceKm > MAX_ROUTE_DISTANCE_KM ||
        !isFareWithinAutomaticCap(targetOrder.distanceKm, targetOrder.fareAmount) ||
        (targetOrder.pickupCoords &&
          !isWithinIndonesia(
            targetOrder.pickupCoords.lat,
            targetOrder.pickupCoords.lng
          )) ||
        (targetOrder.destinationCoords &&
          !isWithinIndonesia(
            targetOrder.destinationCoords.lat,
            targetOrder.destinationCoords.lng
          )))
    ) {
      return {
        ok: false,
        error: OUT_OF_RANGE_MESSAGE,
      };
    }
    const targetAnchor = targetOrder
      ? getOrderAnchorCoords(targetOrder)
      : undefined;
    const distanceMeters =
      driverLiveCoords && targetAnchor
        ? calculateHaversineDistanceMeters(driverLiveCoords, targetAnchor)
        : null;

    try {
      await acceptFirestoreOrderTransaction(
        activeUser,
        orderId,
        effectiveDriverName,
        effectiveDriverPhone,
        driverLiveCoords,
        distanceMeters,
        new Set(onlineDriversRef.current.map((d) => d.uid))
      );
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === OUT_OF_RANGE_MESSAGE) {
        return {
          ok: false,
          error: OUT_OF_RANGE_MESSAGE,
        };
      }
      if (msg === 'ORDER_ALREADY_TAKEN' || msg === 'ORDER_NOT_FOUND') {
        const takenBy = (err as Error & { takenBy?: string }).takenBy;
        return {
          ok: false,
          error: `Order ini sudah berhasil diterima oleh ${
            takenBy || 'driver lain'
          } dan terkunci. Harap sabar menunggu orderan terbaru dari customer yang lain.`,
        };
      }
      if (msg === 'TURN_LOCKED_OTHER_DRIVER') {
        const holder =
          (err as Error & { priorityDriverName?: string }).priorityDriverName ||
          'driver terdekat';
        return {
          ok: false,
          error: `Order sedang diprioritaskan ke ${holder}. Otomatis beralih ke Anda jika tidak diambil dalam 3 menit.`,
        };
      }
      if (msg === 'DRIVER_PHONE_REQUIRED') {
        return {
          ok: false,
          error: 'No. HP / WhatsApp driver wajib diisi terlebih dahulu.',
        };
      }
      if (msg === 'DRIVER_PERMANENTLY_BLOCKED') {
        setDriverIsOnline(false);
        void triggerBlockedSignOut();
        return {
          ok: false,
          error:
            'Akun driver Anda telah DIBLOKIR PERMANEN oleh Admin. Anda tidak dapat login dan tidak dapat menerima orderan lagi selamanya.',
        };
      }
      if (msg === 'DRIVER_MITRA_LOCKED') {
        setDriverIsOnline(false);
        return {
          ok: false,
          error:
            'Tombol GO ONLINE terkunci sistem! Silakan beli Paket Hemat Mitra MUBA.JEK atau aktifkan GO ORDER Admin.',
        };
      }
      let detailedError = '';
      if (msg.startsWith('{')) {
        try {
          const parsed = JSON.parse(msg) as { error?: string };
          detailedError = parsed.error || '';
        } catch {
          detailedError = msg;
        }
      } else {
        detailedError = msg;
      }
      return {
        ok: false,
        error: detailedError
          ? `Gagal menerima order: ${detailedError}`
          : 'Gagal menerima order. Pastikan status Anda GO ONLINE dan koneksi internet stabil.',
      };
    }
  };

  const handleDeclineOrder = async (orderId: string): Promise<void> => {
    if (!user) return;
    await declineFirestoreOrder(user, orderId);

    const target = cloudOpenDispatch.find((o) => o.id === orderId);
    if (target && target.priorityDriverUid === user.uid) {
      const nextDriver = pickNextPriorityDriver({
        orderCoords: getOrderAnchorCoords(target),
        onlineDrivers: onlineDriversRef.current,
        skippedUids: target.skippedDriverUids,
        excludeUid: user.uid,
      });
      await rotateDispatchTurnTransaction(orderId, {
        skipUid: user.uid,
        nextDriverUid: nextDriver?.uid || '',
        nextDriverName: nextDriver?.displayName || '',
        requireTimeout: false,
      });
    }
  };

  const handleCompleteOrder = async (orderId: string): Promise<void> => {
    let activeUser = user || auth.currentUser;
    if (!activeUser) {
      activeUser = await signInWithGoogle('driver');
    }
    if (!activeUser) {
      throw new Error('Login akun driver diperlukan untuk menyelesaikan order.');
    }
    await completeFirestoreOrderAtomic(activeUser, orderId);
  };

  const handleCancelOrder = async (
    orderId: string,
    reason?: string
  ): Promise<void> => {
    let activeUser = user || auth.currentUser;
    if (!activeUser) {
      activeUser = await signInWithGoogle('customer');
    }
    if (!activeUser) {
      throw new Error('Silakan login akun terlebih dahulu untuk membatalkan order.');
    }
    await cancelFirestoreOrderAtomic(activeUser, orderId, reason);
    if (latestCustomerOrderId === orderId) {
      setLatestCustomerOrderId(null);
    }
  };

  const handleSaveDriverProfile = async (
    nextName: string,
    nextPhone: string
  ): Promise<{ displayName: string; phone: string }> => {
    let activeUser = user || auth.currentUser;
    if (!activeUser) {
      activeUser = await signInWithGoogle('driver');
    }
    if (!activeUser) {
      throw new Error(
        'Login akun Google driver diperlukan sebelum menyimpan data ke Firestore.'
      );
    }
    const saved = await withFirestoreTimeout(
      saveDriverIdentityInFirestore(activeUser, nextName, nextPhone),
      FIRESTORE_SAVE_TIMEOUT_MS
    );
    setDriverName(saved.displayName);
    setDriverPhone(saved.phone);
    setDriverProfile((prev) =>
      prev
        ? {
            ...prev,
            displayName: saved.displayName,
            phone: saved.phone,
          }
        : prev
    );
    return saved;
  };

  const handleResetLatestOrder = () => {
    if (latestCustomerOrderId) {
      dismissedCompletedOrderIdsRef.current.add(latestCustomerOrderId);
    }
    const nextActive = cloudCustomerOrders.find(
      (o) =>
        o.id !== latestCustomerOrderId && !isOrderTerminalOrExpired(o)
    );
    setLatestCustomerOrderId(nextActive ? nextActive.id : null);
  };

  const pendingOrders = driverOrders.filter(
    (o) => isWaitingOrderStatus(o.status) && !isOrderWaitingExpired(o)
  );
  const pendingCount = driverIsOnline ? pendingOrders.length : 0;

  const handleToggleDriverOnline = async () => {
    if (isBlockedDriverAccount || driverOnlineBusy) return;
    setDriverOnlineBusy(true);
    try {
      let activeUser = user || auth.currentUser;
      if (!activeUser) {
        activeUser = await signInWithGoogle('driver');
      }
      if (!activeUser) {
        setGpsError(
          'Login akun Google driver diperlukan sebelum mengubah status GO ONLINE.'
        );
        return;
      }

      const nextOnline = user ? !driverIsOnline : true;
      if (!nextOnline && driverProfile?.mitraPackageType === 'go_order_admin') {
        // Going OFFLINE while in GO ORDER mode: deactivate GO ORDER and lock system buttons
        await withFirestoreTimeout(
          deactivateDriverGoOrderAdminInFirestore(activeUser),
          FIRESTORE_SAVE_TIMEOUT_MS
        );
        setDriverIsOnline(false);
        return;
      }

      if (nextOnline && !isDriverMitraAccessActive(driverProfile)) {
        setGpsError(
          'Tombol GO ONLINE terkunci otomatis! Beli Paket Hemat (MINI / HEMAT / JUARA) dan upload bukti bayar sah hingga Tombol Terkunci Sistem terbuka, atau aktifkan GO ORDER khusus Admin.'
        );
        return;
      }

      let liveCoords = userCoordsRef.current;

      if (nextOnline) {
        liveCoords = liveCoords || (await detectCurrentCoords());
        if (!liveCoords) {
          setGpsError(
            'Driver wajib menyalakan GPS HP terlebih dulu sebelum GO ONLINE untuk mendeteksi jarak order terdekat!'
          );
          return;
        }
        if (!isWithinIndonesia(liveCoords.lat, liveCoords.lng)) {
          setGpsError(OUT_OF_RANGE_MESSAGE);
          return;
        }
      }

      await withFirestoreTimeout(
        saveDriverProfileInFirestore(activeUser, {
          isOnline: nextOnline,
          displayName:
            driverName ||
            activeUser.displayName ||
            activeUser.email?.split('@')[0] ||
            'Driver MUBA.JEK',
          phone: driverPhone,
          coords: liveCoords,
        }),
        FIRESTORE_SAVE_TIMEOUT_MS
      );
      if (nextOnline && liveCoords) {
        setDriverGpsLastSyncedAt(new Date().toISOString());
      }
      setDriverProfile((prev) =>
        prev
          ? {
              ...prev,
              isOnline: nextOnline,
            }
          : prev
      );
      setDriverIsOnline(nextOnline);
    } catch (err) {
      const parsed = formatFirestoreSaveError(err);
      setGpsError(parsed.userMessage);
    } finally {
      setDriverOnlineBusy(false);
    }
  };

  const handleActivateDriverPackage = async (payload: {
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
  }): Promise<void> => {
    let activeUser = user || auth.currentUser;
    if (!activeUser) {
      activeUser = await signInWithGoogle('driver');
    }
    if (!activeUser) {
      throw new Error(
        'Login Google diperlukan untuk membuka Tombol Terkunci Sistem.'
      );
    }

    const liveCoords =
      userCoordsRef.current ||
      (await Promise.race([
        detectCurrentCoords(),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
      ]));
    const canAutoOnline = Boolean(
      liveCoords && isWithinIndonesia(liveCoords.lat, liveCoords.lng)
    );
    const displayNameToUse =
      driverName ||
      activeUser.displayName ||
      activeUser.email?.split('@')[0] ||
      'Driver MUBA.JEK';

    await activateDriverMitraPackageInFirestore(activeUser, {
      ...payload,
      displayName: displayNameToUse,
      phone: driverPhone,
      coords: liveCoords,
      autoOnline: canAutoOnline,
    });

    setDriverProfile((prev) => ({
      ...(prev || {
        isOnline: false,
        displayName: displayNameToUse,
        phone: driverPhone,
      }),
      displayName: displayNameToUse,
      phone: driverPhone || prev?.phone || '',
      isOnline: canAutoOnline,
      systemButtonUnlocked: true,
      mitraPackageType: payload.packageId,
      mitraPackageStatus: 'active',
      mitraPackagePurchasedAt: payload.purchasedAt,
      mitraPackageExpiresAt: payload.expiresAt,
      mitraPackageExpiresAtMs: payload.expiresAtMs,
      mitraPaymentId: payload.paymentId,
      ...(payload.buktiPembayaranUrl
        ? { bukti_pembayaran: payload.buktiPembayaranUrl }
        : {}),
      goOrderProofSig: '',
      mitraVerificationMessage:
        'Selamat.! ANDA sudah resmi sebagai MITRA MUBA.JEK.',
      ...(canAutoOnline && liveCoords
        ? {
            driverLat: liveCoords.lat,
            driverLng: liveCoords.lng,
            gpsUpdatedAt: new Date().toISOString(),
          }
        : {}),
    }));
    setDriverOnlineLoaded(true);
    setDriverIsOnline(canAutoOnline);
    if (canAutoOnline) {
      setDriverGpsLastSyncedAt(new Date().toISOString());
    }
  };

  const handleActivateGoOrderAdmin = async (payload: {
    activatedAt: string;
    goOrderProofSig: string;
  }): Promise<void> => {
    let activeUser = user || auth.currentUser;
    if (!activeUser) {
      activeUser = await signInWithGoogle('driver');
    }
    if (!activeUser) {
      throw new Error('Login Google diperlukan untuk mengaktifkan GO ORDER Admin.');
    }

    const liveCoords = userCoordsRef.current || (await detectCurrentCoords());
    const canAutoOnline = Boolean(
      liveCoords && isWithinIndonesia(liveCoords.lat, liveCoords.lng)
    );

    await activateDriverGoOrderAdminInFirestore(activeUser, {
      ...payload,
      displayName:
        driverName ||
        activeUser.displayName ||
        activeUser.email?.split('@')[0] ||
        'Admin MUBA.JEK',
      phone: driverPhone,
      coords: liveCoords,
      autoOnline: canAutoOnline,
    });
    if (canAutoOnline) {
      setDriverIsOnline(true);
      setDriverGpsLastSyncedAt(new Date().toISOString());
    }
  };

  const handleDeactivateGoOrderAdmin = async (): Promise<void> => {
    let activeUser = user || auth.currentUser;
    if (!activeUser) return;
    setDriverIsOnline(false);
    await deactivateDriverGoOrderAdminInFirestore(activeUser);
  };

  const handleReportDriver = async (payload: {
    customerName: string;
    driverUid: string;
    driverName: string;
    driverPhone?: string;
    orderId?: string;
    orderCode: string;
    reportContent: string;
  }): Promise<boolean> => {
    let activeUser = user || auth.currentUser;
    if (!activeUser) {
      activeUser = await signInWithGoogle('customer');
    }
    if (!activeUser) return false;
    await createCustomerReportInFirestore(activeUser, payload);
    return true;
  };

  const handleLoadDriverDetail = async (
    driverUid: string,
    fallback?: { driverName?: string; driverPhone?: string }
  ): Promise<DriverAccountDetail | null> => {
    return getDriverDetailFromFirestore(driverUid, fallback);
  };

  const handleBlockDriverPermanently = async (
    report: CustomerReport
  ): Promise<void> => {
    if (!user || !isCloudAdmin) {
      throw new Error('ADMIN_AUTH_REQUIRED');
    }
    await blockDriverPermanentlyInFirestore(user, report);
  };

  const handleUnblockDriver = async (
    report: CustomerReport
  ): Promise<void> => {
    if (!user || !isCloudAdmin) {
      throw new Error('ADMIN_AUTH_REQUIRED');
    }
    await unblockDriverInFirestore(user, report);
  };

  const handleCreateShareLink = async (payload: {
    id: string;
    linkType: ShareLinkType;
    title: string;
    url: string;
  }): Promise<AdminShareLink | null> => {
    const activeUser = user || auth.currentUser;
    if (!activeUser || !isCloudAdmin) {
      throw new Error('ADMIN_AUTH_REQUIRED');
    }
    return saveShareLinkToFirestore(activeUser, payload);
  };

  const handleDeleteShareLink = async (linkId: string): Promise<void> => {
    if (!user || !isCloudAdmin) {
      throw new Error('ADMIN_AUTH_REQUIRED');
    }
    await deleteShareLinkFromFirestore(linkId);
  };

  const handleDeleteOrderAsAdmin = async (
    orderId: string,
    measurementId?: string
  ): Promise<void> => {
    if (!user || !isCloudAdmin) {
      throw new Error('ADMIN_AUTH_REQUIRED');
    }
    await deleteOrderCompletelyAsAdmin(orderId, measurementId);
  };

  const handleDeleteTestOrdersAsAdmin = async (
    codes: string[]
  ): Promise<{ deletedCount: number; matchedCodes: string[] }> => {
    if (!user || !isCloudAdmin) {
      throw new Error('ADMIN_AUTH_REQUIRED');
    }
    return deleteOrdersByCodesAsAdmin(codes);
  };

  const handleRunAutoCleanup = async (): Promise<number> => {
    if (!user || !isCloudAdmin) {
      throw new Error('ADMIN_AUTH_REQUIRED');
    }
    const nowMs = Date.now();
    let updatedCount = 0;
    for (const order of adminAllOrders) {
      if (
        isOrderWaitingExpired(order, nowMs) ||
        isOrderActiveExpired(order, nowMs)
      ) {
        const ok = await autoExpireOrderIfNeeded(order);
        if (ok) updatedCount += 1;
      }
    }
    return updatedCount;
  };

  const handleSaveDriverPackageAsAdmin = async (
    pkg: DriverMitraPackageDefinition
  ): Promise<void> => {
    if (!user || !isCloudAdmin) {
      throw new Error('ADMIN_AUTH_REQUIRED');
    }
    await saveDriverPackageInFirestore(user, pkg);
  };

  const handleToggleDirectDriverBlock = async (
    driverUid: string,
    options: { block: boolean; driverName?: string; reason?: string }
  ): Promise<void> => {
    if (!user || !isCloudAdmin) {
      throw new Error('ADMIN_AUTH_REQUIRED');
    }
    await updateDriverBlockDirectInFirestore(user, driverUid, options);
  };

  const handleReviewPaymentVerificationAsAdmin = async (
    verification: PaymentVerificationRecord,
    decision: 'approved' | 'rejected'
  ): Promise<void> => {
    if (!user || !isCloudAdmin) {
      throw new Error('ADMIN_AUTH_REQUIRED');
    }
    const matchedDriver = adminDrivers.find((d) => d.uid === verification.uid);
    const matchedUser = adminUsers.find((u) => u.uid === verification.uid);
    await reviewPaymentVerificationAsAdminInFirestore(
      verification,
      decision,
      {
        displayName:
          matchedDriver?.displayName ||
          matchedUser?.fullName ||
          matchedUser?.displayName,
        phone: matchedDriver?.phone || matchedUser?.phone,
      },
      driverPackages
    );
  };

  const handleSwitchToDriver = () => {
    setActivePage('driver');
    if (driverIsOnline && pendingOrders.length > 0) {
      playDriverIncomingSound(pendingOrders[0]?.serviceType);
    }
  };

  // Tampered or Invalid Public Share Link Screen
  if (shareCheckStatus === 'checking') {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-8 max-w-md w-full text-center space-y-3 shadow-xs">
          <ShieldCheck className="w-10 h-10 text-teal-700 mx-auto animate-pulse" />
          <h1 className="text-lg font-extrabold text-slate-900">
            Memverifikasi Keaslian Link SHA-256...
          </h1>
          <p className="text-xs text-slate-500">
            Memeriksa integritas link publik di log hash-chain resmi {config.appName}.
          </p>
        </div>
      </div>
    );
  }

  if (shareCheckStatus === 'invalid') {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="bg-white border border-rose-200 rounded-2xl p-7 max-w-md w-full text-center space-y-4 shadow-sm">
          <div className="w-14 h-14 rounded-2xl bg-rose-50 text-rose-700 flex items-center justify-center mx-auto">
            <AlertTriangle className="w-7 h-7" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-xl font-extrabold text-slate-900">
              Link Tidak Valid &amp; Ditolak
            </h1>
            <p className="text-xs sm:text-sm text-rose-700 font-medium leading-relaxed">
              {shareRejectReason}
            </p>
          </div>
          <p className="text-xs text-slate-500">
            Minta link resmi terbaru dari pengirim tanpa mengubah karakter apa pun pada alamat tautan.
          </p>
        </div>
      </div>
    );
  }

  // Screen 1 -> Screen 2 automatic transition before entering Customer / Driver / Admin screen
  if (showIntroSplash) {
    return (
      <IntroSplashSequence
        appName={config.appName}
        logoUrl={config.logoUrl}
        onComplete={handleIntroComplete}
      />
    );
  }

  // Dedicated 2-Choice Portal Screen when opening a valid Public Share Link
  if (isPublicShareMode && !publicChosenRole) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-4">
        <div className="bg-white border border-slate-200 rounded-3xl p-6 sm:p-8 max-w-lg w-full shadow-sm space-y-6 text-center">
          <div className="flex flex-col items-center space-y-3">
            <MubaJekLogo
              size="lg"
              showWordmark={false}
              logoUrl={config.logoUrl}
              appName={config.appName}
            />
            <div>
              <p className="text-xs font-bold text-teal-800 tracking-wide">
                LINK PUBLIK TERVERIFIKASI SHA-256
              </p>
              <h1 className="text-2xl font-extrabold text-slate-900 mt-1">
                Selamat Datang di {config.appName}
              </h1>
              <p className="text-xs sm:text-sm text-slate-600 mt-1">
                Silakan pilih masuk sebagai Penumpang atau Driver untuk melanjutkan
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <button
              type="button"
              onClick={() => {
                setActivePage('customer');
                setPublicChosenRole(true);
              }}
              className="min-h-[88px] p-5 rounded-2xl bg-teal-700 hover:bg-teal-800 text-white font-extrabold text-sm flex flex-col items-center justify-center gap-2 shadow-md shadow-teal-900/15 transition-all"
            >
              <UserCheck className="w-6 h-6" />
              <span>LOGIN CUSTOMER</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setActivePage('driver');
                setPublicChosenRole(true);
                if (driverIsOnline && pendingOrders.length > 0)
                  playDriverIncomingSound(pendingOrders[0]?.serviceType);
              }}
              className="min-h-[88px] p-5 rounded-2xl bg-white hover:bg-teal-50 text-teal-900 border-2 border-teal-700 font-extrabold text-sm flex flex-col items-center justify-center gap-2 transition-all"
            >
              <Bike className="w-6 h-6 text-teal-700" />
              <span>LOGIN DRIVER</span>
            </button>
          </div>

          <div className="pt-3 border-t border-slate-100 flex items-center justify-center gap-1.5 text-[11px] text-slate-500">
            <Lock className="w-3.5 h-3.5 text-teal-700" />
            <span>Akses Publik Terkunci · Menu Admin &amp; Pengaturan Dinonaktifkan</span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col animate-splash-enter">
      {gmpQuotaExceeded && (
        <div
          role="alert"
          className="sticky top-0 z-50 bg-amber-50 border-b border-amber-300 px-4 py-2 text-xs text-amber-950 flex items-center justify-between gap-3 shadow-xs"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
            <span className="font-semibold">
              Kuota Google Maps API tercapai atau dibatasi. Anda tetap dapat memakai peta utama OpenStreetMap.{' '}
              <a
                href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
                target="_blank"
                rel="noopener noreferrer"
                className="underline font-bold text-teal-800 hover:text-teal-950"
              >
                Info kuota Google Maps
              </a>
            </span>
          </div>
          <button
            type="button"
            onClick={() => setGmpQuotaExceeded(false)}
            className="px-2.5 py-1 rounded-lg bg-white border border-amber-300 text-amber-950 font-bold hover:bg-amber-100 shrink-0"
          >
            Tutup
          </button>
        </div>
      )}

      {/* Top Navigation Bar */}
      <header className="bg-white/95 backdrop-blur-md border-b border-slate-200 md:sticky md:top-0 z-30">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-[72px] flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => {
              if (!isSingleRoleApp) {
                setActivePage('customer');
              }
            }}
            className="text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 rounded-lg"
          >
            <MubaJekLogo
              size="sm"
              logoUrl={config.logoUrl}
              appName={config.appName}
            />
          </button>

          {!isSingleRoleApp && (
            <nav className="hidden md:flex items-center gap-6 text-sm font-semibold text-slate-600">
              <button
                type="button"
                onClick={() => setActivePage('customer')}
                className={`py-1.5 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  safeActivePage === 'customer'
                    ? 'text-teal-800 border-teal-700'
                    : 'border-transparent hover:text-slate-900'
                }`}
              >
                {isPublicShareMode ? 'Login Customer' : 'Halaman Customer'}
              </button>
              <button
                type="button"
                onClick={handleSwitchToDriver}
                className={`py-1.5 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  safeActivePage === 'driver'
                    ? 'text-teal-800 border-teal-700'
                    : 'border-transparent hover:text-slate-900'
                }`}
              >
                {isPublicShareMode ? 'Login Driver' : 'Halaman Driver'}
                {pendingCount > 0 ? ` (${pendingCount})` : ''}
              </button>

              {!isPublicShareMode && (
                <button
                  type="button"
                  onClick={() => setActivePage('admin')}
                  className={`py-1.5 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                    safeActivePage === 'admin'
                      ? 'text-teal-800 border-teal-700'
                      : 'border-transparent hover:text-slate-900'
                  }`}
                >
                  Menu Admin
                </button>
              )}
            </nav>
          )}

          <div className="shrink-0">
            {isDedicatedCustomerMode ? (
              <span className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-xl bg-teal-50 border border-teal-200 text-teal-900 text-xs font-extrabold whitespace-nowrap">
                <UserCheck className="w-4 h-4 text-teal-700" />
                <span>Aplikasi Customer</span>
              </span>
            ) : isDedicatedDriverMode ? (
              <span className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-xl bg-teal-50 border border-teal-200 text-teal-900 text-xs font-extrabold whitespace-nowrap">
                <Bike className="w-4 h-4 text-teal-700" />
                <span>Aplikasi Driver</span>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => {
                  if (safeActivePage === 'customer') {
                    handleSwitchToDriver();
                  } else {
                    setActivePage('customer');
                  }
                }}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold transition-colors whitespace-nowrap shrink-0"
              >
                {safeActivePage === 'customer'
                  ? isPublicShareMode
                    ? 'Login Driver'
                    : 'Mode Driver'
                  : isPublicShareMode
                    ? 'Login Customer'
                    : 'Mode Customer'}
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content Container */}
      <main
        className={`flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-5 sm:py-8 ${
          isSingleRoleApp ? 'pb-10' : 'pb-24 md:pb-12'
        }`}
      >
        {!(
          safeActivePage === 'driver' &&
          (!authReady || !user || isBlockedDriverAccount)
        ) && (
          <FirebaseAccountBanner
            activeRoleHint={safeActivePage}
            onRoleRedirect={(role) => {
              if (!isSingleRoleApp) {
                setActivePage(role);
              }
            }}
          />
        )}
        {safeActivePage === 'customer' && (
          <CustomerPage
            config={config}
            firebaseUser={user}
            orders={customerOrders}
            latestCustomerOrderId={latestCustomerOrderId}
            activeDispatchOrder={activeCustomerDispatch}
            isPublicShareMode={isPublicShareMode}
            isDedicatedCustomerMode={isDedicatedCustomerMode}
            isSignedIn={Boolean(user)}
            userCoords={userCoords}
            autoPickupAddress={autoPickupAddress}
            gpsStatus={gpsStatus}
            onRequestGps={requestUserGps}
            onSignInGoogle={() => signInWithGoogle('customer')}
            onCreateOrder={handleCreateOrder}
            onUpdatePendingFoodOrder={handleUpdatePendingFoodOrder}
            onSaveOrderPatokan={handleSaveOrderPatokan}
            onSelectLatestOrderId={setLatestCustomerOrderId}
            onReportDriver={handleReportDriver}
            onCancelOrder={handleCancelOrder}
            onResetLatestOrder={handleResetLatestOrder}
            onGoToDriver={handleSwitchToDriver}
          />
        )}
        {safeActivePage === 'driver' &&
          (!authReady || !user || isBlockedDriverAccount ? (
            <DriverGatePage
              config={config}
              onAuthSuccess={() => {
                if (!isSingleRoleApp) {
                  setActivePage('driver');
                }
              }}
            />
          ) : (
            <DriverPage
              config={config}
              firebaseUser={user}
              userProfile={userProfile}
              driverProfile={driverProfile}
              driverPackages={driverPackages}
              orders={driverOrders}
              takenByOtherOrders={cloudTakenByOthers}
              driverCoords={
                userCoords ||
                (typeof driverProfile?.driverLat === 'number' &&
                typeof driverProfile?.driverLng === 'number' &&
                isWithinIndonesia(driverProfile.driverLat, driverProfile.driverLng)
                  ? { lat: driverProfile.driverLat, lng: driverProfile.driverLng }
                  : null)
              }
              gpsError={gpsError}
              driverGpsLastSyncedAt={driverGpsLastSyncedAt}
              currentDriverUid={user?.uid || ''}
              onlineDrivers={onlineDrivers}
              isDriverOnline={driverIsOnline}
              driverOnlineLoaded={driverOnlineLoaded}
              driverOnlineBusy={driverOnlineBusy}
              isDriverBlocked={isBlockedDriverAccount}
              isDriverSignedIn={Boolean(user)}
              isDedicatedDriverMode={isDedicatedDriverMode}
              driverName={driverName}
              driverPhone={driverPhone}
              onSignInGoogle={() => signInWithGoogle('driver')}
              onRequestGps={requestUserGps}
              onSaveDriverProfile={handleSaveDriverProfile}
              onToggleDriverOnline={handleToggleDriverOnline}
              onActivateDriverPackage={handleActivateDriverPackage}
              onActivateGoOrderAdmin={handleActivateGoOrderAdmin}
              onDeactivateGoOrderAdmin={handleDeactivateGoOrderAdmin}
              onAcceptOrder={handleAcceptOrder}
              onDeclineOrder={handleDeclineOrder}
              onCompleteOrder={handleCompleteOrder}
              onGoToCustomer={() => setActivePage('customer')}
            />
          ))}
        {safeActivePage === 'admin' && !isPublicShareMode && !isSingleRoleApp && (
          <AdminPage
            config={config}
            adminToken={adminToken}
            customerReports={adminCustomerReports}
            adminOrders={adminAllOrders}
            adminDrivers={adminDrivers}
            adminUsers={adminUsers}
            adminPackageOrders={adminPackageOrders}
            adminPaymentVerifications={adminPaymentVerifications}
            driverPackages={driverPackages}
            shareLinks={adminShareLinks}
            isCloudAdmin={isCloudAdmin}
            onSignInAdminGoogle={() => signInWithGoogle('customer')}
            onLoadDriverDetail={handleLoadDriverDetail}
            onBlockDriverPermanently={handleBlockDriverPermanently}
            onUnblockDriver={handleUnblockDriver}
            onToggleDirectDriverBlock={handleToggleDirectDriverBlock}
            onReviewPaymentVerification={handleReviewPaymentVerificationAsAdmin}
            onSaveDriverPackage={handleSaveDriverPackageAsAdmin}
            onDeleteOrder={handleDeleteOrderAsAdmin}
            onDeleteTestOrders={handleDeleteTestOrdersAsAdmin}
            onRunAutoCleanup={handleRunAutoCleanup}
            onCreateShareLink={handleCreateShareLink}
            onDeleteShareLink={handleDeleteShareLink}
            onUnlock={(token) => setAdminToken(token)}
            onLock={() => setAdminToken(null)}
            onSaveConfig={handleSaveConfig}
            onResetConfig={handleResetConfig}
          />
        )}
      </main>

      {/* Desktop Footer */}
      <footer className="hidden md:block border-t border-slate-200 bg-white">
        <div className="max-w-6xl mx-auto px-6 py-5 flex items-center justify-between text-xs text-slate-500">
          <span>
            {config.appName} · {config.regionLabel}
          </span>
          <span>BIKE · DELIVERY</span>
        </div>
      </footer>

      {/* Mobile Fixed Bottom Tab Bar */}
      {!isSingleRoleApp && (
        <nav
          aria-label="Navigasi Halaman Utama"
          className={`md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 h-16 grid ${
            isPublicShareMode ? 'grid-cols-2' : 'grid-cols-3'
          }`}
        >
          <button
            type="button"
            onClick={() => setActivePage('customer')}
            className={`flex flex-col items-center justify-center gap-1 text-[11px] font-bold transition-colors ${
              safeActivePage === 'customer'
                ? 'text-teal-800 bg-teal-50/60'
                : 'text-slate-500 hover:text-slate-900'
            }`}
          >
            <Compass className="w-5 h-5" />
            <span>{isPublicShareMode ? 'Login Customer' : 'Customer'}</span>
          </button>

          <button
            type="button"
            onClick={handleSwitchToDriver}
            className={`flex flex-col items-center justify-center gap-1 text-[11px] font-bold transition-colors ${
              safeActivePage === 'driver'
                ? 'text-teal-800 bg-teal-50/60'
                : 'text-slate-500 hover:text-slate-900'
            }`}
          >
            <Bike className="w-5 h-5" />
            <span>
              {isPublicShareMode ? 'Login Driver' : 'Driver'}
              {pendingCount > 0 ? ` (${pendingCount})` : ''}
            </span>
          </button>

          {!isPublicShareMode && (
            <button
              type="button"
              onClick={() => setActivePage('admin')}
              className={`flex flex-col items-center justify-center gap-1 text-[11px] font-bold transition-colors ${
                safeActivePage === 'admin'
                  ? 'text-teal-800 bg-teal-50/60'
                  : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              <ShieldCheck className="w-5 h-5" />
              <span>Admin</span>
            </button>
          )}
        </nav>
      )}
    </div>
  );
}
