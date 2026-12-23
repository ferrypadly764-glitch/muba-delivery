export type OrderStatus =
  | 'mencari-driver'
  | 'diterima driver'
  | 'diterima'
  | 'selesai'
  | 'dibatalkan'
  | 'menunggu'
  | 'diproses';
export type ServiceType = 'BIKE' | 'DELIVERY';
export type PaymentMethodChoice = 'QRIS DANA' | 'NO. DANA' | 'REK. BRI';
export type MapProviderChoice = 'osm' | 'Google';
export type DistanceMeasurementSource =
  | 'osrm_openstreetmap'
  | 'haversine_gps'
  | 'google_distance_matrix'
  | 'google_routes';

export const ORDER_SEARCH_TIMEOUT_MS = 15 * 60 * 1000; // 15 menit mencari driver -> otomatis batal
export const ORDER_ACTIVE_TIMEOUT_MS = 3 * 3600 * 1000; // 3 jam diterima driver -> otomatis selesai

export const DANA_REJECTION_MESSAGE =
  '× YANG ANDA KIRIM INI BUKAN NOMOR DANA ADMIN, DATA ANDA TIDAK VALID, SISTEM TOMBOL PEMBAYARAN AKAN TETAP TERKUNCI DENGAN SANGAT KETAT JIKA ANDA MELAKUKAN TINDAKAN PENIPUAN';

export const BRI_REJECTION_MESSAGE =
  '× INI BUKAN NOMOR REKENING ADMIN, DATA ANDA TIDAK VALID, SISTEM TOMBOL PEMBAYARAN AKAN TETAP TERKUNCI DENGAN SANGAT KETAT JIKA ANDA MELAKUKAN TINDAKAN PENIPUAN';

export function isWaitingOrderStatus(status: OrderStatus): boolean {
  return status === 'mencari-driver' || status === 'menunggu';
}

export function isActiveOrderStatus(status: OrderStatus): boolean {
  return (
    status === 'diterima driver' ||
    status === 'diterima' ||
    status === 'diproses'
  );
}

export function isHistoryOrderStatus(status: OrderStatus): boolean {
  return status === 'selesai' || status === 'dibatalkan';
}

export function isOrderWaitingExpired(
  order: Pick<Order, 'status' | 'createdAt'>,
  nowMs: number = Date.now()
): boolean {
  if (!isWaitingOrderStatus(order.status)) return false;
  const createdMs = Date.parse(order.createdAt);
  return Number.isFinite(createdMs) && nowMs - createdMs > ORDER_SEARCH_TIMEOUT_MS;
}

export function isOrderActiveExpired(
  order: Pick<Order, 'status' | 'acceptedAt' | 'updatedAt' | 'createdAt'>,
  nowMs: number = Date.now()
): boolean {
  if (!isActiveOrderStatus(order.status)) return false;
  const baseTs = order.acceptedAt || order.updatedAt || order.createdAt;
  const acceptedMs = Date.parse(baseTs);
  return Number.isFinite(acceptedMs) && nowMs - acceptedMs > ORDER_ACTIVE_TIMEOUT_MS;
}

export function isOrderTerminalOrExpired(
  order: Pick<Order, 'status' | 'acceptedAt' | 'updatedAt' | 'createdAt'>,
  nowMs: number = Date.now()
): boolean {
  return (
    isHistoryOrderStatus(order.status) ||
    isOrderWaitingExpired(order, nowMs) ||
    isOrderActiveExpired(order, nowMs)
  );
}

export interface LatLngPoint {
  lat: number;
  lng: number;
}

export interface FoodStoreLocation {
  village: string;
  district: string;
  cityRegency: string;
  province: string;
  lat?: number;
  lng?: number;
}

export interface FoodMenuItem {
  id: string;
  name: string;
  category: string;
  price: number;
  description: string;
  imageUrl?: string;
  storeName?: string;
  location?: FoodStoreLocation;
}

export interface PesanNamaMakananMinumanItem {
  id?: string;
  namaMenu: string;
  fotoMenu: string;
  hargaMenu: number;
  qty: number;
  catatan: string;
  subtotal: number;
  isManual?: boolean;
  isOfficialPrice?: boolean;
  storeName?: string;
}

export interface OrderedFoodItem {
  id: string;
  name: string;
  price: number;
  quantity: number;
  storeName?: string;
  imageUrl?: string;
  note?: string;
  isManual?: boolean;
}

export interface Order {
  id: string;
  orderCode: string;
  serviceType: ServiceType;
  cityName: string;
  customerName: string;
  customerNama?: string;
  customerPhone: string;
  pickupAddress: string;
  destinationAddress: string;
  destAddress?: string;
  pickupCoords?: LatLngPoint;
  destinationCoords?: LatLngPoint;
  customerCoords?: LatLngPoint;
  restoLat?: number;
  restoLng?: number;
  distanceKm: number;
  fareAmount: number;
  ongkosKirim?: number;
  foodItems: OrderedFoodItem[];
  foodTotalAmount: number;
  foodItemsSummary?: string;
  pesanNamaMakananMinuman?: PesanNamaMakananMinumanItem[];
  pesanManual?: string;
  totalBayar?: number;
  statusOrder?: string;
  sourceMenu?: string;
  deliveryNote?: string;
  serviceFeeAmount: number;
  serviceFeePaid: boolean;
  paymentProofUrl: string;
  paymentProofStatus?: string;
  paymentMethod: PaymentMethodChoice | 'QRIS / DANA';
  mencariPesan?: 'sekarang';
  status: OrderStatus;
  createdAt: string;
  acceptedAt?: string;
  completedAt?: string;
  cancelledAt?: string;
  cancelReason?: string;
  customerUid?: string;
  customerId?: string;
  driverUid?: string;
  driverId?: string | null;
  driverName?: string;
  driverPhone?: string;
  assignedDriverName?: string;
  driverDistanceMeters?: number;
  priorityDriverUid?: string;
  priorityDriverName?: string;
  turnStartedAt?: string;
  skippedDriverUids?: string[];
  distanceKM?: number;
  jarakKM?: number;
  durationSeconds?: number;
  distanceSource?: DistanceMeasurementSource;
  mapyangdipakai?: MapProviderChoice;
  mapProvider?: MapProviderChoice;
  measurementId?: string;
  distanceProof?: string;
  price?: number;
  priceLocked?: boolean;
  updatedAt?: string;
  isOpenDispatchOnly?: boolean;
  patokanJemputBike?: string;
  patokanJemputBikeUpdatedAt?: string;
  patokanTujuanBike?: string;
  patokanTujuanBikeUpdatedAt?: string;
  patokanRestoGoFood?: string;
  patokanRestoGoFoodUpdatedAt?: string;
  patokanTujuanGoFood?: string;
  patokanTujuanGoFoodUpdatedAt?: string;
}

export type PatokanFieldKey =
  | 'patokanJemputBike'
  | 'patokanTujuanBike'
  | 'patokanRestoGoFood'
  | 'patokanTujuanGoFood';

export const PATOKAN_MAX_LENGTH = 300;
export const AMOEBA_DEFAULT_PATOKAN_RESTO =
  "D'AMOEBA RESTO & COFFEE, Jl. Kol. H. Nazom Nurhawi No. 18, Serasan Jaya, Sekayu, Ruko Kayuara Grand Residence, Randik";

export function sanitizePatokanInput(raw: unknown, maxLen: number = PATOKAN_MAX_LENGTH): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/<[^>]*>/g, '')
    .replace(/[<>]/g, '')
    .replace(/\b(?:javascript|vbscript|data):/gi, '')
    .slice(0, maxLen);
}

export function sanitizePatokanForSave(raw: unknown, maxLen: number = PATOKAN_MAX_LENGTH): string {
  return sanitizePatokanInput(raw, maxLen + 40)
    .replace(/[\r\t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, maxLen);
}

export type PaymentRecordStatus = 'waiting' | 'verified';

export interface PaymentSessionRecord {
  id: string;
  userId: string;
  expectedAmount: number;
  paymentStatus: PaymentRecordStatus;
  used: boolean;
  transactionId?: string;
  proofHash?: string;
  proofFileName?: string;
  paymentMethod?: PaymentMethodChoice;
  createdAt?: string;
  updatedAt?: string;
  verifiedAt?: string;
}

export type AdminPaymentStatus = 'pending' | 'verified' | 'rejected';

export interface AdminPaymentRecord {
  id: string;
  userId: string;
  expectedAmount: number;
  paymentStatus: AdminPaymentStatus;
  used: boolean;
  transactionId?: string;
  proofHash?: string;
  proofFileName?: string;
  paymentMethod?: PaymentMethodChoice | string;
  bukti_pembayaran?: string;
  receiptTimestampText?: string;
  verifiedServerAt?: string;
  createdAt?: string;
  updatedAt?: string;
  verifiedAt?: string;
}

export type PaymentVerificationStatus =
  | 'pending'
  | 'approved'
  | 'verified'
  | 'rejected';

export interface PaymentVerificationRecord {
  id: string;
  uid: string;
  paymentMethod: PaymentMethodChoice | string;
  expectedAmount: number;
  status: PaymentVerificationStatus;
  reason: string;
  proofHash: string;
  rejectionCode?: string;
  receiptTimestampText?: string;
  bukti_pembayaran?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface OnlineDriverPresence {
  uid: string;
  displayName: string;
  isOnline: boolean;
  lat: number;
  lng: number;
  gpsUpdatedAt: string;
}

export interface SekayuLandmark {
  name: string;
  area: string;
  lat: number;
  lng: number;
}

export interface SavedCustomerLocation {
  id: string;
  uid: string;
  label: string;
  address: string;
  lat: number;
  lng: number;
  kind?: 'pickup' | 'destination' | 'both';
  createdAt?: string;
  updatedAt?: string;
}

export interface IndonesianCity {
  id: string;
  name: string;
  province: string;
  landmarks: SekayuLandmark[];
}

export interface AppConfig {
  appName: string;
  regionLabel: string;
  heroTitle: string;
  heroSubtitle: string;
  logoUrl: string;
  qrisImageUrl: string;
  adminDanaNumber: string;
  adminBriBankName: string;
  adminBriAccountNumber: string;
  adminName: string;
  adminRole: string;
  baseFare0To3Km: number;
  extraFarePerKm: number;
  foodBaseFare0To3Km: number;
  foodExtraFarePerKm: number;
  deliveryBaseFare0To3Km: number;
  deliveryExtraFarePerKm: number;
  feeTier1Max3Km: number;
  feeTier2Max7Km: number;
  feeTier3Under12Km: number;
  feeTier4Above12Km: number;
  serviceFee0To2Km: number;
  serviceFee2To3_5Km: number;
  serviceFee3_5To5_8Km: number;
  serviceFee5_8To14Km: number;
  serviceFee14To17Km: number;
  serviceFee17To18_6Km: number;
  serviceFeeAbove18_6Km: number;
  landmarks: SekayuLandmark[];
  foodMenu: FoodMenuItem[];
  adminPin?: string;
}

export const DEFAULT_LOGO_URL =
  '/assets/aistudio/Black_Retro_Motorcycle_Circle_Logo_ef364af7.png';

export const DEFAULT_QRIS_DANA_URL =
  '/assets/aistudio/Screenshot_20261121-113541_DANA_03d5ec83.jpg';

export const SEKAYU_LANDMARKS: SekayuLandmark[] = [
  { name: 'Pasar Randik Sekayu', area: 'Serasan Jaya', lat: -2.8886, lng: 103.8414 },
  { name: 'RSUD Sekayu', area: 'Balai Agung', lat: -2.8935, lng: 103.8358 },
  { name: 'Taman Tugu Sekayu', area: 'Pusat Kota', lat: -2.8852, lng: 103.8377 },
  { name: 'Kantor Bupati MUBA', area: 'Serasan Jaya', lat: -2.8944, lng: 103.8465 },
  { name: 'Terminal Tipe A Sekayu', area: 'Kayuara', lat: -2.8788, lng: 103.8542 },
  { name: 'Jembatan Musi Sekayu', area: 'Sungai Musi', lat: -2.8825, lng: 103.8331 },
  { name: 'Perumnas Talang Jawa', area: 'Talang Jawa', lat: -2.9052, lng: 103.8295 },
  { name: 'Stadion Serasan Sekate', area: 'Serasan Jaya', lat: -2.8981, lng: 103.8528 },
  { name: 'Desa Lumpatan', area: 'Pinggir Sekayu', lat: -2.9485, lng: 103.7882 },
  { name: 'Simpang 4 Betung / Sungai Lilin', area: 'Akses Luar', lat: -2.9895, lng: 103.9142 },
];

export const INDONESIA_CITIES: IndonesianCity[] = [
  {
    id: 'sekayu',
    name: 'Sekayu (Musi Banyuasin)',
    province: 'Sumatera Selatan',
    landmarks: SEKAYU_LANDMARKS,
  },
  {
    id: 'palembang',
    name: 'Palembang',
    province: 'Sumatera Selatan',
    landmarks: [
      { name: 'Jembatan Ampera', area: 'Ilir Timur', lat: -2.9917, lng: 104.7634 },
      { name: 'Palembang Icon Mall', area: 'Ilir Barat I', lat: -2.9774, lng: 104.7429 },
      { name: 'Bandara SMB II Palembang', area: 'Sukarami', lat: -2.8994, lng: 104.7003 },
      { name: 'Stasiun Kertapati', area: 'Kertapati', lat: -3.0258, lng: 104.7419 },
      { name: 'Jakabaring Sport City', area: 'Jakabaring', lat: -3.0218, lng: 104.7897 },
    ],
  },
  {
    id: 'jakarta',
    name: 'Jakarta',
    province: 'DKI Jakarta',
    landmarks: [
      { name: 'Monumen Nasional (Monas)', area: 'Jakarta Pusat', lat: -6.1754, lng: 106.8272 },
      { name: 'Stasiun Gambir', area: 'Jakarta Pusat', lat: -6.1767, lng: 106.8306 },
      { name: 'Grand Indonesia / Bundaran HI', area: 'Thamrin', lat: -6.1951, lng: 106.8213 },
      { name: 'Blok M Square', area: 'Jakarta Selatan', lat: -6.2442, lng: 106.8006 },
      { name: 'Terminal Kampung Rambutan', area: 'Jakarta Timur', lat: -6.3095, lng: 106.8825 },
    ],
  },
  {
    id: 'bandung',
    name: 'Bandung',
    province: 'Jawa Barat',
    landmarks: [
      { name: 'Gedung Sate', area: 'Bandung Wetan', lat: -6.9025, lng: 107.6188 },
      { name: 'Alun-Alun Bandung', area: 'Regol', lat: -6.9218, lng: 107.6071 },
      { name: 'Stasiun Bandung', area: 'Cicendo', lat: -6.9126, lng: 107.6024 },
      { name: 'Dago / Ir. H. Juanda', area: 'Coblong', lat: -6.8842, lng: 107.6135 },
      { name: 'Cihampelas Walk', area: 'Cihampelas', lat: -6.8938, lng: 107.6052 },
    ],
  },
  {
    id: 'bekasi',
    name: 'Bekasi',
    province: 'Jawa Barat',
    landmarks: [
      { name: 'Summarecon Mall Bekasi', area: 'Bekasi Utara', lat: -6.2261, lng: 107.0005 },
      { name: 'Stasiun Bekasi', area: 'Bekasi Timur', lat: -6.2364, lng: 106.9994 },
      { name: 'Metropolitan Mall Bekasi', area: 'Bekasi Selatan', lat: -6.2484, lng: 106.9912 },
      { name: 'Terminal Induk Bekasi', area: 'Bekasi Timur', lat: -6.2471, lng: 107.0189 },
      { name: 'Grand Galaxy Park', area: 'Bekasi Selatan', lat: -6.2747, lng: 106.9735 },
    ],
  },
  {
    id: 'padang',
    name: 'Padang',
    province: 'Sumatera Barat',
    landmarks: [
      { name: 'Pasar Raya Padang', area: 'Padang Barat', lat: -0.9492, lng: 100.3612 },
      { name: 'Pantai Padang (Taplau)', area: 'Padang Barat', lat: -0.9388, lng: 100.3511 },
      { name: 'Universitas Andalas', area: 'Pauh', lat: -0.9145, lng: 100.4607 },
      { name: 'Masjid Raya Sumatera Barat', area: 'Padang Utara', lat: -0.9242, lng: 100.3622 },
      { name: 'Stasiun Padang (Simpang Haru)', area: 'Padang Timur', lat: -0.9426, lng: 100.3765 },
    ],
  },
  {
    id: 'bengkulu',
    name: 'Bengkulu',
    province: 'Bengkulu',
    landmarks: [
      { name: 'Benteng Marlborough', area: 'Teluk Segara', lat: -3.7873, lng: 102.2519 },
      { name: 'Pantai Panjang Bengkulu', area: 'Ratu Agung', lat: -3.8091, lng: 102.2633 },
      { name: 'Bencoolen Mall', area: 'Ratu Samban', lat: -3.8035, lng: 102.2602 },
      { name: 'Simpang Lima Ratu Samban', area: 'Pusat Kota', lat: -3.7966, lng: 102.2644 },
      { name: 'Bandara Fatmawati Soekarno', area: 'Selebar', lat: -3.8637, lng: 102.3391 },
    ],
  },
  {
    id: 'surabaya',
    name: 'Surabaya',
    province: 'Jawa Timur',
    landmarks: [
      { name: 'Tunjungan Plaza', area: 'Tegalsari', lat: -7.2624, lng: 112.7385 },
      { name: 'Stasiun Gubeng', area: 'Gubeng', lat: -7.2654, lng: 112.7519 },
      { name: 'Tugu Pahlawan', area: 'Bubutan', lat: -7.2458, lng: 112.7378 },
      { name: 'Terminal Purabaya (Bungurasih)', area: 'Waru', lat: -7.3518, lng: 112.7244 },
    ],
  },
  {
    id: 'medan',
    name: 'Medan',
    province: 'Sumatera Utara',
    landmarks: [
      { name: 'Merdeka Walk / Lapangan Merdeka', area: 'Medan Barat', lat: 3.5912, lng: 98.6775 },
      { name: 'Stasiun Medan', area: 'Medan Timur', lat: 3.5897, lng: 98.6801 },
      { name: 'Sun Plaza Medan', area: 'Medan Polonia', lat: 3.5835, lng: 98.6714 },
      { name: 'Masjid Raya Al-Mashun', area: 'Medan Kota', lat: 3.5752, lng: 98.6865 },
    ],
  },
  {
    id: 'yogyakarta',
    name: 'Yogyakarta',
    province: 'DI Yogyakarta',
    landmarks: [
      { name: 'Jalan Malioboro', area: 'Gedongtengen', lat: -7.7926, lng: 110.3658 },
      { name: 'Stasiun Tugu Yogyakarta', area: 'Pusat Kota', lat: -7.7892, lng: 110.3635 },
      { name: 'Kampus UGM', area: 'Sleman', lat: -7.7713, lng: 110.3775 },
      { name: 'Alun-Alun Kidul', area: 'Kraton', lat: -7.8118, lng: 110.3633 },
    ],
  },
  {
    id: 'semarang',
    name: 'Semarang',
    province: 'Jawa Tengah',
    landmarks: [
      { name: 'Simpang Lima Semarang', area: 'Semarang Tengah', lat: -6.9904, lng: 110.4229 },
      { name: 'Lawang Sewu', area: 'Sekayu Semarang', lat: -6.9839, lng: 110.4105 },
      { name: 'Stasiun Semarang Tawang', area: 'Semarang Utara', lat: -6.9647, lng: 110.4281 },
    ],
  },
  {
    id: 'makassar',
    name: 'Makassar',
    province: 'Sulawesi Selatan',
    landmarks: [
      { name: 'Pantai Losari', area: 'Ujung Pandang', lat: -5.1436, lng: 119.4075 },
      { name: 'Trans Studio Mall Makassar', area: 'Tamalate', lat: -5.1616, lng: 119.3951 },
      { name: 'Mall Panakkukang', area: 'Panakkukang', lat: -5.1565, lng: 119.4468 },
    ],
  },
  {
    id: 'denpasar',
    name: 'Denpasar & Bali',
    province: 'Bali',
    landmarks: [
      { name: 'Lapangan Puputan Badung', area: 'Denpasar Barat', lat: -8.6562, lng: 115.2166 },
      { name: 'Pantai Kuta', area: 'Badung', lat: -8.7185, lng: 115.1686 },
      { name: 'Terminal Ubung', area: 'Denpasar Utara', lat: -8.6368, lng: 115.1995 },
    ],
  },
  {
    id: 'lainnya',
    name: 'Kota Lainnya di Indonesia',
    province: 'Seluruh Indonesia',
    landmarks: [
      { name: 'Alun-Alun / Pusat Kota', area: 'Pusat Kota', lat: -2.5, lng: 105.0 },
      { name: 'Pasar Sentral / Pasar Induk', area: 'Area Pasar', lat: -2.51, lng: 105.015 },
      { name: 'RSUD / Rumah Sakit Daerah', area: 'Area Kesehatan', lat: -2.52, lng: 105.025 },
      { name: 'Terminal / Stasiun Kota', area: 'Transportasi', lat: -2.53, lng: 105.035 },
    ],
  },
];

export const DEFAULT_FOOD_MENU: FoodMenuItem[] = [
  {
    id: 'pindang-patin-sekayu',
    name: 'Pindang Patin Sekayu + Nasi',
    category: 'Kuliner Khas Sekayu',
    price: 28000,
    description:
      'Ikan patin segar Sungai Musi kuah kuning-merah asam pedas dengan irisan nanas, kemangi, dan nasi hangat.',
    imageUrl: '/src/assets/images/pindang_patin_sekayu_1795361927659.jpg',
    storeName: 'RM Pindang Hj. Sari Sekayu',
    location: {
      village: 'Kel. Serasan Jaya',
      district: 'Kec. Sekayu',
      cityRegency: 'Kab. Musi Banyuasin',
      province: 'Sumatera Selatan',
      lat: -2.8891,
      lng: 103.8422,
    },
  },
  {
    id: 'pempek-kapal-selam',
    name: 'Pempek Kapal Selam + Cuko Asli',
    category: 'Kuliner Khas Sumsel',
    price: 18000,
    description:
      'Pempek ikan tenggiri isi telur utuh lengkap dengan mie kuning, potongan timun segar, dan cuko kental pedas manis.',
    imageUrl: '/src/assets/images/pempek_kapal_selam_1795361926895.jpg',
    storeName: 'Pempek Beringin Palembang',
    location: {
      village: 'Kel. 26 Ilir',
      district: 'Kec. Bukit Kecil',
      cityRegency: 'Kota Palembang',
      province: 'Sumatera Selatan',
      lat: -2.9896,
      lng: 104.7492,
    },
  },
  {
    id: 'tekwan-spesial',
    name: 'Tekwan Spesial Kuah Udang',
    category: 'Kuliner Khas Sumsel',
    price: 15000,
    description:
      'Pentol ikan tenggiri kuah kaldu udang gurih dengan soun, jamur kuping, bengkuang, bawang goreng, dan sambal cabe.',
    imageUrl: '/src/assets/images/tekwan_palembang_1795361928829.jpg',
    storeName: 'Warung Tekwan Balai Agung',
    location: {
      village: 'Kel. Balai Agung',
      district: 'Kec. Sekayu',
      cityRegency: 'Kab. Musi Banyuasin',
      province: 'Sumatera Selatan',
      lat: -2.8935,
      lng: 103.8358,
    },
  },
  {
    id: 'nasi-rendang-padang',
    name: 'Nasi Rendang Daging Sapi Padang',
    category: 'Kuliner Nusantara',
    price: 25000,
    description:
      'Rendang daging sapi empuk berbumbu santan pekat autentik Minang lengkap dengan daun singkong dan sambal ijo.',
    imageUrl: '/src/assets/images/nasi_rendang_padang_1795361932506.jpg',
    storeName: 'RM Minang Saiyo Padang',
    location: {
      village: 'Kel. Kampung Jao',
      district: 'Kec. Padang Barat',
      cityRegency: 'Kota Padang',
      province: 'Sumatera Barat',
      lat: -0.9492,
      lng: 100.3612,
    },
  },
  {
    id: 'sate-ayam-madura',
    name: 'Sate Ayam Madura + Lontong (10 Tusuk)',
    category: 'Kuliner Nusantara',
    price: 26000,
    description:
      'Sate ayam bakar arang siraman bumbu kacang kental, kecap manis, irisan bawang merah segar, cabai rawit, dan lontong.',
    imageUrl: '/src/assets/images/sate_ayam_madura_1795361932013.jpg',
    storeName: 'Warung Sate Cak Rohman',
    location: {
      village: 'Kel. Genteng',
      district: 'Kec. Genteng',
      cityRegency: 'Kota Surabaya',
      province: 'Jawa Timur',
      lat: -7.2624,
      lng: 112.7385,
    },
  },
  {
    id: 'mie-ayam-bakso',
    name: 'Mie Ayam Bakso Urat Komplit',
    category: 'Mie & Bakso',
    price: 18000,
    description:
      'Mie telur kenyal topping ayam kecap gurih, 2 bakso urat daging sapi asli, sawi hijau, dan kerupuk pangsit renyah.',
    imageUrl: '/src/assets/images/mie_ayam_bakso_1795361932639.jpg',
    storeName: 'Bakso & Mie Mas Agus Lumpatan',
    location: {
      village: 'Desa Lumpatan',
      district: 'Kec. Sekayu',
      cityRegency: 'Kab. Musi Banyuasin',
      province: 'Sumatera Selatan',
      lat: -2.9485,
      lng: 103.7882,
    },
  },
  {
    id: 'ayam-geprek-komplit',
    name: 'Ayam Geprek Sambal Bawang + Nasi',
    category: 'Makanan Berat',
    price: 17000,
    description:
      'Ayam goreng krispi renyah digeprek sambal bawang segar pedas nendang, disajikan bersama nasi putih, timun, dan kemangi.',
    imageUrl: '/src/assets/images/ayam_geprek_nasi_1795361931445.jpg',
    storeName: 'Kedai Geprek Juara Jogja',
    location: {
      village: 'Kel. Sosromenduran',
      district: 'Kec. Gedongtengen',
      cityRegency: 'Kota Yogyakarta',
      province: 'DI Yogyakarta',
      lat: -7.7926,
      lng: 110.3658,
    },
  },
  {
    id: 'soto-betawi-jakarta',
    name: 'Soto Betawi Daging Santan + Nasi',
    category: 'Kuliner Nusantara',
    price: 28000,
    description:
      'Soto daging sapi kuah santan rempah gurih dengan kentang goreng, tomat segar, emping melinjo, jeruk limau, dan nasi.',
    imageUrl: '/src/assets/images/soto_betawi_jakarta_1795361932073.jpg',
    storeName: 'Soto Betawi Bang H. Maman',
    location: {
      village: 'Kel. Kebon Sirih',
      district: 'Kec. Menteng',
      cityRegency: 'Kota Jakarta Pusat',
      province: 'DKI Jakarta',
      lat: -6.1835,
      lng: 106.8294,
    },
  },
  {
    id: 'martabak-telur-mini',
    name: 'Martabak Telur Daging Spesial',
    category: 'Jajanan Malam',
    price: 24000,
    description:
      'Martabak telur bebek kulit renyah isi daging sapi cincang & daun bawang lengkap dengan acar timun wortel dan kuah cuko.',
    imageUrl: '/src/assets/images/martabak_telur_spesial_1795361932197.jpg',
    storeName: 'Martabak Bandung Braga',
    location: {
      village: 'Kel. Braga',
      district: 'Kec. Sumur Bandung',
      cityRegency: 'Kota Bandung',
      province: 'Jawa Barat',
      lat: -6.9175,
      lng: 107.6093,
    },
  },
  {
    id: 'es-kacang-merah-bengkulu',
    name: 'Es Kacang Merah & Jeruk Nipis Segar',
    category: 'Minuman & Es',
    price: 10000,
    description:
      'Es kacang merah lembut siram santan & gula aren legit atau es jeruk nipis peras dingin menyegarkan.',
    imageUrl: '/src/assets/images/es_minuman_nusantara_1795361931125.jpg',
    storeName: 'Kedai Es Nusantara Bengkulu',
    location: {
      village: 'Kel. Anggut Atas',
      district: 'Kec. Ratu Samban',
      cityRegency: 'Kota Bengkulu',
      province: 'Bengkulu',
      lat: -3.7966,
      lng: 102.2644,
    },
  },
  {
    id: 'es-teh-jumbo',
    name: 'Es Teh Manis / Es Jeruk Jumbo',
    category: 'Minuman & Es',
    price: 5000,
    description:
      'Minuman es teh manis wangi melati atau es jeruk segar ukuran gelas jumbo dingin dengan es batu kristal.',
    imageUrl: '/src/assets/images/es_minuman_nusantara_1795361931125.jpg',
    storeName: 'Warung Segar Kayuara Sekayu',
    location: {
      village: 'Kel. Kayuara',
      district: 'Kec. Sekayu',
      cityRegency: 'Kab. Musi Banyuasin',
      province: 'Sumatera Selatan',
      lat: -2.8788,
      lng: 103.8542,
    },
  },
];

export function formatFoodLocationLabel(loc?: FoodStoreLocation): string {
  if (!loc) return 'Sekayu, Kab. Musi Banyuasin, Sumatera Selatan';
  return [loc.village, loc.district, loc.cityRegency, loc.province]
    .filter(Boolean)
    .join(', ');
}

export const DEFAULT_APP_CONFIG: AppConfig = {
  appName: 'MUBA.JEK',
  regionLabel: 'Seluruh Indonesia (Pusat Sekayu, Musi Banyuasin)',
  heroTitle: 'Ojek Online Indonesia — MUBA.JEK',
  heroSubtitle:
    'Layanan BIKE dan DELIVERY cepat dari Sekayu, Palembang, Jakarta, Bandung, Bekasi, Padang, Bengkulu hingga seluruh kota besar di Indonesia.',
  logoUrl: DEFAULT_LOGO_URL,
  qrisImageUrl: DEFAULT_QRIS_DANA_URL,
  adminDanaNumber: '083801600285',
  adminBriBankName: 'BRI',
  adminBriAccountNumber: '016401161749503',
  adminName: 'FERRY PADLI',
  adminRole: 'ADMIN MUBA.JEK',
  baseFare0To3Km: 5000,
  extraFarePerKm: 2000,
  foodBaseFare0To3Km: 5000,
  foodExtraFarePerKm: 2000,
  deliveryBaseFare0To3Km: 5000,
  deliveryExtraFarePerKm: 2000,
  feeTier1Max3Km: 1000,
  feeTier2Max7Km: 2000,
  feeTier3Under12Km: 3000,
  feeTier4Above12Km: 10000,
  serviceFee0To2Km: 1000,
  serviceFee2To3_5Km: 2000,
  serviceFee3_5To5_8Km: 3000,
  serviceFee5_8To14Km: 5000,
  serviceFee14To17Km: 6000,
  serviceFee17To18_6Km: 7000,
  serviceFeeAbove18_6Km: 10000,
  landmarks: SEKAYU_LANDMARKS,
  foodMenu: DEFAULT_FOOD_MENU,
};

export function formatRupiah(amount: number): string {
  return `Rp ${amount.toLocaleString('id-ID')}`;
}

export {
  calculateApplicationServiceFee,
  calculateFare,
  getFareBreakdown,
  getMaxAllowedFareForDistance,
  INDONESIA_BOUNDS,
  isFareWithinAutomaticCap,
  isWithinIndonesia,
  MAX_NATIONAL_FARE_RUPIAH,
  MAX_ROUTE_DISTANCE_KM,
  MAX_ROUTE_DURATION_SECONDS,
  OUT_OF_RANGE_MESSAGE,
  SERVICE_FEE_SCHEDULE,
} from '../utils/fare';
export type { FareBreakdown, ServiceFeeBracketInfo } from '../utils/fare';
import { calculateApplicationServiceFee } from '../utils/fare';

export function calculateServiceFee(
  distanceKm: number,
  config: AppConfig = DEFAULT_APP_CONFIG
): {
  fee: number;
  tierLabel: string;
} {
  return calculateApplicationServiceFee(distanceKm, {
    serviceFee0To2Km: config.serviceFee0To2Km,
    serviceFee2To3_5Km: config.serviceFee2To3_5Km,
    serviceFee3_5To5_8Km: config.serviceFee3_5To5_8Km,
    serviceFee5_8To14Km: config.serviceFee5_8To14Km,
    serviceFee14To17Km: config.serviceFee14To17Km,
    serviceFee17To18_6Km: config.serviceFee17To18_6Km,
    serviceFeeAbove18_6Km: config.serviceFeeAbove18_6Km,
  });
}

export const MAX_DRIVER_DISPATCH_RADIUS_KM = 80;
export const MAX_DRIVER_DISPATCH_RADIUS_METERS =
  MAX_DRIVER_DISPATCH_RADIUS_KM * 1000;
export const NEAR_ORDER_ALERT_METERS = 500;
export const DRIVER_TURN_TIMEOUT_MS = 3 * 60 * 1000;
export const DRIVER_GPS_UPDATE_INTERVAL_MS = 10 * 1000;

export function calculateHaversineDistanceMeters(
  a: LatLngPoint,
  b: LatLngPoint
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h =
    sinDLat * sinDLat +
    Math.cos(toRad(a.lat)) *
      Math.cos(toRad(b.lat)) *
      sinDLng *
      sinDLng;
  const c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  return R * c;
}

export function calculateHaversineDistanceKm(
  a: LatLngPoint,
  b: LatLngPoint
): number {
  return calculateHaversineDistanceMeters(a, b) / 1000;
}

export function formatLiveOrderDistance(distanceMeters: number): string {
  if (!Number.isFinite(distanceMeters) || distanceMeters < 0) {
    return 'jarak sedang dihitung';
  }
  if (distanceMeters < 1000) {
    const roundedMeters = Math.max(1, Math.round(distanceMeters));
    return `order ${roundedMeters} meter dari kamu`;
  }
  const km = distanceMeters / 1000;
  const roundedKm =
    km >= 10
      ? Math.round(km)
      : Math.round(km * 10) / 10;
  const kmLabel = String(roundedKm).replace(/\.0$/, '');
  return `order ${kmLabel} KM dari kamu`;
}

export function getOrderAnchorCoords(order: Order): LatLngPoint | undefined {
  return order.pickupCoords || order.customerCoords;
}

export function calculateCoordsDistanceKm(
  a: LatLngPoint,
  b: LatLngPoint
): number {
  const kmDirect = calculateHaversineDistanceKm(a, b);
  const roadFactor = 1.35;
  return Math.max(0.2, Math.round(kmDirect * roadFactor * 10) / 10);
}

export function estimateLandmarkDistanceKm(
  pickup: string,
  destination: string,
  landmarks: SekayuLandmark[] = SEKAYU_LANDMARKS
): number | null {
  const p = landmarks.find(
    (l) => l.name.toLowerCase() === pickup.trim().toLowerCase()
  );
  const d = landmarks.find(
    (l) => l.name.toLowerCase() === destination.trim().toLowerCase()
  );
  if (!p || !d) return null;
  if (p.name === d.name) return 1.0;
  return calculateCoordsDistanceKm({ lat: p.lat, lng: p.lng }, { lat: d.lat, lng: d.lng });
}

export function buildGoogleMapsSearchUrl(
  address: string,
  coords?: LatLngPoint
): string {
  const query = coords ? `${coords.lat},${coords.lng}` : address.trim();
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query || 'Indonesia')}`;
}

export function buildDriverRouteToPickupAndDestUrl(options: {
  driverCoords?: LatLngPoint | null;
  pickupAddress: string;
  pickupCoords?: LatLngPoint;
  destinationAddress: string;
  destinationCoords?: LatLngPoint;
}): string {
  const pickupTarget = options.pickupCoords
    ? `${options.pickupCoords.lat},${options.pickupCoords.lng}`
    : options.pickupAddress.trim();
  const destTarget = options.destinationCoords
    ? `${options.destinationCoords.lat},${options.destinationCoords.lng}`
    : options.destinationAddress.trim();

  const url = new URL('https://www.google.com/maps/dir/');
  url.searchParams.set('api', '1');
  if (options.driverCoords) {
    url.searchParams.set(
      'origin',
      `${options.driverCoords.lat},${options.driverCoords.lng}`
    );
  }
  url.searchParams.set('waypoints', pickupTarget);
  url.searchParams.set('destination', destTarget);
  url.searchParams.set('travelmode', 'driving');
  return url.toString();
}

export function buildDriverNavigateToPickupUrl(options: {
  driverCoords?: LatLngPoint | null;
  pickupAddress: string;
  pickupCoords?: LatLngPoint;
}): string {
  const pickupTarget = options.pickupCoords
    ? `${options.pickupCoords.lat},${options.pickupCoords.lng}`
    : options.pickupAddress.trim();

  const url = new URL('https://www.google.com/maps/dir/');
  url.searchParams.set('api', '1');
  if (options.driverCoords) {
    url.searchParams.set(
      'origin',
      `${options.driverCoords.lat},${options.driverCoords.lng}`
    );
  }
  url.searchParams.set('destination', pickupTarget);
  url.searchParams.set('travelmode', 'driving');
  url.searchParams.set('dir_action', 'navigate');
  return url.toString();
}

export function formatTimeWib(isoDate: string): string {
  try {
    return new Date(isoDate).toLocaleTimeString('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export type CustomerReportStatus = 'belum di tindak' | 'sudah di BLOKIR';
export type DriverAccountStatus = 'active' | 'blocked_permanent';

export interface CustomerReport {
  id: string;
  customerUid: string;
  customerName: string;
  customerEmail?: string;
  driverUid: string;
  driverName: string;
  driverPhone?: string;
  orderId?: string;
  orderCode: string;
  reportContent: string;
  status: CustomerReportStatus;
  actionByUid?: string;
  actionAt?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface DriverAccountDetail {
  uid: string;
  displayName: string;
  phone: string;
  isOnline: boolean;
  accountStatus: DriverAccountStatus;
  isBlocked: boolean;
  blockedAt?: string;
  blockedReason?: string;
  driverLat?: number;
  driverLng?: number;
  gpsUpdatedAt?: string;
  systemButtonUnlocked?: boolean;
  mitraPackageType?: DriverMitraPackageType;
  mitraPackageStatus?: DriverMitraPackageStatus;
  mitraPackagePurchasedAt?: string;
  mitraPackageExpiresAt?: string;
  mitraPackageExpiresAtMs?: number;
  bukti_pembayaran?: string;
  selfiePhotoUrl?: string;
  vehiclePhotoUrl?: string;
  updatedAt?: string;
}

export const ADMIN_REPORT_WHATSAPP_NUMBER = '083801600285';

export function buildNearestPolresMapsUrl(coords?: LatLngPoint | null): string {
  if (coords && Number.isFinite(coords.lat) && Number.isFinite(coords.lng)) {
    return `https://www.google.com/maps/search/polres+terdekat/@${coords.lat},${coords.lng},14z`;
  }
  return 'https://www.google.com/maps/search/?api=1&query=polres+terdekat';
}

export function buildAdminWhatsAppReportUrl(
  adminPhone: string = ADMIN_REPORT_WHATSAPP_NUMBER,
  payload: {
    customerName: string;
    driverName: string;
    orderCode: string;
    reportContent?: string;
  }
): string {
  const digits = (adminPhone || ADMIN_REPORT_WHATSAPP_NUMBER).replace(/\D/g, '');
  const waPhone = digits.startsWith('0')
    ? `62${digits.slice(1)}`
    : digits.startsWith('62')
      ? digits
      : `62${digits}`;
  const cleanCustomer = payload.customerName.trim() || 'Customer MUBA.JEK';
  const cleanDriver = payload.driverName.trim() || 'Driver MUBA.JEK';
  const cleanOrder = payload.orderCode.trim() || '-';
  const cleanContent = payload.reportContent?.trim();

  const lines = [
    'LAPORAN KEAMANAN CUSTOMER MUBA.JEK',
    `Nama Customer: ${cleanCustomer}`,
    `Nama Driver: ${cleanDriver}`,
    `Nomor Order: ${cleanOrder}`,
  ];
  if (cleanContent) {
    lines.push(`Isi Laporan: ${cleanContent}`);
  }
  lines.push('Mohon segera ditindaklanjuti oleh Admin.');
  return `https://wa.me/${waPhone}?text=${encodeURIComponent(lines.join('\n'))}`;
}

export type ShareLinkType = 'public' | 'customer' | 'driver';

export interface AdminShareLink {
  id: string;
  linkType: ShareLinkType;
  title: string;
  url: string;
  createdByUid: string;
  active: boolean;
  createdAt: string;
  updatedAt?: string;
}

export type PaidDriverMitraPackageId =
  | 'paket_mini'
  | 'paket_hemat'
  | 'paket_juara';

export type DriverMitraPackageType =
  | 'none'
  | PaidDriverMitraPackageId
  | 'go_order_admin';

export type DriverMitraPackageStatus = 'locked' | 'active' | 'expired';

export interface DriverMitraPackageDefinition {
  id: PaidDriverMitraPackageId;
  title: string;
  price: number;
  priceLabel: string;
  durationLabel: string;
  durationMs: number;
  description: string;
  active?: boolean;
  updatedAt?: string;
}

export interface DriverPackageOrderRecord {
  id: string;
  driverUid: string;
  driverName: string;
  driverPhone?: string;
  packageId: PaidDriverMitraPackageId | 'go_order_admin';
  packageTitle: string;
  price: number;
  durationLabel: string;
  paymentMethod: PaymentMethodChoice | 'GO ORDER ADMIN';
  paymentId?: string;
  bukti_pembayaran?: string;
  goOrderProofSig?: string;
  status: 'active' | 'expired';
  purchasedAt: string;
  expiresAt?: string;
  expiresAtMs?: number;
  createdAt: string;
  updatedAt?: string;
}

export const DRIVER_MITRA_PACKAGES: DriverMitraPackageDefinition[] = [
  {
    id: 'paket_mini',
    title: '1. Paket MINI',
    price: 10000,
    priceLabel: 'per HARI RP. 10.000',
    durationLabel: 'Berlaku 24 jam',
    durationMs: 24 * 60 * 60 * 1000,
    description:
      'Paling HEMAT untuk DRIVER narik dari Pagi sampai malam, hanya dengan membeli paket mini Rp.10.000, kamu sudah bisa mendapatkan Keuntungan yang Memuaskan.',
    active: true,
  },
  {
    id: 'paket_hemat',
    title: '2. Paket HEMAT',
    price: 20000,
    priceLabel: 'per Minggu Rp.20.000',
    durationLabel: 'Berlaku 7 hari',
    durationMs: 7 * 24 * 60 * 60 * 1000,
    description: 'Paling laris hemat 7 hari.',
    active: true,
  },
  {
    id: 'paket_juara',
    title: '3. Paket JUARA',
    price: 50000,
    priceLabel: 'Per bulan Rp.50.000',
    durationLabel: 'Berlaku 30 Hari',
    durationMs: 30 * 24 * 60 * 60 * 1000,
    description: 'Paling Hemat cuma Rp. 1.600 / hari.',
    active: true,
  },
];

export interface DriverMitraAccessLike {
  isBlocked?: boolean;
  accountStatus?: DriverAccountStatus;
  systemButtonUnlocked?: boolean;
  isOnline?: boolean;
  mitraPackageType?: DriverMitraPackageType;
  mitraPackageStatus?: DriverMitraPackageStatus;
  mitraPackageExpiresAt?: string;
  mitraPackageExpiresAtMs?: number;
}

export function isDriverMitraAccessActive(
  profile: DriverMitraAccessLike | null | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!profile) return false;
  if (
    profile.isBlocked === true ||
    profile.accountStatus === 'blocked_permanent'
  ) {
    return false;
  }
  if (
    profile.systemButtonUnlocked !== true ||
    profile.mitraPackageStatus !== 'active'
  ) {
    return false;
  }
  if (profile.mitraPackageType === 'go_order_admin') {
    return profile.isOnline === true;
  }
  if (
    profile.mitraPackageType === 'paket_mini' ||
    profile.mitraPackageType === 'paket_hemat' ||
    profile.mitraPackageType === 'paket_juara'
  ) {
    if (
      typeof profile.mitraPackageExpiresAtMs === 'number' &&
      Number.isFinite(profile.mitraPackageExpiresAtMs)
    ) {
      return profile.mitraPackageExpiresAtMs > nowMs;
    }
    if (profile.mitraPackageExpiresAt) {
      const parsed = Date.parse(profile.mitraPackageExpiresAt);
      return Number.isFinite(parsed) && parsed > nowMs;
    }
  }
  return false;
}

export interface RegisteredUserRecord {
  uid: string;
  fullName: string;
  displayName: string;
  birthPlaceDate: string;
  phone: string;
  email: string;
  plateNumber: string;
  motorName: string;
  motorColor: string;
  selfiePhotoUrl: string;
  photoUrl?: string;
  vehiclePhotoUrl?: string;
  address?: string;
  role: 'customer' | 'driver';
  statusUser: 'customer' | 'driver';
  accountStatus: DriverAccountStatus;
  isBlocked: boolean;
  registeredAt: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface RegisterUserPayload {
  fullName: string;
  birthPlaceDate: string;
  phone: string;
  email: string;
  plateNumber: string;
  motorName: string;
  motorColor: string;
  selfiePhotoUrl: string;
  vehiclePhotoUrl?: string;
  password: string;
}

