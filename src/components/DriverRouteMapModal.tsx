import { useCallback, useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import {
  Compass,
  Crosshair,
  Loader2,
  MapPin,
  Minus,
  Navigation,
  Plus,
  Radar,
  X,
} from 'lucide-react';
import { measureGeoapifyRoute } from '../services/geoapifyService';
import {
  calculateHaversineDistanceMeters,
  isWithinIndonesia,
  LatLngPoint,
  Order,
} from '../types/order';

interface DriverRouteMapModalProps {
  isOpen?: boolean;
  role?: 'driver' | 'customer';
  order?: Order | null;
  driverCoords: LatLngPoint | null;
  customerCoords?: LatLngPoint | null;
  localGpsCoords?: LatLngPoint | null;
  gpsError?: string;
  onRequestGps?: () => void;
  onClose: () => void;
}

function createDriverMotorIcon(): L.DivIcon {
  return L.divIcon({
    className: 'mubajek-live-driver-icon',
    html: `<div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-100%);pointer-events:none;">
      <div style="display:flex;align-items:center;gap:4px;padding:4px 9px;border-radius:9999px;background:#0f172a;color:#ffffff;font-size:10px;font-weight:800;white-space:nowrap;border:2px solid #ffffff;box-shadow:0 4px 12px rgba(15,23,42,0.45);">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#34d399" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="18.5" cy="17.5" r="3.5"/><circle cx="5.5" cy="17.5" r="3.5"/>
          <circle cx="15" cy="5" r="1"/><path d="M12 17.5V14l-3-3 4-3 2 3h2"/>
        </svg>
        <span>Driver</span>
      </div>
      <div style="width:4px;height:8px;background:#0f172a;border-radius:9999px;margin-top:-1px;"></div>
    </div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

function createCustomerPersonIcon(): L.DivIcon {
  return L.divIcon({
    className: 'mubajek-live-customer-icon',
    html: `<div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-100%);pointer-events:none;">
      <div style="display:flex;align-items:center;gap:4px;padding:4px 9px;border-radius:9999px;background:#0284c7;color:#ffffff;font-size:10px;font-weight:800;white-space:nowrap;border:2px solid #ffffff;box-shadow:0 4px 12px rgba(2,132,199,0.4);">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
          <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>
        </svg>
        <span>Customer</span>
      </div>
      <div style="width:4px;height:8px;background:#0284c7;border-radius:9999px;margin-top:-1px;"></div>
    </div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

function createPointPinIcon(color: string, label: string): L.DivIcon {
  return L.divIcon({
    className: 'mubajek-route-pin',
    html: `<div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-100%);pointer-events:none;">
      <div style="padding:3px 8px;border-radius:8px;background:${color};color:#ffffff;font-size:10px;font-weight:800;white-space:nowrap;border:2px solid #ffffff;box-shadow:0 3px 10px rgba(15,23,42,0.3);">${label}</div>
      <div style="width:4px;height:8px;background:${color};border-radius:9999px;margin-top:-1px;"></div>
    </div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

export function DriverRouteMapModal({
  isOpen,
  role = 'driver',
  order = null,
  driverCoords,
  customerCoords = null,
  localGpsCoords,
  gpsError = '',
  onRequestGps,
  onClose,
}: DriverRouteMapModalProps) {
  const open = isOpen ?? Boolean(order);

  const effectiveLocalGps =
    localGpsCoords !== undefined
      ? localGpsCoords
      : role === 'driver'
        ? driverCoords
        : customerCoords;

  const hasValidLocalGps = Boolean(
    effectiveLocalGps &&
      isWithinIndonesia(effectiveLocalGps.lat, effectiveLocalGps.lng) &&
      !gpsError
  );

  const validDriverCoords =
    driverCoords && isWithinIndonesia(driverCoords.lat, driverCoords.lng)
      ? driverCoords
      : null;

  const rawCustomerCoords =
    customerCoords || order?.customerCoords || order?.pickupCoords || null;
  const validCustomerCoords =
    rawCustomerCoords &&
    isWithinIndonesia(rawCustomerCoords.lat, rawCustomerCoords.lng)
      ? rawCustomerCoords
      : null;

  const validPickupCoords =
    order?.pickupCoords &&
    isWithinIndonesia(order.pickupCoords.lat, order.pickupCoords.lng)
      ? order.pickupCoords
      : null;

  const validDestCoords =
    order?.destinationCoords &&
    isWithinIndonesia(order.destinationCoords.lat, order.destinationCoords.lng)
      ? order.destinationCoords
      : null;

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const driverMarkerRef = useRef<L.Marker | null>(null);
  const customerMarkerRef = useRef<L.Marker | null>(null);
  const pickupMarkerRef = useRef<L.Marker | null>(null);
  const destMarkerRef = useRef<L.Marker | null>(null);
  const routeLayerRef = useRef<L.Polyline | null>(null);
  const hasFittedBoundsRef = useRef<boolean>(false);
  const lastRouteWaypointsRef = useRef<LatLngPoint[] | null>(null);

  const [routeMetrics, setRouteMetrics] = useState<{
    km: number;
    mins: number;
    notice?: string;
  } | null>(null);
  const [routeLoading, setRouteLoading] = useState<boolean>(false);

  const recenterMap = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;

    const pts: Array<[number, number]> = [];
    if (validDriverCoords) pts.push([validDriverCoords.lat, validDriverCoords.lng]);
    if (validCustomerCoords)
      pts.push([validCustomerCoords.lat, validCustomerCoords.lng]);
    if (validPickupCoords) pts.push([validPickupCoords.lat, validPickupCoords.lng]);
    if (validDestCoords) pts.push([validDestCoords.lat, validDestCoords.lng]);

    if (routeLayerRef.current) {
      map.fitBounds(routeLayerRef.current.getBounds(), {
        padding: [56, 56],
        maxZoom: 17,
      });
    } else if (pts.length >= 2) {
      map.fitBounds(L.latLngBounds(pts), { padding: [56, 56], maxZoom: 17 });
    } else if (pts.length === 1) {
      map.setView(pts[0], 16, { animate: true });
    }
  }, [
    validDriverCoords,
    validCustomerCoords,
    validPickupCoords,
    validDestCoords,
  ]);

  // Mount Leaflet OSM map ONCE when open and GPS is active (zero destroy/recreate on live coords updates)
  useEffect(() => {
    if (!open || !hasValidLocalGps || !mapContainerRef.current || mapRef.current) {
      return;
    }

    const startCenter =
      validDriverCoords ||
      validCustomerCoords ||
      validPickupCoords ||
      validDestCoords ||
      effectiveLocalGps!;

    const map = L.map(mapContainerRef.current, {
      center: [startCenter.lat, startCenter.lng],
      zoom: 16,
      zoomControl: false,
      touchZoom: true,
      dragging: true,
      scrollWheelZoom: true,
      doubleClickZoom: true,
      attributionControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap',
    }).addTo(map);

    mapRef.current = map;
    hasFittedBoundsRef.current = false;
    lastRouteWaypointsRef.current = null;

    const resizeTimer = window.setTimeout(() => {
      map.invalidateSize();
    }, 80);

    return () => {
      window.clearTimeout(resizeTimer);
      map.remove();
      mapRef.current = null;
      driverMarkerRef.current = null;
      customerMarkerRef.current = null;
      pickupMarkerRef.current = null;
      destMarkerRef.current = null;
      routeLayerRef.current = null;
      hasFittedBoundsRef.current = false;
      lastRouteWaypointsRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, hasValidLocalGps]);

  // Smooth marker position updates via marker.setLatLng() — never jumps when stationary
  useEffect(() => {
    const map = mapRef.current;
    if (!open || !hasValidLocalGps || !map) return;

    const pts: Array<[number, number]> = [];

    if (validDriverCoords) {
      pts.push([validDriverCoords.lat, validDriverCoords.lng]);
      if (!driverMarkerRef.current) {
        driverMarkerRef.current = L.marker(
          [validDriverCoords.lat, validDriverCoords.lng],
          { icon: createDriverMotorIcon(), draggable: false, zIndexOffset: 300 }
        ).addTo(map);
      } else {
        driverMarkerRef.current.setLatLng([
          validDriverCoords.lat,
          validDriverCoords.lng,
        ]);
      }
    } else if (driverMarkerRef.current) {
      driverMarkerRef.current.remove();
      driverMarkerRef.current = null;
    }

    if (validCustomerCoords) {
      pts.push([validCustomerCoords.lat, validCustomerCoords.lng]);
      if (!customerMarkerRef.current) {
        customerMarkerRef.current = L.marker(
          [validCustomerCoords.lat, validCustomerCoords.lng],
          { icon: createCustomerPersonIcon(), draggable: false, zIndexOffset: 200 }
        ).addTo(map);
      } else {
        customerMarkerRef.current.setLatLng([
          validCustomerCoords.lat,
          validCustomerCoords.lng,
        ]);
      }
    } else if (customerMarkerRef.current) {
      customerMarkerRef.current.remove();
      customerMarkerRef.current = null;
    }

    if (validPickupCoords) {
      pts.push([validPickupCoords.lat, validPickupCoords.lng]);
      if (!pickupMarkerRef.current) {
        pickupMarkerRef.current = L.marker(
          [validPickupCoords.lat, validPickupCoords.lng],
          {
            icon: createPointPinIcon('#0f766e', 'Jemput'),
            draggable: false,
            zIndexOffset: 100,
          }
        ).addTo(map);
      } else {
        pickupMarkerRef.current.setLatLng([
          validPickupCoords.lat,
          validPickupCoords.lng,
        ]);
      }
    } else if (pickupMarkerRef.current) {
      pickupMarkerRef.current.remove();
      pickupMarkerRef.current = null;
    }

    if (validDestCoords) {
      pts.push([validDestCoords.lat, validDestCoords.lng]);
      if (!destMarkerRef.current) {
        destMarkerRef.current = L.marker(
          [validDestCoords.lat, validDestCoords.lng],
          {
            icon: createPointPinIcon('#d97706', 'Tujuan'),
            draggable: false,
            zIndexOffset: 100,
          }
        ).addTo(map);
      } else {
        destMarkerRef.current.setLatLng([
          validDestCoords.lat,
          validDestCoords.lng,
        ]);
      }
    } else if (destMarkerRef.current) {
      destMarkerRef.current.remove();
      destMarkerRef.current = null;
    }

    if (!hasFittedBoundsRef.current && pts.length > 0) {
      hasFittedBoundsRef.current = true;
      if (pts.length >= 2) {
        map.fitBounds(L.latLngBounds(pts), { padding: [56, 56], maxZoom: 17 });
      } else {
        map.setView(pts[0], 16);
      }
    }
  }, [
    open,
    hasValidLocalGps,
    validDriverCoords,
    validCustomerCoords,
    validPickupCoords,
    validDestCoords,
  ]);

  // Fetch Geoapify road route polyline (throttled: only re-fetch when any waypoint moved > 30m)
  useEffect(() => {
    const map = mapRef.current;
    if (!open || !hasValidLocalGps || !map) return;

    const waypoints: LatLngPoint[] = [];
    if (validDriverCoords) waypoints.push(validDriverCoords);
    if (validPickupCoords) {
      if (
        waypoints.length === 0 ||
        calculateHaversineDistanceMeters(waypoints[0], validPickupCoords) > 20
      ) {
        waypoints.push(validPickupCoords);
      }
    } else if (validCustomerCoords) {
      if (
        waypoints.length === 0 ||
        calculateHaversineDistanceMeters(waypoints[0], validCustomerCoords) > 20
      ) {
        waypoints.push(validCustomerCoords);
      }
    }
    if (validDestCoords) {
      waypoints.push(validDestCoords);
    }

    if (waypoints.length < 2) {
      if (routeLayerRef.current) {
        routeLayerRef.current.remove();
        routeLayerRef.current = null;
      }
      setRouteMetrics(null);
      return;
    }

    const prevWps = lastRouteWaypointsRef.current;
    if (prevWps && prevWps.length === waypoints.length) {
      const movedMuch = waypoints.some(
        (wp, idx) => calculateHaversineDistanceMeters(wp, prevWps[idx]) > 30
      );
      if (!movedMuch) return;
    }
    lastRouteWaypointsRef.current = waypoints;

    let cancelled = false;
    setRouteLoading(true);
    measureGeoapifyRoute(waypoints)
      .then((res) => {
        if (cancelled || !mapRef.current) return;
        if (routeLayerRef.current) {
          routeLayerRef.current.remove();
          routeLayerRef.current = null;
        }
        if (res.polyline.length >= 2) {
          routeLayerRef.current = L.polyline(res.polyline, {
            color: '#0f766e',
            weight: 6,
            opacity: 0.92,
          }).addTo(mapRef.current);
        }
        if (typeof res.distanceKm === 'number') {
          const mins =
            typeof res.durationSeconds === 'number'
              ? Math.max(1, Math.round(res.durationSeconds / 60))
              : Math.max(1, Math.round((res.distanceKm / 30) * 60));
          setRouteMetrics({
            km: res.distanceKm,
            mins,
          });
        } else if (res.error) {
          setRouteMetrics({
            km: order?.distanceKm || 0,
            mins: 0,
            notice: res.error,
          });
        }
      })
      .finally(() => {
        if (!cancelled) setRouteLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    open,
    hasValidLocalGps,
    validDriverCoords,
    validCustomerCoords,
    validPickupCoords,
    validDestCoords,
    order?.distanceKm,
  ]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[120] w-screen h-[100dvh] bg-white flex flex-col overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-labelledby="live-osm-map-title"
    >
      {/* Compact Header */}
      <div className="px-3.5 py-2.5 border-b border-slate-200 bg-white flex items-center justify-between gap-2.5 shrink-0">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Radar
              className={`w-4 h-4 shrink-0 ${
                hasValidLocalGps
                  ? 'text-emerald-600 animate-pulse'
                  : 'text-rose-600'
              }`}
            />
            <h2
              id="live-osm-map-title"
              className="text-sm sm:text-base font-extrabold text-slate-900 truncate"
            >
              {role === 'customer'
                ? `Lacak Driver Live (OSM)${order ? ` · ${order.orderCode}` : ''}`
                : `Peta GPS Driver Live (OSM)${order ? ` · ${order.orderCode}` : ''}`}
            </h2>
          </div>
          <p className="text-[11px] text-slate-600 truncate">
            OpenStreetMap Real-Time ·{' '}
            {order?.driverName
              ? `Driver: ${order.driverName}`
              : 'Pelacakan GPS langsung tanpa refresh'}
          </p>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 shrink-0"
          aria-label="Tutup peta full layar"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Fullscreen Map Canvas */}
      <div className="relative flex-1 w-full bg-slate-100 overflow-hidden">
        {!hasValidLocalGps ? (
          <div className="absolute inset-0 z-20 flex items-center justify-center p-6 bg-slate-50">
            <div className="max-w-sm w-full bg-white border-2 border-rose-300 rounded-2xl p-6 text-center space-y-4 shadow-lg">
              <div className="w-14 h-14 rounded-2xl bg-rose-100 text-rose-700 flex items-center justify-center mx-auto">
                <Compass className="w-7 h-7" />
              </div>
              <div className="space-y-1.5">
                <h3 className="text-base font-extrabold text-slate-900">
                  Aktifkan GPS di HP Anda agar peta bisa melacak
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {gpsError ||
                    'Sistem hanya menggunakan koordinat GPS asli perangkat Anda. Nyalakan GPS / Lokasi pada HP lalu tekan tombol di bawah.'}
                </p>
              </div>
              {onRequestGps && (
                <button
                  type="button"
                  onClick={onRequestGps}
                  className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-sm"
                >
                  <Compass className="w-4 h-4" />
                  <span>Aktifkan GPS</span>
                </button>
              )}
            </div>
          </div>
        ) : (
          <>
            <div ref={mapContainerRef} className="w-full h-full z-0" />

            {/* Top-left live status badge */}
            <div className="absolute top-3 left-3 z-[450] flex flex-wrap items-center gap-1.5 max-w-[calc(100%-64px)]">
              <span className="px-3 py-1.5 rounded-xl bg-white/95 border border-emerald-300 text-emerald-950 text-[11px] font-extrabold shadow-md inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping" />
                <span>LIVE GPS</span>
              </span>
              {routeLoading && (
                <span className="px-2.5 py-1.5 rounded-xl bg-white/95 border border-teal-200 text-teal-900 text-[11px] font-bold shadow-md inline-flex items-center gap-1">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  <span>Rute Geoapify...</span>
                </span>
              )}
              {routeMetrics && routeMetrics.km > 0 && (
                <span className="px-3 py-1.5 rounded-xl bg-teal-700 text-white text-[11px] font-extrabold shadow-md tabular-nums">
                  {routeMetrics.km} km
                  {routeMetrics.mins > 0 ? ` · ±${routeMetrics.mins} mnt` : ''}
                </span>
              )}
            </div>

            {/* Right-side smooth Zoom + / - & Recenter Controls */}
            <div className="absolute top-3 right-3 z-[450] flex flex-col gap-2">
              <button
                type="button"
                onClick={() => mapRef.current?.zoomIn()}
                aria-label="Perbesar peta"
                className="w-11 h-11 rounded-xl bg-white/95 hover:bg-teal-50 border border-slate-300 text-slate-900 flex items-center justify-center shadow-lg"
              >
                <Plus className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={() => mapRef.current?.zoomOut()}
                aria-label="Perkecil peta"
                className="w-11 h-11 rounded-xl bg-white/95 hover:bg-teal-50 border border-slate-300 text-slate-900 flex items-center justify-center shadow-lg"
              >
                <Minus className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={recenterMap}
                aria-label="Pusatkan peta ke driver dan rute"
                className="w-11 h-11 rounded-xl bg-teal-700 hover:bg-teal-800 text-white border border-white flex items-center justify-center shadow-lg"
              >
                <Crosshair className="w-5 h-5" />
              </button>
            </div>
          </>
        )}
      </div>

      {/* Compact Bottom Info Bar (only shows addresses if order is selected, else live coords) */}
      <div className="px-3.5 py-2.5 border-t border-slate-200 bg-white shrink-0">
        {order ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
            <div className="flex items-start gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
              <MapPin className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
              <p className="text-slate-800 truncate">
                <span className="text-slate-500 font-semibold">Jemput: </span>
                <span className="font-bold">{order.pickupAddress}</span>
              </p>
            </div>
            <div className="flex items-start gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
              <Navigation className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <p className="text-slate-800 truncate">
                <span className="text-slate-500 font-semibold">Tujuan: </span>
                <span className="font-bold">{order.destinationAddress}</span>
              </p>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700">
            <span className="font-bold">
              {validDriverCoords
                ? `GPS Driver Live: ${validDriverCoords.lat.toFixed(5)}, ${validDriverCoords.lng.toFixed(5)}`
                : 'Menunggu sinyal GPS...'}
            </span>
            <span className="text-[11px] font-semibold text-teal-800">
              Cubit / tekan + - untuk zoom peta
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
