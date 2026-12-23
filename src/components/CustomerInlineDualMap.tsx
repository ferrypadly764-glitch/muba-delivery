import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import {
  Compass,
  Loader2,
  Lock,
  Map as MapIcon,
  MapPin,
  Minus,
  Navigation,
  Plus,
} from 'lucide-react';
import { snapPointToRoad } from '../services/geoapifyService';
import {
  isWithinIndonesia,
  LatLngPoint,
  OUT_OF_RANGE_MESSAGE,
  ServiceType,
} from '../types/order';

interface CustomerInlineDualMapProps {
  serviceType?: ServiceType;
  pickupCoords?: LatLngPoint;
  destinationCoords?: LatLngPoint;
  userCoords: LatLngPoint | null;
  fallbackCenter: LatLngPoint;
  routePolyline?: Array<[number, number]>;
  pickupLocked?: boolean;
  destinationLocked?: boolean;
  allowFixPickupOnce?: boolean;
  onPickPoint: (
    target: 'pickup' | 'destination',
    coords: LatLngPoint,
    roadName?: string
  ) => void;
  onRequestGps: () => void;
}

function createPinIcon(color: string, label: string, locked: boolean): L.DivIcon {
  const lockBadge = locked ? ' 🔒' : '';
  return L.divIcon({
    className: 'mubajek-inline-pin',
    html: `<div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-100%);pointer-events:none;">
      <div style="padding:3px 8px;border-radius:8px;background:${color};color:#ffffff;font-size:10px;font-weight:800;white-space:nowrap;border:2px solid #ffffff;box-shadow:0 3px 10px rgba(15,23,42,0.3);">${label}${lockBadge}</div>
      <div style="width:4px;height:7px;background:${color};border-radius:9999px;margin-top:-1px;"></div>
    </div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

export function CustomerInlineDualMap({
  serviceType = 'BIKE',
  pickupCoords,
  destinationCoords,
  userCoords,
  fallbackCenter,
  routePolyline = [],
  pickupLocked = false,
  destinationLocked = false,
  allowFixPickupOnce = false,
  onPickPoint,
  onRequestGps,
}: CustomerInlineDualMapProps) {
  const [tapTarget, setTapTarget] = useState<'pickup' | 'destination'>(() =>
    pickupCoords && (!destinationCoords || pickupLocked)
      ? 'destination'
      : 'pickup'
  );
  const [snapping, setSnapping] = useState<boolean>(false);
  const [mapNotice, setMapNotice] = useState<string>('');

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const osmMapRef = useRef<L.Map | null>(null);
  const pickupMarkerRef = useRef<L.Marker | null>(null);
  const destMarkerRef = useRef<L.Marker | null>(null);
  const userCircleRef = useRef<L.CircleMarker | null>(null);
  const routeLayerRef = useRef<L.Polyline | null>(null);
  const lastViewKeyRef = useRef<string>('');

  const tapTargetRef = useRef(tapTarget);
  const pickupLockedRef = useRef(pickupLocked);
  const destLockedRef = useRef(destinationLocked);
  const allowFixOnceRef = useRef(allowFixPickupOnce);
  const destCoordsRef = useRef(destinationCoords);
  const onPickPointRef = useRef(onPickPoint);

  useEffect(() => {
    tapTargetRef.current = tapTarget;
    pickupLockedRef.current = pickupLocked;
    destLockedRef.current = destinationLocked;
    allowFixOnceRef.current = allowFixPickupOnce;
    destCoordsRef.current = destinationCoords;
    onPickPointRef.current = onPickPoint;
  }, [
    tapTarget,
    pickupLocked,
    destinationLocked,
    allowFixPickupOnce,
    destinationCoords,
    onPickPoint,
  ]);

  useEffect(() => {
    if (allowFixPickupOnce) {
      setTapTarget('pickup');
      setMapNotice(
        'Mode perbaiki 1x aktif: ketuk titik jemput Anda di peta OpenStreetMap (otomatis menempel ke jalan & terkunci).'
      );
    }
  }, [allowFixPickupOnce]);

  useEffect(() => {
    if (pickupLocked && !allowFixPickupOnce && !destinationLocked) {
      setTapTarget('destination');
    }
  }, [pickupLocked, allowFixPickupOnce, destinationLocked]);

  const validUserCoords =
    userCoords && isWithinIndonesia(userCoords.lat, userCoords.lng)
      ? userCoords
      : null;

  const initialCenter: LatLngPoint =
    pickupCoords ||
    destinationCoords ||
    validUserCoords ||
    (isWithinIndonesia(fallbackCenter.lat, fallbackCenter.lng)
      ? fallbackCenter
      : { lat: -2.8886, lng: 103.8414 });

  // Initialize Leaflet OSM once — zero destroy/recreate flicker
  useEffect(() => {
    if (!mapContainerRef.current || osmMapRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [initialCenter.lat, initialCenter.lng],
      zoom: 15,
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

    map.on('click', async (ev: L.LeafletMouseEvent) => {
      const { lat, lng } = ev.latlng;
      if (!isWithinIndonesia(lat, lng)) {
        setMapNotice(OUT_OF_RANGE_MESSAGE);
        return;
      }

      const currentTarget = tapTargetRef.current;
      if (
        currentTarget === 'pickup' &&
        pickupLockedRef.current &&
        !allowFixOnceRef.current
      ) {
        setMapNotice(
          'Pin jemput sudah terkunci otomatis. Tekan "Perbaiki Lokasi Saya (1x)" di atas jika perlu ubah 1x sebelum checkout.'
        );
        return;
      }
      if (currentTarget === 'destination' && destLockedRef.current) {
        setMapNotice(
          'Pin tujuan sudah terkunci. Gunakan tombol "Ganti Tujuan" jika ingin memilih titik tujuan lain.'
        );
        return;
      }

      setMapNotice('');
      setSnapping(true);
      try {
        const snapped = await snapPointToRoad({ lat, lng });
        const finalPt: LatLngPoint = { lat: snapped.lat, lng: snapped.lng };
        onPickPointRef.current(currentTarget, finalPt, snapped.roadName);
        if (currentTarget === 'pickup' && !destCoordsRef.current) {
          setTapTarget('destination');
        }
      } finally {
        setSnapping(false);
      }
    });

    osmMapRef.current = map;
    const resizeTimer = window.setTimeout(() => {
      map.invalidateSize();
    }, 80);

    return () => {
      window.clearTimeout(resizeTimer);
      map.remove();
      osmMapRef.current = null;
      pickupMarkerRef.current = null;
      destMarkerRef.current = null;
      userCircleRef.current = null;
      routeLayerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Update locked markers & Geoapify polyline smoothly without jumping
  useEffect(() => {
    const map = osmMapRef.current;
    if (!map) return;

    if (validUserCoords) {
      if (!userCircleRef.current) {
        userCircleRef.current = L.circleMarker(
          [validUserCoords.lat, validUserCoords.lng],
          {
            radius: 6,
            color: '#ffffff',
            weight: 2,
            fillColor: '#0284c7',
            fillOpacity: 0.95,
          }
        )
          .bindTooltip('GPS Anda')
          .addTo(map);
      } else {
        userCircleRef.current.setLatLng([
          validUserCoords.lat,
          validUserCoords.lng,
        ]);
      }
    } else if (userCircleRef.current) {
      userCircleRef.current.remove();
      userCircleRef.current = null;
    }

    if (pickupCoords && isWithinIndonesia(pickupCoords.lat, pickupCoords.lng)) {
      const icon = createPinIcon('#0f766e', 'Jemput', pickupLocked);
      if (!pickupMarkerRef.current) {
        pickupMarkerRef.current = L.marker(
          [pickupCoords.lat, pickupCoords.lng],
          {
            icon,
            draggable: false,
          }
        ).addTo(map);
      } else {
        pickupMarkerRef.current.setLatLng([pickupCoords.lat, pickupCoords.lng]);
        pickupMarkerRef.current.setIcon(icon);
      }
    } else if (pickupMarkerRef.current) {
      pickupMarkerRef.current.remove();
      pickupMarkerRef.current = null;
    }

    if (
      destinationCoords &&
      isWithinIndonesia(destinationCoords.lat, destinationCoords.lng)
    ) {
      const icon = createPinIcon('#d97706', 'Tujuan', destinationLocked);
      if (!destMarkerRef.current) {
        destMarkerRef.current = L.marker(
          [destinationCoords.lat, destinationCoords.lng],
          {
            icon,
            draggable: false,
          }
        ).addTo(map);
      } else {
        destMarkerRef.current.setLatLng([
          destinationCoords.lat,
          destinationCoords.lng,
        ]);
        destMarkerRef.current.setIcon(icon);
      }
    } else if (destMarkerRef.current) {
      destMarkerRef.current.remove();
      destMarkerRef.current = null;
    }

    if (routeLayerRef.current) {
      routeLayerRef.current.remove();
      routeLayerRef.current = null;
    }

    if (routePolyline.length >= 2) {
      routeLayerRef.current = L.polyline(routePolyline, {
        color: '#0f766e',
        weight: 5,
        opacity: 0.92,
      }).addTo(map);
    }

    const viewKey = [
      pickupCoords ? `${pickupCoords.lat.toFixed(4)},${pickupCoords.lng.toFixed(4)}` : '',
      destinationCoords
        ? `${destinationCoords.lat.toFixed(4)},${destinationCoords.lng.toFixed(4)}`
        : '',
      routePolyline.length > 0 ? 'r' : '',
    ].join('|');

    if (viewKey !== lastViewKeyRef.current) {
      lastViewKeyRef.current = viewKey;
      const pts: Array<[number, number]> = [];
      if (pickupCoords) pts.push([pickupCoords.lat, pickupCoords.lng]);
      if (destinationCoords) pts.push([destinationCoords.lat, destinationCoords.lng]);

      if (routeLayerRef.current && routePolyline.length >= 2) {
        map.fitBounds(routeLayerRef.current.getBounds(), {
          padding: [36, 36],
          maxZoom: 16,
        });
      } else if (pts.length >= 2) {
        map.fitBounds(L.latLngBounds(pts), { padding: [38, 38], maxZoom: 15 });
      } else if (pts.length === 1) {
        map.panTo(pts[0]);
      } else if (validUserCoords) {
        map.panTo([validUserCoords.lat, validUserCoords.lng]);
      }
    }
  }, [
    pickupCoords,
    destinationCoords,
    validUserCoords,
    routePolyline,
    pickupLocked,
    destinationLocked,
  ]);

  const handleCenterGps = () => {
    setMapNotice('');
    onRequestGps();
    if (osmMapRef.current && validUserCoords) {
      osmMapRef.current.setView([validUserCoords.lat, validUserCoords.lng], 16, {
        animate: true,
      });
    }
  };

  return (
    <div className="border border-slate-200 rounded-2xl overflow-hidden bg-white shadow-xs">
      {/* OpenStreetMap Header Controls */}
      <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-bold text-slate-600 inline-flex items-center gap-1 mr-1">
            <MapIcon className="w-3.5 h-3.5 text-teal-700" />
            <span>Ketuk peta OSM (auto nempel jalan):</span>
          </span>
          <button
            type="button"
            onClick={() => {
              setMapNotice('');
              setTapTarget('pickup');
            }}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold inline-flex items-center gap-1 border transition-colors ${
              tapTarget === 'pickup'
                ? 'bg-teal-700 text-white border-teal-700'
                : 'bg-white text-slate-700 border-slate-300 hover:border-teal-500'
            }`}
          >
            {pickupLocked && !allowFixPickupOnce ? (
              <Lock className="w-3 h-3" />
            ) : (
              <MapPin className="w-3 h-3" />
            )}
            <span>
              {serviceType === 'DELIVERY' ? 'Titik Ambil' : 'Titik Jemput'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMapNotice('');
              setTapTarget('destination');
            }}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold inline-flex items-center gap-1 border transition-colors ${
              tapTarget === 'destination'
                ? 'bg-amber-600 text-white border-amber-600'
                : 'bg-white text-slate-700 border-slate-300 hover:border-amber-500'
            }`}
          >
            {destinationLocked ? (
              <Lock className="w-3 h-3" />
            ) : (
              <Navigation className="w-3 h-3" />
            )}
            <span>Titik Tujuan</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-[11px] font-bold text-teal-900 bg-teal-50 border border-teal-200 px-2 py-0.5 rounded-md">
            OpenStreetMap · Geoapify
          </span>
          <button
            type="button"
            onClick={handleCenterGps}
            className="px-2.5 py-1 rounded-lg bg-white hover:bg-teal-50 border border-slate-300 text-teal-800 text-[11px] font-bold inline-flex items-center gap-1"
          >
            <Compass className="w-3 h-3 text-teal-700" />
            <span>GPS</span>
          </button>
        </div>
      </div>

      {/* Interactive OpenStreetMap Viewport */}
      <div className="relative w-full h-[300px] sm:h-[340px] bg-slate-100">
        <div ref={mapContainerRef} className="w-full h-full z-0" />

        {/* Smooth Zoom + / - Controls */}
        <div className="absolute top-3 right-3 z-[450] flex flex-col gap-1.5">
          <button
            type="button"
            onClick={() => osmMapRef.current?.zoomIn()}
            aria-label="Perbesar peta"
            className="w-9 h-9 rounded-xl bg-white/95 hover:bg-teal-50 border border-slate-300 text-slate-800 flex items-center justify-center shadow-md"
          >
            <Plus className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => osmMapRef.current?.zoomOut()}
            aria-label="Perkecil peta"
            className="w-9 h-9 rounded-xl bg-white/95 hover:bg-teal-50 border border-slate-300 text-slate-800 flex items-center justify-center shadow-md"
          >
            <Minus className="w-4 h-4" />
          </button>
        </div>

        {snapping && (
          <div className="absolute top-3 left-3 z-[450] bg-white/95 border border-teal-300 text-teal-900 rounded-xl px-3 py-1.5 text-xs font-bold shadow-md inline-flex items-center gap-1.5">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-teal-700" />
            <span>Menempelkan pin ke jalan terdekat...</span>
          </div>
        )}

        {mapNotice && (
          <div className="absolute bottom-2.5 left-2.5 right-2.5 z-[450] bg-amber-50 border border-amber-300 text-amber-950 rounded-xl px-3 py-2 text-xs font-bold shadow-md">
            {mapNotice}
          </div>
        )}
      </div>
    </div>
  );
}
