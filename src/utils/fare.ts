export const MIN_FARE_RUPIAH = 5000;
export const EXTRA_FARE_PER_KM_ABOVE_2 = 2000;
export const MAX_ROUTE_DISTANCE_KM = 100;
export const MAX_ROUTE_DURATION_SECONDS = 3 * 3600; // 3 jam
export const MAX_NATIONAL_FARE_RUPIAH = 204000;

export const INDONESIA_BOUNDS = {
  minLat: -11,
  maxLat: 6,
  minLng: 95,
  maxLng: 141,
} as const;

export const OUT_OF_RANGE_MESSAGE =
  'Jarak terlalu jauh/Lokasi diluar jangkauan, silahkan pilih pin di peta.';

export function isWithinIndonesia(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= INDONESIA_BOUNDS.minLat &&
    lat <= INDONESIA_BOUNDS.maxLat &&
    lng >= INDONESIA_BOUNDS.minLng &&
    lng <= INDONESIA_BOUNDS.maxLng
  );
}

export interface ServiceFeeBracketInfo {
  id: string;
  rangeLabel: string;
  defaultFee: number;
}

export const SERVICE_FEE_SCHEDULE: ServiceFeeBracketInfo[] = [
  { id: '0-1', rangeLabel: '0 – 1 KM', defaultFee: 1000 },
  { id: '1-2', rangeLabel: '1 – 2 KM', defaultFee: 1000 },
  { id: '2-3.5', rangeLabel: '2 – 3,5 KM', defaultFee: 2000 },
  { id: '3.5-5', rangeLabel: '3,5 – 5 KM', defaultFee: 3000 },
  { id: '5-5.8', rangeLabel: '5 – 5,8 KM', defaultFee: 3000 },
  { id: '5.8-12', rangeLabel: '5,8 – 12 KM', defaultFee: 5000 },
  { id: '12-14', rangeLabel: '12 – 14 KM', defaultFee: 5000 },
  { id: '14-15.9', rangeLabel: '14 – 15,9 KM', defaultFee: 6000 },
  { id: '15.9-17', rangeLabel: '15,9 – 17 KM', defaultFee: 6000 },
  { id: '17-18.6', rangeLabel: '17 – 18,6 KM', defaultFee: 7000 },
  { id: '18.6+', rangeLabel: '18,6 KM keatas', defaultFee: 10000 },
];

export interface ServiceFeeOverrides {
  serviceFee0To2Km?: number;
  serviceFee2To3_5Km?: number;
  serviceFee3_5To5_8Km?: number;
  serviceFee5_8To14Km?: number;
  serviceFee14To17Km?: number;
  serviceFee17To18_6Km?: number;
  serviceFeeAbove18_6Km?: number;
}

function clampServiceFee(val: unknown, fallback: number): number {
  const num = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.round(num));
}

/**
 * Kalkulator Biaya Layanan Aplikasi MUBA.JEK resmi berdasarkan jarak tempuh (KM):
 * - 0 – 1 KM         = Rp 1.000
 * - > 1 – 2 KM       = Rp 1.000
 * - > 2 – 3,5 KM     = Rp 2.000
 * - > 3,5 – 5 KM     = Rp 3.000
 * - > 5 – 5,8 KM     = Rp 3.000
 * - > 5,8 – 12 KM    = Rp 5.000
 * - > 12 – 14 KM     = Rp 5.000
 * - > 14 – 15,9 KM   = Rp 6.000
 * - > 15,9 – 17 KM   = Rp 6.000
 * - > 17 – 18,6 KM   = Rp 7.000
 * - > 18,6 KM keatas = Rp 10.000
 */
export function calculateApplicationServiceFee(
  distanceKm: number,
  overrides?: ServiceFeeOverrides
): {
  fee: number;
  tierLabel: string;
} {
  const safeKm = Math.max(0.1, Number.isFinite(distanceKm) ? distanceKm : 1);
  const cleanKm = Math.round(safeKm * 100) / 100;

  if (cleanKm <= 1) {
    return {
      fee: clampServiceFee(overrides?.serviceFee0To2Km, 1000),
      tierLabel: '0 – 1 KM',
    };
  }
  if (cleanKm <= 2) {
    return {
      fee: clampServiceFee(overrides?.serviceFee0To2Km, 1000),
      tierLabel: '1 – 2 KM',
    };
  }
  if (cleanKm <= 3.5) {
    return {
      fee: clampServiceFee(overrides?.serviceFee2To3_5Km, 2000),
      tierLabel: '2 – 3,5 KM',
    };
  }
  if (cleanKm <= 5) {
    return {
      fee: clampServiceFee(overrides?.serviceFee3_5To5_8Km, 3000),
      tierLabel: '3,5 – 5 KM',
    };
  }
  if (cleanKm <= 5.8) {
    return {
      fee: clampServiceFee(overrides?.serviceFee3_5To5_8Km, 3000),
      tierLabel: '5 – 5,8 KM',
    };
  }
  if (cleanKm <= 12) {
    return {
      fee: clampServiceFee(overrides?.serviceFee5_8To14Km, 5000),
      tierLabel: '5,8 – 12 KM',
    };
  }
  if (cleanKm <= 14) {
    return {
      fee: clampServiceFee(overrides?.serviceFee5_8To14Km, 5000),
      tierLabel: '12 – 14 KM',
    };
  }
  if (cleanKm <= 15.9) {
    return {
      fee: clampServiceFee(overrides?.serviceFee14To17Km, 6000),
      tierLabel: '14 – 15,9 KM',
    };
  }
  if (cleanKm <= 17) {
    return {
      fee: clampServiceFee(overrides?.serviceFee14To17Km, 6000),
      tierLabel: '15,9 – 17 KM',
    };
  }
  if (cleanKm <= 18.6) {
    return {
      fee: clampServiceFee(overrides?.serviceFee17To18_6Km, 7000),
      tierLabel: '17 – 18,6 KM',
    };
  }
  return {
    fee: clampServiceFee(overrides?.serviceFeeAbove18_6Km, 10000),
    tierLabel: '18,6 KM keatas',
  };
}

/**
 * Kalkulator tarif ongkos tunggal resmi MUBA.JEK
 * Berlaku seragam untuk seluruh layanan: BIKE dan DELIVERY.
 *
 * Aturan tarif:
 * - 0 – 1 KM          = Rp 5.000
 * - > 1 KM – 1,5 KM   = Rp 7.000
 * - > 1,5 KM – 2 KM   = Rp 8.000
 * - > 2 KM            = Rp 8.000 + Math.ceil(jarakKM - 2) * Rp 2.000
 */
export function calculateFare(distanceKM: number): number {
  const safeKm = Number.isFinite(distanceKM) ? Math.max(0, distanceKM) : 0;
  const cleanKm = Math.round(safeKm * 100) / 100;

  if (cleanKm <= 1) return 5000;
  if (cleanKm <= 1.5) return 7000;
  if (cleanKm <= 2) return 8000;

  return 8000 + Math.ceil(cleanKm - 2) * EXTRA_FARE_PER_KM_ABOVE_2;
}

export interface FareBreakdown {
  distanceKm: number;
  tierLabel: string;
  base2KmFare: number;
  extraKmAbove2: number;
  extraFare: number;
  totalFare: number;
}

export function getFareBreakdown(distanceKM: number): FareBreakdown {
  const safeKm = Number.isFinite(distanceKM) ? Math.max(0, distanceKM) : 0;
  const cleanKm = Math.round(safeKm * 100) / 100;
  const totalFare = calculateFare(cleanKm);

  if (cleanKm <= 1) {
    return {
      distanceKm: cleanKm,
      tierLabel: '0 – 1 KM',
      base2KmFare: 5000,
      extraKmAbove2: 0,
      extraFare: 0,
      totalFare,
    };
  }
  if (cleanKm <= 1.5) {
    return {
      distanceKm: cleanKm,
      tierLabel: '> 1 – 1,5 KM',
      base2KmFare: 7000,
      extraKmAbove2: 0,
      extraFare: 0,
      totalFare,
    };
  }
  if (cleanKm <= 2) {
    return {
      distanceKm: cleanKm,
      tierLabel: '> 1,5 – 2 KM',
      base2KmFare: 8000,
      extraKmAbove2: 0,
      extraFare: 0,
      totalFare,
    };
  }

  const extraKmAbove2 = Math.ceil(cleanKm - 2);
  const extraFare = extraKmAbove2 * EXTRA_FARE_PER_KM_ABOVE_2;

  return {
    distanceKm: cleanKm,
    tierLabel: 'Tarif Dasar 2 KM',
    base2KmFare: 8000,
    extraKmAbove2,
    extraFare,
    totalFare,
  };
}

/**
 * Batas harga maksimal otomatis sesuai jarak tempuh (tarif dasar + Rp 2.000/km, maks 100 km).
 * Mengembalikan 0 jika jarak tidak valid atau > 100 KM.
 */
export function getMaxAllowedFareForDistance(distanceKm: number): number {
  if (
    !Number.isFinite(distanceKm) ||
    distanceKm <= 0 ||
    distanceKm > MAX_ROUTE_DISTANCE_KM
  ) {
    return 0;
  }
  const cleanKm = Math.round(Math.max(0.1, distanceKm) * 100) / 100;
  if (cleanKm <= 1) return 5000;
  if (cleanKm <= 1.5) return 7000;
  if (cleanKm <= 2) return 8000;
  return Math.min(
    MAX_NATIONAL_FARE_RUPIAH,
    8000 + Math.ceil(cleanKm - 2) * EXTRA_FARE_PER_KM_ABOVE_2
  );
}

export function isFareWithinAutomaticCap(
  distanceKm: number,
  fareAmount: number
): boolean {
  if (!Number.isFinite(distanceKm) || !Number.isFinite(fareAmount)) {
    return false;
  }
  if (distanceKm <= 0 || distanceKm > MAX_ROUTE_DISTANCE_KM) {
    return false;
  }
  const maxAllowed = getMaxAllowedFareForDistance(distanceKm);
  return (
    maxAllowed > 0 &&
    fareAmount >= MIN_FARE_RUPIAH &&
    fareAmount <= maxAllowed &&
    fareAmount <= MAX_NATIONAL_FARE_RUPIAH
  );
}
