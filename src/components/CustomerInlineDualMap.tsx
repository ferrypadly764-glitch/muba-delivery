import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { Compass, Loader2, Map as MapIcon, MapPin, Navigation } from 'lucide-react';
import {
  isWithinIndonesia,
  LatLngPoint,
  MapProviderChoice,
  OUT_OF_RANGE_MESSAGE,
  ServiceType,
} from '../types/order';
import type { GoogleRouteResult } from './GoogleMapsBackupView';

const LazyGoogleMapsBackupView = lazy(() => import('./GoogleMapsBackupView'));

interface CustomerInlineDualMapProps {
  activeMapProvider: MapProviderChoice;
  onChangeMapProvider: (provider: MapProviderChoice) => void;
  serviceType?: ServiceType;
  pickupCoords?: LatLngPoint;
  destinationCoords?: LatLngPoint;
  userCoords: LatLngPoint | null;
  fallbackCenter: LatLngPoint;
  onPickPoint: (target: 'pickup' | 'destination', coords: LatLngPoint) => void;
  onPickPlace?: (
    target: 'pickup' | 'destination',
    coords: LatLngPoint,
    address: string
  ) => void;
  onRequestGps: () => void;
  onGoogleRouteComputed: (result: GoogleRouteResult) => void;
  onGoogleRouteComputingChange: (loading: boolean) => void;
}

function createPinIcon(color: string, label: string): L.DivIcon {
  return L.divIcon({
    className: 'mubajek-inline-pin',
    html: `<div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-100%);">
      <div style="padding:2px 7px;border-radius:8px;background:${color};color:#ffffff;font-size:10px;font-weight:800;white-space:nowrap;border:2px solid #ffffff;box-shadow:0 3px 10px rgba(15,23,42,0.3);">${label}</div>
      <div style="width:4px;height:7px;background:${color};border-radius:9999px;margin-top:-1px;"></div>
    </div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

export function CustomerInlineDualMap({
  activeMapProvider,
  onChangeMapProvider,
  serviceType = 'BIKE',
  pickupCoords,
  destinationCoords,
  userCoords,
  fallbackCenter,
  onPickPoint,
  onPickPlace,
  onRequestGps,
  onGoogleRouteComputed,
  onGoogleRouteComputingChange,
}: CustomerInlineDualMapProps) {
  const [tapTarget, setTapTarget] = useState<'pickup' | 'destination'>(() =>
    pickupCoords && !destinationCoords ? 'destination' : 'pickup'
  );
  const [boundsError, setBoundsError] = useState<string>('');

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const osmMapRef = useRef<L.Map | null>(null);
  const overlayLayerRef = useRef<L.LayerGroup | null>(null);

  const tapTargetRef = useRef(tapTarget);
  const onPickPointRef = useRef(onPickPoint);
  const onPickPlaceRef = useRef(onPickPlace);
  const pickupRef = useRef(pickupCoords);
  const destRef = useRef(destinationCoords);

  useEffect(() => {
    tapTargetRef.current = tapTarget;
    onPickPointRef.current = onPickPoint;
    onPickPlaceRef.current = onPickPlace;
    pickupRef.current = pickupCoords;
    destRef.current = destinationCoords;
  }, [tapTarget, onPickPoint, onPickPlace, pickupCoords, destinationCoords]);

  const validUserCoords =
    userCoords && isWithinIndonesia(userCoords.lat, userCoords.lng)
      ? userCoords
      : null;

  const mapCenter: LatLngPoint =
    pickupCoords ||
    destinationCoords ||
    validUserCoords ||
    (isWithinIndonesia(fallbackCenter.lat, fallbackCenter.lng)
      ? fallbackCenter
      : { lat: -2.8886, lng: 103.8414 });

  // Mount OpenStreetMap (Leaflet) only when activeMapProvider === 'osm'
  useEffect(() => {
    if (activeMapProvider !== 'osm' || !mapContainerRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [mapCenter.lat, mapCenter.lng],
      zoom: 14,
      zoomControl: true,
      attributionControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap',
    }).addTo(map);

    const group = L.layerGroup().addTo(map);
    overlayLayerRef.current = group;

    map.on('click', (ev: L.LeafletMouseEvent) => {
      const { lat, lng } = ev.latlng;
      if (!isWithinIndonesia(lat, lng)) {
        setBoundsError(OUT_OF_RANGE_MESSAGE);
        return;
      }
      setBoundsError('');
      const currentTarget = tapTargetRef.current;
      onPickPointRef.current(currentTarget, { lat, lng });
      if (currentTarget === 'pickup' && !destRef.current) {
        setTapTarget('destination');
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
      overlayLayerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeMapProvider]);

  // Sync OSM markers and OSRM route line whenever coords change
  useEffect(() => {
    if (activeMapProvider !== 'osm') return;
    const map = osmMapRef.current;
    const group = overlayLayerRef.current;
    if (!map || !group) return;

    group.clearLayers();
    const pts: LatLngPoint[] = [];

    if (validUserCoords) {
      L.circleMarker([validUserCoords.lat, validUserCoords.lng], {
        radius: 6,
        color: '#ffffff',
        weight: 2,
        fillColor: '#0284c7',
        fillOpacity: 0.95,
      })
        .bindTooltip('GPS Anda')
        .addTo(group);
    }

    if (pickupCoords && isWithinIndonesia(pickupCoords.lat, pickupCoords.lng)) {
      pts.push(pickupCoords);
      L.marker([pickupCoords.lat, pickupCoords.lng], {
        icon: createPinIcon('#0f766e', 'Jemput'),
      }).addTo(group);
    }

    if (
      destinationCoords &&
      isWithinIndonesia(destinationCoords.lat, destinationCoords.lng)
    ) {
      pts.push(destinationCoords);
      L.marker([destinationCoords.lat, destinationCoords.lng], {
        icon: createPinIcon('#d97706', 'Tujuan'),
      }).addTo(group);
    }

    if (pts.length >= 2) {
      map.fitBounds(
        L.latLngBounds(pts.map((p) => [p.lat, p.lng])),
        { padding: [38, 38], maxZoom: 15 }
      );
    } else if (pts.length === 1) {
      map.panTo([pts[0].lat, pts[0].lng]);
    } else if (validUserCoords) {
      map.panTo([validUserCoords.lat, validUserCoords.lng]);
    }

    if (
      !pickupCoords ||
      !destinationCoords ||
      !isWithinIndonesia(pickupCoords.lat, pickupCoords.lng) ||
      !isWithinIndonesia(destinationCoords.lat, destinationCoords.lng)
    ) {
      return;
    }

    let cancelled = false;
    const coordsQuery = `${pickupCoords.lng},${pickupCoords.lat};${destinationCoords.lng},${destinationCoords.lat}`;
    fetch(
      `https://router.project-osrm.org/route/v1/driving/${coordsQuery}?overview=full&geometries=geojson`
    )
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: {
            routes?: Array<{
              geometry?: { coordinates?: Array<[number, number]> };
            }>;
          } | null
        ) => {
          if (cancelled || !overlayLayerRef.current) return;
          const coords = data?.routes?.[0]?.geometry?.coordinates;
          if (Array.isArray(coords) && coords.length >= 2) {
            const latLngs = coords.map(
              ([lng, lat]) => [lat, lng] as [number, number]
            );
            L.polyline(latLngs, {
              color: '#0f766e',
              weight: 4,
              opacity: 0.9,
            }).addTo(overlayLayerRef.current);
          } else {
            L.polyline(
              [
                [pickupCoords.lat, pickupCoords.lng],
                [destinationCoords.lat, destinationCoords.lng],
              ],
              {
                color: '#0f766e',
                weight: 4,
                opacity: 0.85,
                dashArray: '6, 6',
              }
            ).addTo(overlayLayerRef.current);
          }
        }
      )
      .catch(() => {
        if (cancelled || !overlayLayerRef.current) return;
        L.polyline(
          [
            [pickupCoords.lat, pickupCoords.lng],
            [destinationCoords.lat, destinationCoords.lng],
          ],
          {
            color: '#0f766e',
            weight: 4,
            opacity: 0.85,
            dashArray: '6, 6',
          }
        ).addTo(overlayLayerRef.current);
      });

    return () => {
      cancelled = true;
    };
  }, [activeMapProvider, pickupCoords, destinationCoords, validUserCoords]);

  const handleCenterGps = () => {
    setBoundsError('');
    onRequestGps();
    if (activeMapProvider === 'osm' && osmMapRef.current && validUserCoords) {
      osmMapRef.current.setView([validUserCoords.lat, validUserCoords.lng], 15);
    }
  };

  return (
    <div className="border border-slate-200 rounded-2xl overflow-hidden bg-white shadow-xs">
      {/* Dual Map Header Controls */}
      <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-bold text-slate-600 inline-flex items-center gap-1 mr-1">
            <MapIcon className="w-3.5 h-3.5 text-teal-700" />
            <span>Ketuk peta untuk atur:</span>
          </span>
          <button
            type="button"
            onClick={() => setTapTarget('pickup')}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold inline-flex items-center gap-1 border transition-colors ${
              tapTarget === 'pickup'
                ? 'bg-teal-700 text-white border-teal-700'
                : 'bg-white text-slate-700 border-slate-300 hover:border-teal-500'
            }`}
          >
            <MapPin className="w-3 h-3" />
            <span>Titik Jemput</span>
          </button>
          <button
            type="button"
            onClick={() => setTapTarget('destination')}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold inline-flex items-center gap-1 border transition-colors ${
              tapTarget === 'destination'
                ? 'bg-amber-600 text-white border-amber-600'
                : 'bg-white text-slate-700 border-slate-300 hover:border-amber-500'
            }`}
          >
            <Navigation className="w-3 h-3" />
            <span>Titik Tujuan</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-[11px] font-bold text-teal-900 bg-teal-50 border border-teal-200 px-2 py-0.5 rounded-md">
            {activeMapProvider === 'osm'
              ? 'Peta Utama: OpenStreetMap'
              : 'Peta Cadangan: Google Maps'}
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

      {/* Interactive Dual Map Viewport */}
      <div className="relative w-full h-[290px] sm:h-[330px] bg-slate-100">
        {activeMapProvider === 'osm' ? (
          <div ref={mapContainerRef} className="w-full h-full z-0" />
        ) : (
          <Suspense
            fallback={
              <div className="w-full h-full flex flex-col items-center justify-center gap-2 bg-slate-50 text-teal-800">
                <Loader2 className="w-6 h-6 animate-spin" />
                <span className="text-xs font-bold">
                  Memuat peta cadangan Google Maps...
                </span>
              </div>
            }
          >
            <LazyGoogleMapsBackupView
              center={mapCenter}
              zoom={14}
              pickupCoords={pickupCoords}
              destinationCoords={destinationCoords}
              userCoords={validUserCoords}
              draggablePickup
              draggableDestination
              computeRoute
              enablePlacesSearch
              searchPlaceholder={
                tapTarget === 'pickup'
                  ? serviceType === 'DELIVERY'
                    ? 'Cari alamat ambil paket di Google Maps...'
                    : 'Cari alamat titik jemput di Google Maps...'
                  : serviceType === 'DELIVERY'
                    ? 'Cari alamat tujuan paket...'
                    : 'Cari alamat titik tujuan di Google Maps...'
              }
              onMapClick={(coords) => {
                if (!isWithinIndonesia(coords.lat, coords.lng)) {
                  setBoundsError(OUT_OF_RANGE_MESSAGE);
                  return;
                }
                setBoundsError('');
                const currentTarget = tapTargetRef.current;
                onPickPointRef.current(currentTarget, coords);
                if (currentTarget === 'pickup' && !destRef.current) {
                  setTapTarget('destination');
                }
              }}
              onPickupDragEnd={(coords) => {
                if (!isWithinIndonesia(coords.lat, coords.lng)) {
                  setBoundsError(OUT_OF_RANGE_MESSAGE);
                  return;
                }
                setBoundsError('');
                onPickPointRef.current('pickup', coords);
              }}
              onDestDragEnd={(coords) => {
                if (!isWithinIndonesia(coords.lat, coords.lng)) {
                  setBoundsError(OUT_OF_RANGE_MESSAGE);
                  return;
                }
                setBoundsError('');
                onPickPointRef.current('destination', coords);
              }}
              onPlacePicked={(coords, address) => {
                if (!isWithinIndonesia(coords.lat, coords.lng)) {
                  setBoundsError(OUT_OF_RANGE_MESSAGE);
                  return;
                }
                setBoundsError('');
                const currentTarget = tapTargetRef.current;
                if (onPickPlaceRef.current) {
                  onPickPlaceRef.current(currentTarget, coords, address);
                } else {
                  onPickPointRef.current(currentTarget, coords);
                }
                if (currentTarget === 'pickup' && !destRef.current) {
                  setTapTarget('destination');
                }
              }}
              onRouteComputed={onGoogleRouteComputed}
              onRouteComputingChange={onGoogleRouteComputingChange}
              onFallbackToPrimary={() => onChangeMapProvider('osm')}
            />
          </Suspense>
        )}

        {/* Top-Right Corner Dual Map Toggle Button */}
        <div className="absolute top-2.5 right-2.5 z-[450]">
          {activeMapProvider === 'osm' ? (
            <button
              type="button"
              onClick={() => {
                setBoundsError('');
                onChangeMapProvider('Google');
              }}
              className="min-h-[36px] px-3 py-1.5 rounded-xl bg-white/95 hover:bg-teal-50 border-2 border-teal-700 text-teal-950 text-[11px] sm:text-xs font-extrabold shadow-lg transition-colors"
            >
              Peta kurang akurat ? Ganti ke Google Maps
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setBoundsError('');
                onChangeMapProvider('osm');
              }}
              className="min-h-[36px] px-3 py-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 border-2 border-white text-white text-[11px] sm:text-xs font-extrabold shadow-lg transition-colors"
            >
              Balik ke peta utama
            </button>
          )}
        </div>

        {boundsError && (
          <div className="absolute bottom-2.5 left-2.5 right-2.5 z-[450] bg-rose-50 border border-rose-300 text-rose-900 rounded-xl px-3 py-2 text-xs font-bold shadow-md">
            {boundsError}
          </div>
        )}
      </div>
    </div>
  );
}
