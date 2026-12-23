import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import {
  Bookmark,
  CheckCircle2,
  Compass,
  Loader2,
  Lock,
  MapPin,
  Minus,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  reverseGeocodeGeoapify,
  searchPlacesGeoapify,
  snapPointToRoad,
} from '../services/geoapifyService';
import {
  isWithinIndonesia,
  LatLngPoint,
  OUT_OF_RANGE_MESSAGE,
  SavedCustomerLocation,
  SekayuLandmark,
} from '../types/order';
import {
  FIRESTORE_SAVE_TIMEOUT_MS,
  formatFirestoreSaveError,
  withFirestoreTimeout,
} from '../utils/firestoreWriteGuard';

interface OsmLeafletPickerModalProps {
  isOpen: boolean;
  mode: 'pickup' | 'destination';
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
    html: `<div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-100%);pointer-events:none;">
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
  const [snappingBusy, setSnappingBusy] = useState<boolean>(false);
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

  // Initialize fullscreen OpenStreetMap Leaflet map — pins locked (draggable: false)
  useEffect(() => {
    if (!isOpen || !mapContainerRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [selectedCoords.lat, selectedCoords.lng],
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

    const landmarkGroup = L.layerGroup().addTo(map);
    landmarkLayerRef.current = landmarkGroup;

    landmarks.slice(0, 6).forEach((lm) => {
      if (!isWithinIndonesia(lm.lat, lm.lng)) return;
      const m = L.marker([lm.lat, lm.lng], {
        icon: createLandmarkPinIcon(),
        title: lm.name,
      });
      m.on('click', async () => {
        setSnappingBusy(true);
        try {
          const snapped = await snapPointToRoad({ lat: lm.lat, lng: lm.lng });
          const pt = { lat: snapped.lat, lng: snapped.lng };
          setSelectedCoords(pt);
          setSelectedAddress(lm.name);
          setSearchQuery(lm.name);
          setBoundsError('');
          map.panTo([pt.lat, pt.lng]);
        } finally {
          setSnappingBusy(false);
        }
      });
      m.addTo(landmarkGroup);
    });

    // Pin otomatis terkunci (tidak bisa digeser manual)
    const marker = L.marker([selectedCoords.lat, selectedCoords.lng], {
      icon: createSelectedPinIcon(),
      draggable: false,
    }).addTo(map);
    selectedMarkerRef.current = marker;

    // Tapping anywhere on OSM immediately snaps to road via Geoapify, locks pin, & closes
    map.on('click', async (ev: L.LeafletMouseEvent) => {
      const lat = ev.latlng.lat;
      const lng = ev.latlng.lng;
      if (!isWithinIndonesia(lat, lng)) {
        setBoundsError(OUT_OF_RANGE_MESSAGE);
        return;
      }

      setBoundsError('');
      setSnappingBusy(true);
      try {
        const snapped = await snapPointToRoad({ lat, lng });
        const snappedPt: LatLngPoint = { lat: snapped.lat, lng: snapped.lng };
        marker.setLatLng([snappedPt.lat, snappedPt.lng]);
        setSelectedCoords(snappedPt);

        let label =
          snapped.roadName && snapped.roadName.trim()
            ? snapped.roadName.trim()
            : `${snappedPt.lat.toFixed(5)}, ${snappedPt.lng.toFixed(5)}`;
        try {
          const rev = await reverseGeocodeGeoapify(snappedPt);
          if (!rev.outOfRange && rev.address) {
            label = rev.address;
          }
        } catch {
          // Keep road name or coordinates cleanly
        }

        setSelectedAddress(label);
        setSearchQuery(label);
        onSelectLocationRef.current(label, snappedPt);
        onCloseRef.current();
      } finally {
        setSnappingBusy(false);
      }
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
  }, [isOpen]);

  // Keep Leaflet marker synced when selectedCoords changes via search / GPS / chip
  useEffect(() => {
    if (!isOpen) return;
    const map = mapInstanceRef.current;
    const marker = selectedMarkerRef.current;
    if (marker) {
      marker.setLatLng([selectedCoords.lat, selectedCoords.lng]);
    }
    if (map) {
      map.setView(
        [selectedCoords.lat, selectedCoords.lng],
        Math.max(map.getZoom(), 15)
      );
    }
  }, [isOpen, selectedCoords]);

  // Geoapify optional search suggestions across Indonesia (never blocks or shows "lokasi tidak ditemukan")
  useEffect(() => {
    if (!isOpen) return;
    const trimmed = searchQuery.trim();
    if (trimmed.length < 3 || trimmed === selectedAddress.trim()) {
      setSuggestions([]);
      return;
    }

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
        const places = await searchPlacesGeoapify({
          query: trimmed,
          cityName,
          biasLat: validUserCoords?.lat,
          biasLng: validUserCoords?.lng,
        });
        if (!active) return;
        setSuggestions(places);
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
    async (coords: LatLngPoint, label?: string) => {
      if (!isWithinIndonesia(coords.lat, coords.lng)) {
        setBoundsError(OUT_OF_RANGE_MESSAGE);
        return;
      }
      setBoundsError('');
      setSaveFeedback('');
      setSuggestions([]);
      setSnappingBusy(true);
      try {
        const snapped = await snapPointToRoad(coords);
        const finalPt: LatLngPoint = { lat: snapped.lat, lng: snapped.lng };
        const nextLabel =
          (label || '').trim() ||
          (snapped.roadName || '').trim() ||
          `${finalPt.lat.toFixed(5)}, ${finalPt.lng.toFixed(5)}`;
        setSelectedCoords(finalPt);
        setSelectedAddress(nextLabel);
        setSearchQuery(nextLabel);
        if (mapInstanceRef.current) {
          mapInstanceRef.current.setView([finalPt.lat, finalPt.lng], 16);
        }
      } finally {
        setSnappingBusy(false);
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
        void applySelectedPoint(
          validUserCoords,
          `${validUserCoords.lat.toFixed(5)}, ${validUserCoords.lng.toFixed(5)}`
        );
      } else {
        setBoundsError('Aktifkan GPS di HP Anda agar peta bisa melacak.');
      }
      return;
    }

    setGpsBusy(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const rawCoords: LatLngPoint = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        };
        if (!isWithinIndonesia(rawCoords.lat, rawCoords.lng)) {
          setGpsBusy(false);
          setBoundsError(OUT_OF_RANGE_MESSAGE);
          return;
        }
        try {
          const snapped = await snapPointToRoad(rawCoords);
          const snappedPt: LatLngPoint = { lat: snapped.lat, lng: snapped.lng };
          const rev = await reverseGeocodeGeoapify(snappedPt);
          const label =
            !rev.outOfRange && rev.address
              ? rev.address
              : snapped.roadName ||
                `${snappedPt.lat.toFixed(5)}, ${snappedPt.lng.toFixed(5)}`;
          setSelectedCoords(snappedPt);
          setSelectedAddress(label);
          setSearchQuery(label);
          if (mapInstanceRef.current) {
            mapInstanceRef.current.setView([snappedPt.lat, snappedPt.lng], 16);
          }
        } catch {
          const coordText = `${rawCoords.lat.toFixed(5)}, ${rawCoords.lng.toFixed(5)}`;
          setSelectedCoords(rawCoords);
          setSelectedAddress(coordText);
          setSearchQuery(coordText);
        } finally {
          setGpsBusy(false);
        }
      },
      () => {
        setGpsBusy(false);
        if (validUserCoords) {
          void applySelectedPoint(
            validUserCoords,
            `${validUserCoords.lat.toFixed(5)}, ${validUserCoords.lng.toFixed(5)}`
          );
        } else {
          setBoundsError(
            'Aktifkan GPS di HP Anda agar peta bisa melacak, atau ketuk langsung di peta OpenStreetMap.'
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
    const shortLabel =
      cleanAddress.split(',')[0].slice(0, 48) || 'Lokasi Tersimpan';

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

  const handleConfirmButton = async (e: FormEvent) => {
    e.preventDefault();
    if (!isWithinIndonesia(selectedCoords.lat, selectedCoords.lng)) {
      setBoundsError(OUT_OF_RANGE_MESSAGE);
      return;
    }
    setSnappingBusy(true);
    try {
      const snapped = await snapPointToRoad(selectedCoords);
      const finalPt: LatLngPoint = { lat: snapped.lat, lng: snapped.lng };
      const finalAddress =
        selectedAddress.trim() ||
        searchQuery.trim() ||
        snapped.roadName ||
        `${finalPt.lat.toFixed(5)}, ${finalPt.lng.toFixed(5)}`;
      onSelectLocation(finalAddress, finalPt);
      onClose();
    } finally {
      setSnappingBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[100] w-screen h-[100dvh] bg-white flex flex-col overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-labelledby="osm-picker-title"
    >
      {/* Top Fullscreen Header */}
      <div className="px-4 py-3 border-b border-slate-200 bg-white flex items-center justify-between gap-3 shrink-0">
        <div className="min-w-0">
          <h2
            id="osm-picker-title"
            className="text-base sm:text-lg font-extrabold text-slate-900 truncate flex items-center gap-1.5"
          >
            <Lock className="w-4 h-4 text-teal-700 shrink-0" />
            <span>
              {mode === 'pickup'
                ? 'Pilih Titik Jemput di OpenStreetMap'
                : 'Pilih Titik Tujuan di OpenStreetMap'}
            </span>
          </h2>
          <p className="text-xs text-teal-800 font-semibold truncate">
            Ketuk langsung di peta OpenStreetMap · Otomatis menempel ke jalan (Geoapify) &amp; hitung KM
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
            placeholder="Cari jalan/tempat (opsional) atau ketuk langsung di peta..."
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
                      void applySelectedPoint(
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
                  void applySelectedPoint(
                    { lat: loc.lat, lng: loc.lng },
                    loc.address
                  )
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
                void applySelectedPoint({ lat: lm.lat, lng: lm.lng }, lm.name)
              }
              className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:border-teal-500 text-xs font-semibold text-slate-700 whitespace-nowrap shrink-0"
            >
              {lm.name}
            </button>
          ))}
        </div>
      </div>

      {/* Fullscreen Interactive OpenStreetMap */}
      <div className="relative flex-1 min-h-[260px] w-full bg-slate-100">
        <div ref={mapContainerRef} className="w-full h-full z-0" />

        {/* Zoom + / - & Recenter Controls */}
        <div className="absolute top-3 right-3 z-[450] flex flex-col gap-1.5">
          <button
            type="button"
            onClick={() => mapInstanceRef.current?.zoomIn()}
            aria-label="Perbesar peta"
            className="w-10 h-10 rounded-xl bg-white/95 hover:bg-teal-50 border border-slate-300 text-slate-800 flex items-center justify-center shadow-lg"
          >
            <Plus className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => mapInstanceRef.current?.zoomOut()}
            aria-label="Perkecil peta"
            className="w-10 h-10 rounded-xl bg-white/95 hover:bg-teal-50 border border-slate-300 text-slate-800 flex items-center justify-center shadow-lg"
          >
            <Minus className="w-4 h-4" />
          </button>
        </div>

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

        {snappingBusy && (
          <div className="absolute top-3 left-3 z-[450] bg-white/95 border border-teal-300 text-teal-900 rounded-xl px-3.5 py-2 text-xs font-bold shadow-md inline-flex items-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-teal-700" />
            <span>Menempelkan titik ke jalan terdekat...</span>
          </div>
        )}

        {boundsError && (
          <div className="absolute top-14 left-3 right-16 z-[450] bg-rose-50 border-2 border-rose-300 text-rose-900 rounded-xl px-3.5 py-2.5 text-xs font-bold shadow-md">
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
              Pin Otomatis Terkunci ke Jalan (Ketuk peta untuk langsung pilih &amp; kunci)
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
            disabled={snappingBusy}
            className="flex-1 min-h-[46px] px-5 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-sm"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>Kunci Titik Ini &amp; Ukur KM</span>
          </button>
        </div>
      </form>
    </div>
  );
}
