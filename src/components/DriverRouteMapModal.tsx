import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { ExternalLink, MapPin, Navigation, Route, X } from 'lucide-react';
import {
  buildDriverNavigateToPickupUrl,
  buildDriverRouteToPickupAndDestUrl,
  calculateHaversineDistanceKm,
  LatLngPoint,
  Order,
} from '../types/order';

interface DriverRouteMapModalProps {
  order: Order | null;
  driverCoords: LatLngPoint | null;
  onClose: () => void;
}

function createRoutePinIcon(color: string, label: string): L.DivIcon {
  return L.divIcon({
    className: 'mubajek-route-pin',
    html: `<div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-100%);">
      <div style="padding:2px 7px;border-radius:8px;background:${color};color:#ffffff;font-size:10px;font-weight:800;white-space:nowrap;border:2px solid #ffffff;box-shadow:0 3px 10px rgba(15,23,42,0.3);">${label}</div>
      <div style="width:4px;height:8px;background:${color};border-radius:9999px;margin-top:-1px;"></div>
    </div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

export function DriverRouteMapModal({
  order,
  driverCoords,
  onClose,
}: DriverRouteMapModalProps) {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const [metrics, setMetrics] = useState<{
    km: number;
    mins: number;
    sourceLabel: string;
  } | null>(null);

  useEffect(() => {
    if (!order || !mapContainerRef.current) return;

    const points: LatLngPoint[] = [];
    if (driverCoords) points.push(driverCoords);
    if (order.pickupCoords) points.push(order.pickupCoords);
    if (order.destinationCoords) points.push(order.destinationCoords);

    const center: LatLngPoint =
      order.pickupCoords ||
      driverCoords ||
      order.destinationCoords || { lat: -2.8886, lng: 103.8414 };

    const map = L.map(mapContainerRef.current, {
      center: [center.lat, center.lng],
      zoom: 14,
      zoomControl: true,
      attributionControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap',
    }).addTo(map);

    if (driverCoords) {
      L.marker([driverCoords.lat, driverCoords.lng], {
        icon: createRoutePinIcon('#0f172a', 'Driver'),
      }).addTo(map);
    }
    if (order.pickupCoords) {
      L.marker([order.pickupCoords.lat, order.pickupCoords.lng], {
        icon: createRoutePinIcon('#0f766e', 'Jemput'),
      }).addTo(map);
    }
    if (order.destinationCoords) {
      L.marker([order.destinationCoords.lat, order.destinationCoords.lng], {
        icon: createRoutePinIcon('#d97706', 'Tujuan'),
      }).addTo(map);
    }

    if (points.length >= 2) {
      const bounds = L.latLngBounds(points.map((p) => [p.lat, p.lng]));
      map.fitBounds(bounds, { padding: [44, 44], maxZoom: 16 });
    }

    const resizeTimer = window.setTimeout(() => {
      map.invalidateSize();
    }, 80);

    let cancelled = false;
    let routeLayer: L.Polyline | null = null;

    const drawFallbackPolyline = () => {
      if (points.length < 2) return;
      routeLayer = L.polyline(
        points.map((p) => [p.lat, p.lng] as [number, number]),
        {
          color: '#0f766e',
          weight: 5,
          opacity: 0.85,
          dashArray: '8, 8',
        }
      ).addTo(map);

      let totalKm = order.distanceKm || 0;
      if (driverCoords && order.pickupCoords) {
        totalKm += calculateHaversineDistanceKm(driverCoords, order.pickupCoords);
      }
      setMetrics({
        km: Math.max(0.1, Math.round(totalKm * 10) / 10),
        mins: Math.max(1, Math.round((totalKm / 30) * 60)),
        sourceLabel: 'GPS Haversine Otomatis',
      });
    };

    // Attempt free OSRM route geometry across Driver -> Pickup -> Destination
    if (points.length >= 2) {
      const coordsQuery = points.map((p) => `${p.lng},${p.lat}`).join(';');
      fetch(
        `https://router.project-osrm.org/route/v1/driving/${coordsQuery}?overview=full&geometries=geojson`
      )
        .then((res) => (res.ok ? res.json() : null))
        .then(
          (
            data: {
              routes?: Array<{
                distance?: number;
                duration?: number;
                geometry?: { coordinates?: Array<[number, number]> };
              }>;
            } | null
          ) => {
            if (cancelled) return;
            const r = data?.routes?.[0];
            const coords = r?.geometry?.coordinates;
            if (coords && coords.length >= 2) {
              const latLngs = coords.map(
                ([lng, lat]) => [lat, lng] as [number, number]
              );
              routeLayer = L.polyline(latLngs, {
                color: '#0f766e',
                weight: 6,
                opacity: 0.9,
              }).addTo(map);
              map.fitBounds(routeLayer.getBounds(), { padding: [44, 44] });
              const km = Math.max(
                0.1,
                Math.round(((r.distance || 0) / 1000) * 10) / 10
              );
              const mins = Math.max(1, Math.round((r.duration || 0) / 60));
              setMetrics({
                km,
                mins,
                sourceLabel: 'OpenStreetMap OSRM',
              });
            } else {
              drawFallbackPolyline();
            }
          }
        )
        .catch(() => {
          if (!cancelled) drawFallbackPolyline();
        });
    }

    return () => {
      cancelled = true;
      window.clearTimeout(resizeTimer);
      map.remove();
    };
  }, [order, driverCoords]);

  if (!order) return null;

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
    <div
      className="fixed inset-0 z-[100] bg-white flex flex-col"
      role="dialog"
      aria-modal="true"
      aria-labelledby="driver-route-modal-title"
    >
      <div className="px-4 py-3 border-b border-slate-200 bg-white flex items-center justify-between gap-3 shrink-0">
        <div className="min-w-0">
          <h2
            id="driver-route-modal-title"
            className="text-base sm:text-lg font-extrabold text-slate-900 truncate"
          >
            Peta Rute Driver · {order.orderCode}
          </h2>
          <p className="text-xs text-slate-500 truncate">
            OpenStreetMap: Lokasi Driver → Lokasi Jemput → Lokasi Tujuan
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 shrink-0"
          aria-label="Tutup peta rute"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Interactive Fullscreen OpenStreetMap Route Map */}
      <div className="relative flex-1 min-h-[260px] w-full bg-slate-100">
        <div ref={mapContainerRef} className="w-full h-full z-0" />
      </div>

      <div className="p-4 border-t border-slate-200 bg-white space-y-3 shrink-0">
        {metrics && (
          <div className="bg-teal-50 border border-teal-200 rounded-xl px-4 py-2 flex items-center justify-between text-xs font-bold text-teal-900 tabular-nums">
            <span>{metrics.sourceLabel}</span>
            <span>
              {metrics.km} km · ±{metrics.mins} menit
            </span>
          </div>
        )}

        <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-1.5 text-xs">
          <div className="flex items-start gap-2">
            <MapPin className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
            <div>
              <span className="text-slate-500">Jemput: </span>
              <span className="font-bold text-slate-900">
                {order.pickupAddress}
              </span>
            </div>
          </div>
          <div className="flex items-start gap-2">
            <Navigation className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <span className="text-slate-500">Tujuan: </span>
              <span className="font-bold text-slate-900">
                {order.destinationAddress}
              </span>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <a
            href={fullRouteUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[46px] px-4 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 shadow-sm"
          >
            <Route className="w-4 h-4 shrink-0" />
            <span>Buka Rute Lengkap</span>
            <ExternalLink className="w-3.5 h-3.5 shrink-0" />
          </a>

          <a
            href={navPickupUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[46px] px-4 py-2.5 rounded-xl bg-white hover:bg-teal-50 text-teal-900 border-2 border-teal-700 font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2"
          >
            <Navigation className="w-4 h-4 text-teal-700 shrink-0" />
            <span>Navigasi ke Lokasi Jemput</span>
          </a>
        </div>
      </div>
    </div>
  );
}
