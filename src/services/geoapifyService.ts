import {
  isWithinIndonesia,
  LatLngPoint,
  MAX_ROUTE_DISTANCE_KM,
  MAX_ROUTE_DURATION_SECONDS,
  OUT_OF_RANGE_MESSAGE,
} from '../types/order';
import { calculateFare } from '../utils/fare';

export interface GeoapifySnapResult {
  snapped: boolean;
  lat: number;
  lng: number;
  roadName?: string;
}

export interface GeoapifyPlaceSuggestion {
  placeId: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
}

export interface GeoapifyRouteResult {
  outOfRange: boolean;
  error?: string;
  missingApiKey?: boolean;
  distanceKm: number | null;
  durationSeconds: number | null;
  fareAmount?: number;
  distanceProof?: string;
  snappedPickup?: LatLngPoint;
  snappedDest?: LatLngPoint;
  polyline: Array<[number, number]>;
}

function getClientGeoapifyKey(): string {
  try {
    return String(import.meta.env.VITE_GEOAPIFY_API_KEY || '').trim();
  } catch {
    return '';
  }
}

function extractClientGeoapifyPolyline(geometry?: {
  type?: string;
  coordinates?: unknown;
}): Array<[number, number]> {
  if (!geometry || !Array.isArray(geometry.coordinates)) return [];
  if (geometry.type === 'LineString') {
    return (geometry.coordinates as Array<[number, number]>)
      .filter((pt) => Array.isArray(pt) && pt.length >= 2)
      .map(([lng, lat]) => [Number(lat), Number(lng)] as [number, number])
      .filter(([lat, lng]) => Number.isFinite(lat) && Number.isFinite(lng));
  }
  if (geometry.type === 'MultiLineString') {
    const out: Array<[number, number]> = [];
    for (const seg of geometry.coordinates as Array<Array<[number, number]>>) {
      if (!Array.isArray(seg)) continue;
      for (const pt of seg) {
        if (!Array.isArray(pt) || pt.length < 2) continue;
        const lat = Number(pt[1]);
        const lng = Number(pt[0]);
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
          out.push([lat, lng]);
        }
      }
    }
    return out;
  }
  return [];
}

export async function snapPointToRoad(
  point: LatLngPoint
): Promise<GeoapifySnapResult> {
  if (!isWithinIndonesia(point.lat, point.lng)) {
    return { snapped: false, lat: point.lat, lng: point.lng };
  }

  try {
    const res = await fetch('/api/geoapify/snap-point', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lat: point.lat, lng: point.lng }),
    });
    if (res.ok) {
      const data = (await res.json()) as Partial<GeoapifySnapResult>;
      const lat = typeof data.lat === 'number' ? data.lat : point.lat;
      const lng = typeof data.lng === 'number' ? data.lng : point.lng;
      if (isWithinIndonesia(lat, lng)) {
        return {
          snapped: Boolean(data.snapped),
          lat,
          lng,
          roadName: data.roadName || '',
        };
      }
    }
  } catch {
    // Fallback to direct client Geoapify only if static host lacks /api/geoapify/*
  }

  const clientKey = getClientGeoapifyKey();
  if (clientKey) {
    try {
      const roadUrl = new URL('https://api.geoapify.com/v1/nearest/roads');
      roadUrl.searchParams.set('points', `${point.lng},${point.lat}`);
      roadUrl.searchParams.set('apiKey', clientKey);
      const rRes = await fetch(roadUrl.toString());
      if (rRes.ok) {
        const rData = (await rRes.json()) as {
          features?: Array<{
            geometry?: { type?: string; coordinates?: unknown };
            properties?: { name?: string; road?: string };
          }>;
        };
        const feat = rData.features?.[0];
        if (
          feat?.geometry?.type === 'Point' &&
          Array.isArray(feat.geometry.coordinates)
        ) {
          const [lng, lat] = feat.geometry.coordinates as [number, number];
          if (isWithinIndonesia(lat, lng)) {
            return {
              snapped: true,
              lat,
              lng,
              roadName: feat.properties?.name || feat.properties?.road || '',
            };
          }
        }
      }
    } catch {
      // Keep original coordinates cleanly
    }
  }

  return { snapped: false, lat: point.lat, lng: point.lng };
}

export async function measureGeoapifyRoute(
  waypoints: LatLngPoint[]
): Promise<GeoapifyRouteResult> {
  if (waypoints.length < 2) {
    return {
      outOfRange: false,
      distanceKm: null,
      durationSeconds: null,
      polyline: [],
    };
  }

  if (waypoints.some((w) => !isWithinIndonesia(w.lat, w.lng))) {
    return {
      outOfRange: true,
      error: OUT_OF_RANGE_MESSAGE,
      distanceKm: null,
      durationSeconds: null,
      polyline: [],
    };
  }

  try {
    const first = waypoints[0];
    const last = waypoints[waypoints.length - 1];
    const res = await fetch('/api/geoapify/route', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pickupLat: first.lat,
        pickupLng: first.lng,
        destLat: last.lat,
        destLng: last.lng,
        waypoints,
      }),
    });

    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const data = (await res.json()) as {
        outOfRange?: boolean;
        fareError?: boolean;
        missingApiKey?: boolean;
        reason?: string;
        error?: string;
        distanceKm?: number | null;
        durationSeconds?: number | null;
        fareAmount?: number;
        distanceProof?: string;
        snappedPickup?: LatLngPoint;
        snappedDest?: LatLngPoint;
        polyline?: Array<[number, number]>;
      };

      if (data.missingApiKey) {
        const clientKey = getClientGeoapifyKey();
        if (!clientKey) {
          return {
            outOfRange: false,
            missingApiKey: true,
            error:
              data.error ||
              'GEOAPIFY_API_KEY belum diatur di Environment / Secrets.',
            distanceKm: null,
            durationSeconds: null,
            polyline: [],
          };
        }
      } else if (data.outOfRange || data.fareError) {
        return {
          outOfRange: true,
          error: data.reason || OUT_OF_RANGE_MESSAGE,
          distanceKm:
            typeof data.distanceKm === 'number' ? data.distanceKm : null,
          durationSeconds:
            typeof data.durationSeconds === 'number'
              ? data.durationSeconds
              : null,
          polyline: [],
        };
      } else if (res.ok && typeof data.distanceKm === 'number') {
        return {
          outOfRange: false,
          distanceKm: Math.max(0.1, Math.round(data.distanceKm * 10) / 10),
          durationSeconds:
            typeof data.durationSeconds === 'number'
              ? data.durationSeconds
              : null,
          fareAmount: data.fareAmount,
          distanceProof: data.distanceProof || '',
          snappedPickup: data.snappedPickup,
          snappedDest: data.snappedDest,
          polyline: Array.isArray(data.polyline) ? data.polyline : [],
        };
      } else if (!res.ok) {
        return {
          outOfRange: false,
          error: data.error || 'Gagal menghitung rute jalan dari Geoapify.',
          distanceKm: null,
          durationSeconds: null,
          polyline: [],
        };
      }
    }
  } catch {
    // Fall through to client key check only if /api/geoapify/route is absent
  }

  const clientKey = getClientGeoapifyKey();
  if (!clientKey) {
    return {
      outOfRange: false,
      missingApiKey: true,
      error: 'GEOAPIFY_API_KEY belum dikonfigurasi.',
      distanceKm: null,
      durationSeconds: null,
      polyline: [],
    };
  }

  try {
    const routeUrl = new URL('https://api.geoapify.com/v1/routing');
    routeUrl.searchParams.set(
      'waypoints',
      waypoints.map((w) => `${w.lat},${w.lng}`).join('|')
    );
    routeUrl.searchParams.set('mode', 'motorcycle');
    routeUrl.searchParams.set('apiKey', clientKey);

    const routeRes = await fetch(routeUrl.toString());
    if (!routeRes.ok) {
      return {
        outOfRange: false,
        error: 'Gagal mengambil rute Geoapify.',
        distanceKm: null,
        durationSeconds: null,
        polyline: [],
      };
    }

    const routeData = (await routeRes.json()) as {
      features?: Array<{
        geometry?: { type?: string; coordinates?: unknown };
        properties?: {
          distance?: number;
          time?: number;
          waypoints?: Array<{ location?: [number, number] }>;
        };
      }>;
    };

    const feature = routeData.features?.[0];
    const meters = Number(feature?.properties?.distance);
    const rawDuration = Number(feature?.properties?.time);
    if (!Number.isFinite(meters) || meters < 0) {
      return {
        outOfRange: false,
        error: 'Rute Geoapify tidak tersedia.',
        distanceKm: null,
        durationSeconds: null,
        polyline: [],
      };
    }

    const distanceKm = Math.max(0.1, Math.round((meters / 1000) * 10) / 10);
    const durationSeconds =
      Number.isFinite(rawDuration) && rawDuration >= 0
        ? Math.round(rawDuration)
        : null;

    if (
      distanceKm > MAX_ROUTE_DISTANCE_KM ||
      (durationSeconds !== null &&
        durationSeconds > MAX_ROUTE_DURATION_SECONDS)
    ) {
      return {
        outOfRange: true,
        error: OUT_OF_RANGE_MESSAGE,
        distanceKm,
        durationSeconds,
        polyline: [],
      };
    }

    const snappedWps = (feature?.properties?.waypoints || []).map((wp) =>
      Array.isArray(wp?.location) && wp.location.length >= 2
        ? { lat: Number(wp.location[1]), lng: Number(wp.location[0]) }
        : null
    );

    return {
      outOfRange: false,
      distanceKm,
      durationSeconds,
      fareAmount: calculateFare(distanceKm),
      snappedPickup: snappedWps[0] || waypoints[0],
      snappedDest: snappedWps[snappedWps.length - 1] || waypoints[waypoints.length - 1],
      polyline: extractClientGeoapifyPolyline(feature?.geometry),
    };
  } catch {
    return {
      outOfRange: false,
      error: 'Koneksi ke layanan rute Geoapify bermasalah.',
      distanceKm: null,
      durationSeconds: null,
      polyline: [],
    };
  }
}

export async function reverseGeocodeGeoapify(
  point: LatLngPoint
): Promise<{ address: string; outOfRange?: boolean }> {
  const fallback = `Lokasi GPS (${point.lat.toFixed(5)}, ${point.lng.toFixed(5)})`;
  if (!isWithinIndonesia(point.lat, point.lng)) {
    return { address: OUT_OF_RANGE_MESSAGE, outOfRange: true };
  }

  try {
    const res = await fetch(
      `/api/geoapify/reverse?lat=${encodeURIComponent(point.lat)}&lng=${encodeURIComponent(point.lng)}`
    );
    if (res.ok) {
      const data = (await res.json()) as {
        address?: string;
        fallbackLabel?: string;
        outOfRange?: boolean;
      };
      if (data.outOfRange) {
        return { address: OUT_OF_RANGE_MESSAGE, outOfRange: true };
      }
      if (data.address && data.address.trim()) {
        return { address: data.address.trim() };
      }
    }
  } catch {
    // Fallback below
  }

  const clientKey = getClientGeoapifyKey();
  if (clientKey) {
    try {
      const geoUrl = new URL('https://api.geoapify.com/v1/geocode/reverse');
      geoUrl.searchParams.set('lat', String(point.lat));
      geoUrl.searchParams.set('lon', String(point.lng));
      geoUrl.searchParams.set('lang', 'id');
      geoUrl.searchParams.set('apiKey', clientKey);
      const gRes = await fetch(geoUrl.toString());
      if (gRes.ok) {
        const gData = (await gRes.json()) as {
          features?: Array<{ properties?: { formatted?: string } }>;
        };
        const formatted = gData.features?.[0]?.properties?.formatted?.trim();
        if (formatted) {
          return { address: formatted };
        }
      }
    } catch {
      // Keep coordinate label
    }
  }

  return { address: fallback };
}

export async function searchPlacesGeoapify(params: {
  query: string;
  cityName?: string;
  biasLat?: number;
  biasLng?: number;
}): Promise<GeoapifyPlaceSuggestion[]> {
  const trimmed = params.query.trim();
  if (trimmed.length < 2) return [];

  try {
    const res = await fetch('/api/geoapify/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    if (res.ok) {
      const data = (await res.json()) as {
        places?: GeoapifyPlaceSuggestion[];
      };
      if (Array.isArray(data.places)) {
        return data.places.filter((p) => isWithinIndonesia(p.lat, p.lng));
      }
    }
  } catch {
    // Fallback to client key if needed
  }

  const clientKey = getClientGeoapifyKey();
  if (!clientKey) return [];

  try {
    const searchText =
      params.cityName &&
      !trimmed.toLowerCase().includes(params.cityName.toLowerCase())
        ? `${trimmed}, ${params.cityName}, Indonesia`
        : trimmed;
    const geoUrl = new URL('https://api.geoapify.com/v1/geocode/search');
    geoUrl.searchParams.set('text', searchText);
    geoUrl.searchParams.set('filter', 'countrycode:id');
    geoUrl.searchParams.set('lang', 'id');
    geoUrl.searchParams.set('limit', '6');
    if (
      typeof params.biasLat === 'number' &&
      typeof params.biasLng === 'number' &&
      isWithinIndonesia(params.biasLat, params.biasLng)
    ) {
      geoUrl.searchParams.set(
        'bias',
        `proximity:${params.biasLng},${params.biasLat}`
      );
    }
    geoUrl.searchParams.set('apiKey', clientKey);

    const gRes = await fetch(geoUrl.toString());
    if (!gRes.ok) return [];
    const gData = (await gRes.json()) as {
      features?: Array<{
        properties?: {
          place_id?: string;
          name?: string;
          formatted?: string;
          lat?: number;
          lon?: number;
        };
      }>;
    };
    return (gData.features || [])
      .map((f) => {
        const p = f.properties;
        const lat = Number(p?.lat);
        const lng = Number(p?.lon);
        if (!isWithinIndonesia(lat, lng)) return null;
        const address = (p?.formatted || p?.name || trimmed).trim();
        const name = (p?.name || address.split(',')[0] || address).trim();
        return {
          placeId: String(p?.place_id || `${lat},${lng}`),
          name,
          address,
          lat,
          lng,
        };
      })
      .filter((item): item is GeoapifyPlaceSuggestion => item !== null);
  } catch {
    return [];
  }
}
