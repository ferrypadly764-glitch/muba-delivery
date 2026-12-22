import { FormEvent, lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import {
  Bookmark,
  CheckCircle2,
  Compass,
  Loader2,
  MapPin,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  calculateHaversineDistanceKm,
  INDONESIA_BOUNDS,
  isWithinIndonesia,
  LatLngPoint,
  MapProviderChoice,
  OUT_OF_RANGE_MESSAGE,
  SavedCustomerLocation,
  SekayuLandmark,
  ServiceType,
} from '../types/order';
import {
  FIRESTORE_SAVE_TIMEOUT_MS,
  formatFirestoreSaveError,
  withFirestoreTimeout,
} from '../utils/firestoreWriteGuard';

const LazyGoogleMapsBackupView = lazy(() => import('./GoogleMapsBackupView'));

interface OsmLeafletPickerModalProps {
  isOpen: boolean;
  mode: 'pickup' | 'destination';
  serviceType?: ServiceType;
  activeMapProvider?: MapProviderChoice;
  onChangeMapProvider?: (provider: MapProviderChoice) => void;
  cityName: string;
  initialAddress: string;
  initialCoords?: LatLngPoint;
  userCoords: LatLngPoint | null;
  landmarks: SekayuLandmark[];
  savedLocations?: SavedCustomerLocation[];
  isSignedIn?: boolean;
  onClose: () => void;
  onSelectLocation: (address: string, coords: LatLngPoint) => void;
  onSaveLocation?: (payload: {
    label: string;
    address: string;
    lat: number;
    lng: number;
    kind: 'pickup' | 'destination' | 'both';
  }) => Promise<SavedCustomerLocation | void>;
  onDeleteSavedLocation?: (locationId: string) => Promise<void>;
  onRequireSignIn?: () => Promise<unknown>;
}

function createSelectedPinIcon(): L.DivIcon {
  return L.divIcon({
    className: 'mubajek-leaflet-pin',
    html: `<div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-100%);">
      <div style="width:32px;height:32px;border-radius:9999px;background:#0f766e;border:3px solid #ffffff;box-shadow:0 4px 12px rgba(15,23,42,0.35);display:flex;align-items:center;justify-content:center;">
        <div style="width:10px;height:10px;border-radius:9999px;background:#ffffff;"></div>
      </div>
      <div style="width:3px;height:8px;background:#0f766e;border-radius:9999px;margin-top:-2px;"></div>
    </div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

function createLandmarkPinIcon(): L.DivIcon {
  return L.divIcon({
    className: 'mubajek-landmark-pin',
    html: `<div style="width:18px;height:18px;border-radius:9999px;background:#ffffff;border:3px solid #0f766e;box-shadow:0 2px 6px rgba(15,23,42,0.28);transform:translate(-50%,-50%);"></div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

export function OsmLeafletPickerModal({
  isOpen,
  mode,
  serviceType = 'BIKE',
  activeMapProvider: controlledProvider,
  onChangeMapProvider,
  cityName,
  initialAddress,
  initialCoords,
  userCoords,
  landmarks,
  savedLocations = [],
  isSignedIn = false,
  onClose,
  onSelectLocation,
  onSaveLocation,
  onDeleteSavedLocation,
  onRequireSignIn,
}: OsmLeafletPickerModalProps) {
  const [internalProvider, setInternalProvider] =
    useState<MapProviderChoice>('osm');
  const activeMapProvider = controlledProvider ?? internalProvider;
  const setMapProvider = (provider: MapProviderChoice) => {
    if (onChangeMapProvider) {
      onChangeMapProvider(provider);
    } else {
      setInternalProvider(provider);
    }
  };
  const validUserCoords =
    userCoords && isWithinIndonesia(userCoords.lat, userCoords.lng)
      ? userCoords
      : null;
  const validInitialCoords =
    initialCoords && isWithinIndonesia(initialCoords.lat, initialCoords.lng)
      ? initialCoords
      : undefined;

  const fallbackPoint: LatLngPoint =
    validInitialCoords ||
    validUserCoords ||
    (landmarks[0] && isWithinIndonesia(landmarks[0].lat, landmarks[0].lng)
      ? { lat: landmarks[0].lat, lng: landmarks[0].lng }
      : { lat: -2.8886, lng: 103.8414 });

  const [selectedCoords, setSelectedCoords] =
    useState<LatLngPoint>(fallbackPoint);
  const [selectedAddress, setSelectedAddress] = useState<string>(
    initialAddress || ''
  );
  const [searchQuery, setSearchQuery] = useState<string>(initialAddress || '');
  const [suggestions, setSuggestions] = useState<
    Array<{
      placeId: string;
      name: string;
      address: string;
      lat: number;
      lng: number;
    }>
  >([]);
  const [searching, setSearching] = useState<boolean>(false);
  const [gpsBusy, setGpsBusy] = useState<boolean>(false);
  const [savingLocation, setSavingLocation] = useState<boolean>(false);
  const [saveFeedback, setSaveFeedback] = useState<string>('');
  const [boundsError, setBoundsError] = useState<string>('');

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const selectedMarkerRef = useRef<L.Marker | null>(null);
  const landmarkLayerRef = useRef<L.LayerGroup | null>(null);

  const onSelectLocationRef = useRef(onSelectLocation);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onSelectLocationRef.current = onSelectLocation;
    onCloseRef.current = onClose;
  }, [onSelectLocation, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    const baseCoords =
      validInitialCoords ||
      validUserCoords ||
      (landmarks[0] && isWithinIndonesia(landmarks[0].lat, landmarks[0].lng)
        ? { lat: landmarks[0].lat, lng: landmarks[0].lng }
        : { lat: -2.8886, lng: 103.8414 });
    setSelectedCoords(baseCoords);
    setSelectedAddress(initialAddress || '');
    setSearchQuery(initialAddress || '');
    setSuggestions([]);
    setBoundsError('');
    setSaveFeedback('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, mode]);

  // Initialize Leaflet fullscreen OpenStreetMap map when modal opens in OSM mode
  useEffect(() => {
    if (!isOpen || activeMapProvider !== 'osm' || !mapContainerRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [selectedCoords.lat, selectedCoords.lng],
      zoom: 15,
      zoomControl: true,
      attributionControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap',
    }).addTo(map);

    const landmarkGroup = L.layerGroup().addTo(map);
    landmarkLayerRef.current = landmarkGroup;

    landmarks.slice(0, 6).forEach((lm) => {
      if (!isWithinIndonesia(lm.lat, lm.lng)) return;
      const m = L.marker([lm.lat, lm.lng], {
        icon: createLandmarkPinIcon(),
        title: lm.name,
      });
      m.on('click', () => {
        const pt = { lat: lm.lat, lng: lm.lng };
        setSelectedCoords(pt);
        setSelectedAddress(lm.name);
        setSearchQuery(lm.name);
        setBoundsError('');
        map.panTo([lm.lat, lm.lng]);
      });
      m.addTo(landmarkGroup);
    });

    const marker = L.marker([selectedCoords.lat, selectedCoords.lng], {
      icon: createSelectedPinIcon(),
      draggable: true,
    }).addTo(map);
    selectedMarkerRef.current = marker;

    marker.on('dragend', () => {
      const pos = marker.getLatLng();
      if (!isWithinIndonesia(pos.lat, pos.lng)) {
        setBoundsError(OUT_OF_RANGE_MESSAGE);
        return;
      }
      setBoundsError('');
      const coordLabel = `${pos.lat.toFixed(5)}, ${pos.lng.toFixed(5)}`;
      setSelectedCoords({ lat: pos.lat, lng: pos.lng });
      setSelectedAddress(coordLabel);
      setSearchQuery(coordLabel);
    });

    // Tapping anywhere on the map immediately fills coordinates & triggers automatic KM calculation and closes the popup
    map.on('click', (ev: L.LeafletMouseEvent) => {
      const lat = ev.latlng.lat;
      const lng = ev.latlng.lng;
      if (!isWithinIndonesia(lat, lng)) {
        setBoundsError(OUT_OF_RANGE_MESSAGE);
        return;
      }
      const pickedCoords: LatLngPoint = { lat, lng };
      const coordLabel = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
      setBoundsError('');
      setSelectedCoords(pickedCoords);
      setSelectedAddress(coordLabel);
      marker.setLatLng([lat, lng]);

      onSelectLocationRef.current(coordLabel, pickedCoords);
      onCloseRef.current();
    });

    mapInstanceRef.current = map;

    const resizeTimer = window.setTimeout(() => {
      map.invalidateSize();
    }, 80);

    return () => {
      window.clearTimeout(resizeTimer);
      map.remove();
      mapInstanceRef.current = null;
      selectedMarkerRef.current = null;
      landmarkLayerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, activeMapProvider]);

  // Keep Leaflet marker synced when selectedCoords changes via search / GPS / chip
  useEffect(() => {
    if (!isOpen || activeMapProvider !== 'osm') return;
    const map = mapInstanceRef.current;
    const marker = selectedMarkerRef.current;
    if (marker) {
      marker.setLatLng([selectedCoords.lat, selectedCoords.lng]);
    }
    if (map) {
      map.setView([selectedCoords.lat, selectedCoords.lng], Math.max(map.getZoom(), 15));
    }
  }, [isOpen, activeMapProvider, selectedCoords]);

  // Nominatim search across Indonesia biased to 50 KM around user GPS (OSM mode only)
  useEffect(() => {
    if (!isOpen || activeMapProvider !== 'osm') return;
    const trimmed = searchQuery.trim();
    if (trimmed.length < 3 || trimmed === selectedAddress.trim()) {
      setSuggestions([]);
      return;
    }

    // If user typed raw coordinates directly
    const coordMatch = trimmed.match(
      /^(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)$/
    );
    if (coordMatch) {
      setSuggestions([]);
      return;
    }

    let active = true;
    const timer = window.setTimeout(async () => {
      try {
        setSearching(true);
        const res = await fetch('/api/maps/search-places', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            query: trimmed,
            cityName,
            biasLat: validUserCoords?.lat,
            biasLng: validUserCoords?.lng,
          }),
        });
        if (!active) return;

        if (res.ok) {
          const data = (await res.json()) as {
            places?: Array<{
              placeId: string;
              name: string;
              address: string;
              lat: number;
              lng: number;
            }>;
          };
          const filtered = (data.places || []).filter((p) =>
            isWithinIndonesia(p.lat, p.lng)
          );
          if (filtered.length > 0) {
            setSuggestions(filtered);
            return;
          }
        }

        // Direct Nominatim fallback
        const nomUrl = new URL('https://nominatim.openstreetmap.org/search');
        nomUrl.searchParams.set('format', 'json');
        nomUrl.searchParams.set('limit', '6');
        nomUrl.searchParams.set('countrycodes', 'id');
        nomUrl.searchParams.set('accept-language', 'id');
        nomUrl.searchParams.set(
          'q',
          trimmed.toLowerCase().includes('indonesia')
            ? trimmed
            : `${trimmed}, Indonesia`
        );
        if (validUserCoords) {
          const dLat = 50 / 111.32;
          const dLng =
            50 /
            (111.32 *
              Math.max(0.2, Math.cos((validUserCoords.lat * Math.PI) / 180)));
          nomUrl.searchParams.set(
            'viewbox',
            `${Math.max(INDONESIA_BOUNDS.minLng, validUserCoords.lng - dLng).toFixed(5)},${Math.min(INDONESIA_BOUNDS.maxLat, validUserCoords.lat + dLat).toFixed(5)},${Math.min(INDONESIA_BOUNDS.maxLng, validUserCoords.lng + dLng).toFixed(5)},${Math.max(INDONESIA_BOUNDS.minLat, validUserCoords.lat - dLat).toFixed(5)}`
          );
        }
        const nomRes = await fetch(nomUrl.toString());
        if (!active) return;
        if (nomRes.ok) {
          const rows = (await nomRes.json()) as Array<{
            place_id?: string | number;
            name?: string;
            display_name?: string;
            lat?: string;
            lon?: string;
          }>;
          const mapped = (rows || [])
            .map((r) => {
              const lat = Number(r.lat);
              const lng = Number(r.lon);
              if (!isWithinIndonesia(lat, lng)) return null;
              const address = (r.display_name || r.name || trimmed).trim();
              const dist = validUserCoords
                ? calculateHaversineDistanceKm(validUserCoords, { lat, lng })
                : 0;
              return {
                placeId: String(r.place_id || address),
                name: (r.name || address.split(',')[0] || address).trim(),
                address,
                lat,
                lng,
                dist,
              };
            })
            .filter((v): v is NonNullable<typeof v> => v !== null)
            .sort((a, b) => (validUserCoords ? a.dist - b.dist : 0))
            .map(({ dist: _d, ...rest }) => rest);
          setSuggestions(mapped);
        } else {
          setSuggestions([]);
        }
      } catch {
        if (active) setSuggestions([]);
      } finally {
        if (active) setSearching(false);
      }
    }, 350);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [isOpen, searchQuery, selectedAddress, cityName, validUserCoords]);

  const applySelectedPoint = useCallback(
    (coords: LatLngPoint, label?: string) => {
      if (!isWithinIndonesia(coords.lat, coords.lng)) {
        setBoundsError(OUT_OF_RANGE_MESSAGE);
        return;
      }
      const nextLabel =
        (label || '').trim() ||
        `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}`;
      setBoundsError('');
      setSaveFeedback('');
      setSelectedCoords(coords);
      setSelectedAddress(nextLabel);
      setSearchQuery(nextLabel);
      setSuggestions([]);
      if (mapInstanceRef.current) {
        mapInstanceRef.current.setView([coords.lat, coords.lng], 16);
      }
    },
    []
  );

  if (!isOpen) return null;

  const handleUseMyGps = () => {
    setBoundsError('');
    setSaveFeedback('');
    if (!navigator.geolocation) {
      if (validUserCoords) {
        applySelectedPoint(
          validUserCoords,
          `${validUserCoords.lat.toFixed(5)}, ${validUserCoords.lng.toFixed(5)}`
        );
      } else {
        setBoundsError('Browser atau HP ini tidak mendukung GPS.');
      }
      return;
    }

    setGpsBusy(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const coords: LatLngPoint = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        };
        if (!isWithinIndonesia(coords.lat, coords.lng)) {
          setGpsBusy(false);
          setBoundsError(OUT_OF_RANGE_MESSAGE);
          return;
        }
        const coordText = `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}`;
        applySelectedPoint(coords, coordText);

        try {
          const providerParam =
            activeMapProvider === 'Google' ? 'google' : 'osm';
          const res = await fetch(
            `/api/maps/reverse-geocode?lat=${encodeURIComponent(coords.lat)}&lng=${encodeURIComponent(coords.lng)}&provider=${providerParam}`
          );
          const data = (await res.json().catch(() => ({}))) as {
            address?: string;
            outOfRange?: boolean;
            quotaExceeded?: boolean;
          };
          if (data.quotaExceeded && activeMapProvider === 'Google') {
            window.dispatchEvent(
              new CustomEvent('gmp-quota-exceeded', {
                detail: { message: 'Kuota Google Geocoding tercapai.' },
              })
            );
          }
          if (!data.outOfRange && data.address && data.address.trim()) {
            setSelectedAddress(data.address.trim());
            setSearchQuery(data.address.trim());
          }
        } catch {
          // Keep exact GPS coordinate text when offline / unmapped
        } finally {
          setGpsBusy(false);
        }
      },
      () => {
        setGpsBusy(false);
        if (validUserCoords) {
          applySelectedPoint(
            validUserCoords,
            `${validUserCoords.lat.toFixed(5)}, ${validUserCoords.lng.toFixed(5)}`
          );
        } else {
          setBoundsError(
            'Izin GPS belum aktif. Nyalakan lokasi HP Anda lalu coba lagi.'
          );
        }
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 5000 }
    );
  };

  const handleSaveToFirebase = async () => {
    if (savingLocation) return;
    if (!isWithinIndonesia(selectedCoords.lat, selectedCoords.lng)) {
      setBoundsError(OUT_OF_RANGE_MESSAGE);
      return;
    }
    if (!isSignedIn && onRequireSignIn) {
      await onRequireSignIn();
    }
    if (!onSaveLocation) return;

    const cleanAddress =
      selectedAddress.trim() ||
      searchQuery.trim() ||
      `${selectedCoords.lat.toFixed(5)}, ${selectedCoords.lng.toFixed(5)}`;
    const shortLabel = cleanAddress.split(',')[0].slice(0, 48) || 'Lokasi Tersimpan';

    setSavingLocation(true);
    setSaveFeedback('');
    try {
      await withFirestoreTimeout(
        onSaveLocation({
          label: shortLabel,
          address: cleanAddress,
          lat: selectedCoords.lat,
          lng: selectedCoords.lng,
          kind: mode,
        }),
        FIRESTORE_SAVE_TIMEOUT_MS
      );
      setSaveFeedback('Berhasil disimpan');
    } catch (err) {
      const parsed = formatFirestoreSaveError(err);
      setSaveFeedback(parsed.userMessage);
    } finally {
      setSavingLocation(false);
    }
  };

  const handleConfirmButton = (e: FormEvent) => {
    e.preventDefault();
    if (!isWithinIndonesia(selectedCoords.lat, selectedCoords.lng)) {
      setBoundsError(OUT_OF_RANGE_MESSAGE);
      return;
    }
    const finalAddress =
      selectedAddress.trim() ||
      searchQuery.trim() ||
      `${selectedCoords.lat.toFixed(5)}, ${selectedCoords.lng.toFixed(5)}`;
    onSelectLocation(finalAddress, selectedCoords);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[100] bg-white flex flex-col"
      role="dialog"
      aria-modal="true"
      aria-labelledby="osm-picker-title"
    >
      {/* Top Fullscreen Header */}
      <div className="px-4 py-3 border-b border-slate-200 bg-white flex items-center justify-between gap-3 shrink-0">
        <div className="min-w-0">
          <h2
            id="osm-picker-title"
            className="text-base sm:text-lg font-extrabold text-slate-900 truncate"
          >
            {mode === 'pickup'
              ? 'Pilih Titik Jemput di Peta'
              : 'Pilih Titik Tujuan di Peta'}
          </h2>
          <p className="text-xs text-teal-800 font-semibold truncate">
            {activeMapProvider === 'osm'
              ? 'Ketuk langsung di peta OpenStreetMap untuk langsung isi koordinat & hitung KM otomatis'
              : 'Mode peta cadangan Google Maps aktif · Ketuk peta untuk langsung isi koordinat & hitung KM otomatis'}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 shrink-0"
          aria-label="Tutup peta"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Search + Quick Saved Locations Bar */}
      <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50 space-y-2 shrink-0">
        {activeMapProvider === 'osm' && (
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setSelectedAddress(e.target.value);
                setBoundsError('');
              }}
              placeholder="Cari jalan, toko, desa, atau tempat di seluruh Indonesia..."
              className="w-full min-h-[42px] pl-10 pr-24 py-2 bg-white border border-slate-300 focus:border-teal-600 focus:outline-none rounded-xl text-sm text-slate-900"
            />
            {searching && (
              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] text-teal-700 font-bold">
                Mencari...
              </span>
            )}

            {suggestions.length > 0 && (
              <ul className="absolute left-0 right-0 top-full mt-1 z-[500] bg-white border border-slate-200 rounded-xl shadow-xl max-h-52 overflow-y-auto divide-y divide-slate-100">
                {suggestions.map((place, idx) => (
                  <li key={`${place.placeId}-${idx}`}>
                    <button
                      type="button"
                      onClick={() =>
                        applySelectedPoint(
                          { lat: place.lat, lng: place.lng },
                          place.address
                        )
                      }
                      className="w-full text-left px-3.5 py-2.5 hover:bg-teal-50 text-xs text-slate-800 flex items-start gap-2"
                    >
                      <MapPin className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
                      <span>{place.address}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          <button
            type="button"
            onClick={handleUseMyGps}
            disabled={gpsBusy}
            className="min-h-[34px] px-3 py-1 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            {gpsBusy ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Compass className="w-3.5 h-3.5" />
            )}
            <span>{gpsBusy ? 'Mencari GPS...' : 'Gunakan GPS Saya'}</span>
          </button>

          {savedLocations.map((loc) => (
            <div
              key={loc.id}
              className="inline-flex items-center rounded-lg bg-emerald-50 border border-emerald-200 shrink-0"
            >
              <button
                type="button"
                onClick={() =>
                  applySelectedPoint({ lat: loc.lat, lng: loc.lng }, loc.address)
                }
                className="px-2.5 py-1 text-xs font-bold text-emerald-900 hover:text-emerald-700 whitespace-nowrap"
              >
                ★ {loc.label}
              </button>
              {onDeleteSavedLocation && (
                <button
                  type="button"
                  onClick={() => {
                    void onDeleteSavedLocation(loc.id);
                  }}
                  aria-label={`Hapus ${loc.label}`}
                  className="pr-2 py-1 text-rose-600 hover:text-rose-800"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              )}
            </div>
          ))}

          {landmarks.slice(0, 5).map((lm) => (
            <button
              key={lm.name}
              type="button"
              onClick={() =>
                applySelectedPoint({ lat: lm.lat, lng: lm.lng }, lm.name)
              }
              className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:border-teal-500 text-xs font-semibold text-slate-700 whitespace-nowrap shrink-0"
            >
              {lm.name}
            </button>
          ))}
        </div>
      </div>

      {/* Fullscreen Interactive Dual Map (OpenStreetMap Primary + Lazy Google Maps Backup) */}
      <div className="relative flex-1 min-h-[260px] w-full bg-slate-100">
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
              center={selectedCoords}
              zoom={15}
              selectedCoords={selectedCoords}
              draggableSelected
              userCoords={validUserCoords}
              enablePlacesSearch
              searchPlaceholder={
                mode === 'pickup'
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
                const coordLabel = `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}`;
                setBoundsError('');
                setSelectedCoords(coords);
                setSelectedAddress(coordLabel);
                onSelectLocationRef.current(coordLabel, coords);
                onCloseRef.current();
              }}
              onSelectedDragEnd={(coords, label) => {
                if (!isWithinIndonesia(coords.lat, coords.lng)) {
                  setBoundsError(OUT_OF_RANGE_MESSAGE);
                  return;
                }
                setBoundsError('');
                setSelectedCoords(coords);
                setSelectedAddress(label);
                setSearchQuery(label);
                void fetch(
                  `/api/maps/reverse-geocode?lat=${encodeURIComponent(coords.lat)}&lng=${encodeURIComponent(coords.lng)}&provider=google`
                )
                  .then((r) => (r.ok ? r.json() : null))
                  .then((data: { address?: string; outOfRange?: boolean } | null) => {
                    const resolved =
                      data && !data.outOfRange ? data.address?.trim() : '';
                    if (resolved) {
                      setSelectedAddress(resolved);
                      setSearchQuery(resolved);
                    }
                  })
                  .catch(() => {
                    // Keep coordinate label
                  });
              }}
              onPlacePicked={(coords, address) => {
                applySelectedPoint(coords, address);
              }}
              onFallbackToPrimary={() => setMapProvider('osm')}
            />
          </Suspense>
        )}

        {/* Top-Right Corner Dual Map Toggle Button */}
        <div className="absolute top-3 right-3 z-[470]">
          {activeMapProvider === 'osm' ? (
            <button
              type="button"
              onClick={() => {
                setBoundsError('');
                setMapProvider('Google');
              }}
              className="min-h-[38px] px-3.5 py-2 rounded-xl bg-white/95 hover:bg-teal-50 border-2 border-teal-700 text-teal-950 text-xs font-extrabold shadow-lg transition-colors"
            >
              Peta kurang akurat ? Ganti ke Google Maps
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setBoundsError('');
                setMapProvider('osm');
              }}
              className="min-h-[38px] px-3.5 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 border-2 border-white text-white text-xs font-extrabold shadow-lg transition-colors"
            >
              Balik ke peta utama
            </button>
          )}
        </div>

        {/* Floating GPS shortcut on bottom-right of map */}
        <button
          type="button"
          onClick={handleUseMyGps}
          disabled={gpsBusy}
          className="absolute bottom-4 right-4 z-[450] min-h-[44px] px-4 py-2 rounded-xl bg-white hover:bg-teal-50 border-2 border-teal-700 text-teal-900 text-xs font-extrabold shadow-lg inline-flex items-center gap-2"
        >
          {gpsBusy ? (
            <Loader2 className="w-4 h-4 animate-spin text-teal-700" />
          ) : (
            <Compass className="w-4 h-4 text-teal-700" />
          )}
          <span>Pusatkan GPS</span>
        </button>

        {boundsError && (
          <div className="absolute top-14 left-3 right-3 z-[450] bg-rose-50 border-2 border-rose-300 text-rose-900 rounded-xl px-3.5 py-2.5 text-xs font-bold shadow-md">
            {boundsError}
          </div>
        )}
      </div>

      {/* Bottom Action Bar */}
      <form
        onSubmit={handleConfirmButton}
        className="px-4 py-3 border-t border-slate-200 bg-white space-y-2.5 shrink-0"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold text-slate-500">
              Koordinat &amp; Titik Terpilih (Zoom lalu ketuk peta untuk memilih)
            </p>
            <p className="text-xs sm:text-sm font-bold text-slate-900 truncate">
              {selectedAddress || searchQuery || `Titik di ${cityName}`}
            </p>
          </div>
          <span className="text-[11px] font-mono font-bold text-teal-800 tabular-nums shrink-0">
            {selectedCoords.lat.toFixed(5)}, {selectedCoords.lng.toFixed(5)}
          </span>
        </div>

        {saveFeedback && (
          <p className="text-xs font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
            {saveFeedback}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[46px] px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold"
          >
            Tutup
          </button>

          {onSaveLocation && (
            <button
              type="button"
              disabled={savingLocation}
              onClick={handleSaveToFirebase}
              className="min-h-[46px] px-4 py-2.5 rounded-xl bg-teal-50 hover:bg-teal-100 text-teal-900 border border-teal-300 text-xs font-extrabold inline-flex items-center gap-1.5"
            >
              <Bookmark className="w-4 h-4 text-teal-700" />
              <span>{savingLocation ? 'Menyimpan...' : 'Simpan Lokasi'}</span>
            </button>
          )}

          <button
            type="submit"
            className="flex-1 min-h-[46px] px-5 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-sm"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>Pakai Titik Ini &amp; Ukur KM</span>
          </button>
        </div>
      </form>
    </div>
  );
}
