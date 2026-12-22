import { KeyboardEvent, useCallback, useEffect, useRef, useState } from 'react';
import {
  AdvancedMarker,
  APIProvider,
  Map as GoogleMap,
  Pin,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import { AlertTriangle, Loader2, MapPin, Search, X } from 'lucide-react';
import {
  isWithinIndonesia,
  LatLngPoint,
  MAX_ROUTE_DISTANCE_KM,
  MAX_ROUTE_DURATION_SECONDS,
  OUT_OF_RANGE_MESSAGE,
} from '../types/order';

const GOOGLE_MAPS_API_KEY = (
  import.meta.env.VITE_GOOGLE_MAPS_API_KEY || ''
).trim();

const INTERNAL_ATTRIBUTION_IDS = ['gmp_mcp_codeassist_v1_aistudio'];

function emitGmpQuotaExceeded(detailMessage: string) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent('gmp-quota-exceeded', {
      detail: { message: detailMessage },
    })
  );
}

let quotaHooksInstalled = false;
function ensureQuotaHooksInstalled() {
  if (quotaHooksInstalled || typeof window === 'undefined') return;
  quotaHooksInstalled = true;

  const prevAuthFailure = (
    window as unknown as { gm_authFailure?: () => void }
  ).gm_authFailure;
  (window as unknown as { gm_authFailure?: () => void }).gm_authFailure =
    () => {
      emitGmpQuotaExceeded(
        'Google Maps mengalami gangguan kuota atau otorisasi API key.'
      );
      if (typeof prevAuthFailure === 'function') {
        prevAuthFailure();
      }
    };

  const origConsoleError = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    const joined = args
      .map((a) => (typeof a === 'string' ? a : String(a ?? '')))
      .join(' ');
    if (
      /OverQuotaMapError|QuotaExceededError|OVER_QUERY_LIMIT/i.test(joined)
    ) {
      emitGmpQuotaExceeded(joined);
    }
    origConsoleError(...args);
  };
}

export interface GoogleRouteResult {
  distanceKm: number;
  durationSeconds: number;
  outOfRange: boolean;
  errorMessage?: string;
}

export interface GoogleMapsBackupViewProps {
  center: LatLngPoint;
  zoom?: number;
  pickupCoords?: LatLngPoint;
  destinationCoords?: LatLngPoint;
  userCoords?: LatLngPoint | null;
  selectedCoords?: LatLngPoint;
  draggableSelected?: boolean;
  draggablePickup?: boolean;
  draggableDestination?: boolean;
  computeRoute?: boolean;
  enablePlacesSearch?: boolean;
  searchPlaceholder?: string;
  onMapClick?: (coords: LatLngPoint) => void;
  onSelectedDragEnd?: (coords: LatLngPoint, label: string) => void;
  onPickupDragEnd?: (coords: LatLngPoint) => void;
  onDestDragEnd?: (coords: LatLngPoint) => void;
  onPlacePicked?: (coords: LatLngPoint, address: string) => void;
  onRouteComputed?: (result: GoogleRouteResult) => void;
  onRouteComputingChange?: (loading: boolean) => void;
  onFallbackToPrimary?: () => void;
}

function CameraController({
  center,
  hasRoute,
}: {
  center: LatLngPoint;
  hasRoute: boolean;
}) {
  const map = useMap();
  const lastCenterRef = useRef<string>('');

  useEffect(() => {
    if (!map || hasRoute) return;
    const key = `${center.lat.toFixed(5)},${center.lng.toFixed(5)}`;
    if (lastCenterRef.current === key) return;
    lastCenterRef.current = key;
    map.panTo(center);
  }, [map, center, hasRoute]);

  return null;
}

interface GmpLatLngLike {
  lat: (() => number) | number;
  lng: (() => number) | number;
}

function GoogleMapClickController({
  onMapClick,
}: {
  onMapClick?: (coords: LatLngPoint) => void;
}) {
  const map = useMap();
  const onMapClickRef = useRef(onMapClick);

  useEffect(() => {
    onMapClickRef.current = onMapClick;
  }, [onMapClick]);

  useEffect(() => {
    if (!map) return;
    const gMap = map as unknown as {
      addListener?: (
        eventName: string,
        handler: (ev: { latLng?: GmpLatLngLike | null }) => void
      ) => { remove?: () => void };
    };
    if (typeof gMap.addListener !== 'function') return;

    const listener = gMap.addListener('click', (ev) => {
      const latLng = ev?.latLng;
      if (!latLng || !onMapClickRef.current) return;
      const lat =
        typeof latLng.lat === 'function' ? latLng.lat() : Number(latLng.lat);
      const lng =
        typeof latLng.lng === 'function' ? latLng.lng() : Number(latLng.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      onMapClickRef.current({ lat, lng });
    });

    return () => {
      if (listener && typeof listener.remove === 'function') {
        listener.remove();
      }
    };
  }, [map]);

  return null;
}

interface GmpPolyline {
  setOptions: (opts: {
    strokeColor?: string;
    strokeOpacity?: number;
    strokeWeight?: number;
    clickable?: boolean;
  }) => void;
  setMap: (map: unknown | null) => void;
}

interface GmpPlaceDetails {
  location?: GmpLatLngLike | null;
  displayName?: string | null;
  formattedAddress?: string | null;
  fetchFields: (opts: { fields: string[] }) => Promise<unknown>;
}

interface GmpAutocompleteSuggestion {
  placePrediction?: {
    placeId?: string;
    text: { text: string };
    toPlace: () => GmpPlaceDetails;
  };
}

function GoogleRouteController({
  pickupCoords,
  destinationCoords,
  onRouteComputed,
  onRouteComputingChange,
}: {
  pickupCoords?: LatLngPoint;
  destinationCoords?: LatLngPoint;
  onRouteComputed?: (result: GoogleRouteResult) => void;
  onRouteComputingChange?: (loading: boolean) => void;
}) {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');
  const polylinesRef = useRef<GmpPolyline[]>([]);
  const onRouteComputedRef = useRef(onRouteComputed);
  const onLoadingRef = useRef(onRouteComputingChange);

  useEffect(() => {
    onRouteComputedRef.current = onRouteComputed;
    onLoadingRef.current = onRouteComputingChange;
  }, [onRouteComputed, onRouteComputingChange]);

  const pickupLat = pickupCoords?.lat;
  const pickupLng = pickupCoords?.lng;
  const destLat = destinationCoords?.lat;
  const destLng = destinationCoords?.lng;

  useEffect(() => {
    polylinesRef.current.forEach((p) => p.setMap(null));
    polylinesRef.current = [];

    if (
      !routesLib ||
      !map ||
      pickupLat === undefined ||
      pickupLng === undefined ||
      destLat === undefined ||
      destLng === undefined
    ) {
      onLoadingRef.current?.(false);
      return;
    }

    if (
      !isWithinIndonesia(pickupLat, pickupLng) ||
      !isWithinIndonesia(destLat, destLng)
    ) {
      onLoadingRef.current?.(false);
      onRouteComputedRef.current?.({
        distanceKm: 0,
        durationSeconds: 0,
        outOfRange: true,
        errorMessage: OUT_OF_RANGE_MESSAGE,
      });
      return;
    }

    let cancelled = false;
    onLoadingRef.current?.(true);

    const request = {
      origin: { lat: pickupLat, lng: pickupLng },
      destination: { lat: destLat, lng: destLng },
      travelMode: 'DRIVING',
      fields: ['path', 'distanceMeters', 'durationMillis', 'viewport'],
    };

    const routeClass = routesLib.Route as unknown as {
      computeRoutes: (
        req: typeof request
      ) => Promise<{
        routes?: Array<{
          distanceMeters?: number;
          durationMillis?: number;
          viewport?: unknown;
          path?: unknown[];
          createPolylines?: () => GmpPolyline[];
        }>;
      }>;
    };

    routeClass
      .computeRoutes(request)
      .then(({ routes }) => {
        if (cancelled) return;
        onLoadingRef.current?.(false);

        if (!routes || routes.length === 0) {
          onRouteComputedRef.current?.({
            distanceKm: 0,
            durationSeconds: 0,
            outOfRange: false,
            errorMessage:
              'Rute Google Maps tidak ditemukan untuk titik ini.',
          });
          return;
        }

        const primaryRoute = routes[0];
        let newPolylines: GmpPolyline[] = [];
        if (typeof primaryRoute.createPolylines === 'function') {
          newPolylines = primaryRoute.createPolylines();
        } else if (Array.isArray(primaryRoute.path)) {
          const PolylineCtor = (
            window as unknown as {
              google?: {
                maps?: {
                  Polyline?: new (opts: {
                    path: unknown[];
                    geodesic?: boolean;
                    clickable?: boolean;
                  }) => GmpPolyline;
                };
              };
            }
          ).google?.maps?.Polyline;
          if (PolylineCtor) {
            newPolylines = [
              new PolylineCtor({
                path: primaryRoute.path,
                geodesic: true,
                clickable: false,
              }),
            ];
          }
        }

        newPolylines.forEach((polyline) => {
          polyline.setOptions({
            strokeColor: '#0f766e',
            strokeOpacity: 0.92,
            strokeWeight: 5,
            clickable: false,
          });
          polyline.setMap(map);
        });
        polylinesRef.current = newPolylines;

        if (primaryRoute.viewport) {
          (
            map as unknown as {
              fitBounds: (bounds: unknown, padding?: number) => void;
            }
          ).fitBounds(primaryRoute.viewport, 44);
        }

        const distanceMeters = Number(primaryRoute.distanceMeters || 0);
        const durationMillis = Number(primaryRoute.durationMillis || 0);
        const distanceKm = Math.max(
          0.1,
          Math.round((distanceMeters / 1000) * 10) / 10
        );
        const durationSeconds = Math.max(1, Math.round(durationMillis / 1000));
        const outOfRange =
          distanceKm > MAX_ROUTE_DISTANCE_KM ||
          durationSeconds > MAX_ROUTE_DURATION_SECONDS;

        onRouteComputedRef.current?.({
          distanceKm,
          durationSeconds,
          outOfRange,
          errorMessage: outOfRange ? OUT_OF_RANGE_MESSAGE : undefined,
        });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        onLoadingRef.current?.(false);
        const message = err instanceof Error ? err.message : String(err ?? '');
        const code =
          typeof err === 'object' && err !== null && 'code' in err
            ? String((err as { code?: unknown }).code ?? '')
            : '';
        if (
          code === 'OVER_QUERY_LIMIT' ||
          /quota|over.?quota|resource.?exhausted/i.test(message)
        ) {
          emitGmpQuotaExceeded(message);
        }
        onRouteComputedRef.current?.({
          distanceKm: 0,
          durationSeconds: 0,
          outOfRange: false,
          errorMessage: 'Gagal menghitung rute Google Maps.',
        });
      });

    return () => {
      cancelled = true;
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
    };
  }, [routesLib, map, pickupLat, pickupLng, destLat, destLng]);

  return null;
}

function GooglePlacesSearchOverlay({
  biasCenter,
  placeholder,
  onSelectPlace,
}: {
  biasCenter?: LatLngPoint | null;
  placeholder?: string;
  onSelectPlace: (coords: LatLngPoint, address: string) => void;
}) {
  const map = useMap();
  const placesLib = useMapsLibrary('places');
  const sessionTokenRef = useRef<unknown>(null);
  const [queryText, setQueryText] = useState('');
  const [suggestions, setSuggestions] = useState<GmpAutocompleteSuggestion[]>(
    []
  );
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    if (!placesLib) return;
    const trimmed = queryText.trim();
    if (trimmed.length < 3) {
      setSuggestions([]);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      const { AutocompleteSessionToken, AutocompleteSuggestion } =
        placesLib as unknown as {
          AutocompleteSessionToken: new () => unknown;
          AutocompleteSuggestion: {
            fetchAutocompleteSuggestions: (
              req: Record<string, unknown>
            ) => Promise<{ suggestions?: GmpAutocompleteSuggestion[] }>;
          };
        };
      if (!sessionTokenRef.current) {
        sessionTokenRef.current = new AutocompleteSessionToken();
      }
      setSearching(true);
      const req: Record<string, unknown> = {
        input: trimmed,
        sessionToken: sessionTokenRef.current,
        includedRegionCodes: ['id'],
        ...(biasCenter && isWithinIndonesia(biasCenter.lat, biasCenter.lng)
          ? { locationBias: { lat: biasCenter.lat, lng: biasCenter.lng } }
          : {}),
      };
      AutocompleteSuggestion.fetchAutocompleteSuggestions(req)
        .then((res) => {
          if (cancelled) return;
          setSuggestions(res.suggestions || []);
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          const message = err instanceof Error ? err.message : String(err ?? '');
          if (/quota|over.?quota|resource.?exhausted/i.test(message)) {
            emitGmpQuotaExceeded(message);
          }
          setSuggestions([]);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 350);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [placesLib, queryText, biasCenter]);

  const handleSelectSuggestion = useCallback(
    async (suggestion: GmpAutocompleteSuggestion) => {
      if (!placesLib || !suggestion.placePrediction) return;
      try {
        const place = suggestion.placePrediction.toPlace();
        await place.fetchFields({
          fields: ['location', 'displayName', 'formattedAddress'],
        });
        sessionTokenRef.current = null;
        setSuggestions([]);

        const loc = place.location;
        if (!loc) return;
        const lat = typeof loc.lat === 'function' ? loc.lat() : Number(loc.lat);
        const lng = typeof loc.lng === 'function' ? loc.lng() : Number(loc.lng);
        if (!isWithinIndonesia(lat, lng)) return;

        const displayName =
          typeof place.displayName === 'string' ? place.displayName.trim() : '';
        const formattedAddress =
          typeof place.formattedAddress === 'string'
            ? place.formattedAddress.trim()
            : '';
        const label =
          displayName && formattedAddress
            ? formattedAddress.toLowerCase().includes(displayName.toLowerCase())
              ? formattedAddress
              : `${displayName}, ${formattedAddress}`
            : formattedAddress ||
              displayName ||
              suggestion.placePrediction.text.text;
        setQueryText(label);
        if (map) {
          map.panTo({ lat, lng });
          map.setZoom(16);
        }
        onSelectPlace({ lat, lng }, label);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err ?? '');
        if (/quota|over.?quota|resource.?exhausted/i.test(message)) {
          emitGmpQuotaExceeded(message);
        }
      }
    },
    [placesLib, map, onSelectPlace]
  );

  const handleEnterSearch = useCallback(async () => {
    const trimmed = queryText.trim();
    if (!trimmed) return;
    if (suggestions.length > 0) {
      await handleSelectSuggestion(suggestions[0]);
      return;
    }
    if (trimmed.length < 3) return;
    setSearching(true);
    try {
      const res = await fetch('/api/maps/resolve-address', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          address: trimmed,
          provider: 'google',
          biasLat:
            biasCenter && isWithinIndonesia(biasCenter.lat, biasCenter.lng)
              ? biasCenter.lat
              : undefined,
          biasLng:
            biasCenter && isWithinIndonesia(biasCenter.lat, biasCenter.lng)
              ? biasCenter.lng
              : undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        found?: boolean;
        lat?: number;
        lng?: number;
        address?: string;
        quotaExceeded?: boolean;
      };
      if (data.quotaExceeded) {
        emitGmpQuotaExceeded('Kuota pencarian Google Maps tercapai.');
      }
      if (
        res.ok &&
        data.found &&
        typeof data.lat === 'number' &&
        typeof data.lng === 'number' &&
        isWithinIndonesia(data.lat, data.lng)
      ) {
        const label = (data.address || trimmed).trim();
        setSuggestions([]);
        setQueryText(label);
        if (map) {
          map.panTo({ lat: data.lat, lng: data.lng });
          map.setZoom(16);
        }
        onSelectPlace({ lat: data.lat, lng: data.lng }, label);
      }
    } catch {
      // Ignore transient network errors
    } finally {
      setSearching(false);
    }
  }, [queryText, suggestions, handleSelectSuggestion, biasCenter, map, onSelectPlace]);

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void handleEnterSearch();
    }
  };

  return (
    <div className="absolute top-14 left-2.5 right-2.5 sm:top-3 sm:left-3 sm:right-auto sm:w-80 max-w-sm z-[460]">
      <div className="relative">
        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={queryText}
          onChange={(e) => setQueryText(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder || 'Cari alamat / resto di Google Maps...'}
          className="w-full min-h-[40px] pl-9 pr-14 py-1.5 bg-white/95 backdrop-blur-sm border border-slate-300 focus:border-teal-600 focus:outline-none rounded-xl text-xs font-medium text-slate-900 shadow-md"
        />
        <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
          {searching && (
            <Loader2 className="w-3.5 h-3.5 text-teal-700 animate-spin pointer-events-none" />
          )}
          {queryText && !searching && (
            <button
              type="button"
              onClick={() => {
                setQueryText('');
                setSuggestions([]);
              }}
              aria-label="Hapus pencarian"
              className="p-1 rounded-md text-slate-400 hover:text-slate-700"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
      {suggestions.length > 0 && (
        <ul className="mt-1 bg-white border border-slate-200 rounded-xl shadow-xl max-h-52 overflow-y-auto divide-y divide-slate-100">
          {suggestions.map((suggestion, idx) => (
            <li key={`${suggestion.placePrediction?.placeId || idx}`}>
              <button
                type="button"
                onClick={() => void handleSelectSuggestion(suggestion)}
                className="w-full text-left px-3 py-2 hover:bg-teal-50 text-xs text-slate-800 flex items-start gap-2"
              >
                <MapPin className="w-3.5 h-3.5 text-teal-700 shrink-0 mt-0.5" />
                <span>{suggestion.placePrediction?.text.text}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function GoogleMapsBackupView({
  center,
  zoom = 14,
  pickupCoords,
  destinationCoords,
  userCoords,
  selectedCoords,
  draggableSelected = false,
  draggablePickup = false,
  draggableDestination = false,
  computeRoute = false,
  enablePlacesSearch = false,
  searchPlaceholder,
  onMapClick,
  onSelectedDragEnd,
  onPickupDragEnd,
  onDestDragEnd,
  onPlacePicked,
  onRouteComputed,
  onRouteComputingChange,
  onFallbackToPrimary,
}: GoogleMapsBackupViewProps) {
  const [authError, setAuthError] = useState<boolean>(false);

  useEffect(() => {
    ensureQuotaHooksInstalled();
    const handleQuota = () => setAuthError(true);
    window.addEventListener('gmp-quota-exceeded', handleQuota);
    return () => {
      window.removeEventListener('gmp-quota-exceeded', handleQuota);
    };
  }, []);

  if (!GOOGLE_MAPS_API_KEY) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center p-5 bg-amber-50 text-center gap-3">
        <AlertTriangle className="w-8 h-8 text-amber-700" />
        <div className="space-y-1 max-w-md">
          <p className="text-sm font-extrabold text-amber-950">
            API Key Google Maps Belum Diisi
          </p>
          <p className="text-xs text-amber-900 leading-relaxed">
            Isi variabel <code className="font-mono font-bold">VITE_GOOGLE_MAPS_API_KEY</code> di panel Secrets atau file <code className="font-mono font-bold">.env</code>, atau kembali gunakan peta utama OpenStreetMap.
          </p>
        </div>
        {onFallbackToPrimary && (
          <button
            type="button"
            onClick={onFallbackToPrimary}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-extrabold shadow-xs"
          >
            Balik ke peta utama
          </button>
        )}
      </div>
    );
  }

  const hasRoutePair = Boolean(computeRoute && pickupCoords && destinationCoords);

  return (
    <div className="relative w-full h-full">
      {authError && (
        <div className="absolute bottom-3 left-3 right-3 z-[470] bg-amber-50 border border-amber-300 text-amber-950 rounded-xl px-3 py-2 text-[11px] font-bold shadow-md flex items-center justify-between gap-2">
          <span>
            Google Maps mengalami batas kuota/izin. Anda bisa kembali ke OpenStreetMap kapan saja.
          </span>
          {onFallbackToPrimary && (
            <button
              type="button"
              onClick={onFallbackToPrimary}
              className="px-2.5 py-1 rounded-lg bg-teal-700 text-white text-[11px] font-extrabold shrink-0"
            >
              Balik ke peta utama
            </button>
          )}
        </div>
      )}

      <APIProvider apiKey={GOOGLE_MAPS_API_KEY} language="id" region="ID">
        <GoogleMap
          className="w-full h-full"
          mapId="DEMO_MAP_ID"
          defaultCenter={center}
          defaultZoom={zoom}
          gestureHandling="greedy"
          clickableIcons={false}
          streetViewControl={false}
          mapTypeControl={false}
          fullscreenControl={false}
          internalUsageAttributionIds={INTERNAL_ATTRIBUTION_IDS}
        >
          <CameraController center={center} hasRoute={hasRoutePair} />
          <GoogleMapClickController onMapClick={onMapClick} />

          {enablePlacesSearch && onPlacePicked && (
            <GooglePlacesSearchOverlay
              biasCenter={userCoords || center}
              placeholder={searchPlaceholder}
              onSelectPlace={onPlacePicked}
            />
          )}

          {computeRoute && (
            <GoogleRouteController
              pickupCoords={pickupCoords}
              destinationCoords={destinationCoords}
              onRouteComputed={onRouteComputed}
              onRouteComputingChange={onRouteComputingChange}
            />
          )}

          {userCoords && isWithinIndonesia(userCoords.lat, userCoords.lng) && (
            <AdvancedMarker position={userCoords} title="Lokasi GPS Anda">
              <Pin
                background="#0284c7"
                borderColor="#ffffff"
                glyphColor="#ffffff"
                scale={0.85}
              />
            </AdvancedMarker>
          )}

          {pickupCoords && isWithinIndonesia(pickupCoords.lat, pickupCoords.lng) && (
            <AdvancedMarker
              position={pickupCoords}
              draggable={draggablePickup}
              title="Titik Jemput"
              onDragEnd={(ev) => {
                const pos = ev.latLng;
                if (!pos || !onPickupDragEnd) return;
                const lat =
                  typeof pos.lat === 'function' ? pos.lat() : Number(pos.lat);
                const lng =
                  typeof pos.lng === 'function' ? pos.lng() : Number(pos.lng);
                onPickupDragEnd({ lat, lng });
              }}
            >
              <Pin
                background="#0f766e"
                borderColor="#ffffff"
                glyphColor="#ffffff"
              />
            </AdvancedMarker>
          )}

          {destinationCoords &&
            isWithinIndonesia(destinationCoords.lat, destinationCoords.lng) && (
              <AdvancedMarker
                position={destinationCoords}
                draggable={draggableDestination}
                title="Titik Tujuan"
                onDragEnd={(ev) => {
                  const pos = ev.latLng;
                  if (!pos || !onDestDragEnd) return;
                  const lat =
                    typeof pos.lat === 'function' ? pos.lat() : Number(pos.lat);
                  const lng =
                    typeof pos.lng === 'function' ? pos.lng() : Number(pos.lng);
                  onDestDragEnd({ lat, lng });
                }}
              >
                <Pin
                  background="#d97706"
                  borderColor="#ffffff"
                  glyphColor="#ffffff"
                />
              </AdvancedMarker>
            )}

          {selectedCoords &&
            isWithinIndonesia(selectedCoords.lat, selectedCoords.lng) && (
              <AdvancedMarker
                position={selectedCoords}
                draggable={draggableSelected}
                title="Titik Terpilih"
                onDragEnd={(ev) => {
                  const pos = ev.latLng;
                  if (!pos || !onSelectedDragEnd) return;
                  const lat =
                    typeof pos.lat === 'function' ? pos.lat() : Number(pos.lat);
                  const lng =
                    typeof pos.lng === 'function' ? pos.lng() : Number(pos.lng);
                  onSelectedDragEnd(
                    { lat, lng },
                    `${lat.toFixed(5)}, ${lng.toFixed(5)}`
                  );
                }}
              >
                <Pin
                  background="#0f766e"
                  borderColor="#ffffff"
                  glyphColor="#ffffff"
                  scale={1.15}
                />
              </AdvancedMarker>
            )}
        </GoogleMap>
      </APIProvider>
    </div>
  );
}
