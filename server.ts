import { GoogleGenAI, Type } from '@google/genai';
import crypto from 'crypto';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ADMIN_AUTH_FILE = '/tmp/mubajek-admin-auth.json';
const SHARE_LEDGER_FILE = '/tmp/mubajek-share-ledger.json';
const SHARE_SECRET_FILE = '/tmp/mubajek-share-secret.key';
const SESSION_TTL_MS = 1000 * 60 * 60 * 4; // 4 hours
const GENESIS_HASH = '0'.repeat(64);

interface StoredAdminAuth {
  salt: string;
  hash: string;
  updatedAt: string;
}

interface AdminSession {
  token: string;
  expiresAt: number;
}

interface FailedAttempt {
  count: number;
  blockedUntil: number;
}

interface ShareBlock {
  index: number;
  linkId: string;
  createdAt: string;
  mode: 'PUBLIC_ONLY';
  previousHash: string;
  signature: string;
  blockHash: string;
}

const activeSessions = new Map<string, AdminSession>();
const failedAttempts = new Map<string, FailedAttempt>();

function getShareSigningSecret(): string {
  const fromEnv = (process.env.SHARE_SIGNING_SECRET || '').trim();
  if (fromEnv) return fromEnv;

  try {
    if (fs.existsSync(SHARE_SECRET_FILE)) {
      const existing = fs.readFileSync(SHARE_SECRET_FILE, 'utf-8').trim();
      if (existing.length >= 32) return existing;
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(SHARE_SECRET_FILE, generated, {
      encoding: 'utf-8',
      mode: 0o600,
    });
    return generated;
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
}

const SHARE_SECRET = getShareSigningSecret();

function computeBlockSignature(
  index: number,
  linkId: string,
  createdAt: string,
  mode: string,
  previousHash: string
): string {
  return crypto
    .createHmac('sha256', SHARE_SECRET)
    .update(`${index}|${linkId}|${createdAt}|${mode}|${previousHash}`)
    .digest('hex');
}

function computeBlockHash(
  index: number,
  linkId: string,
  createdAt: string,
  mode: string,
  previousHash: string,
  signature: string
): string {
  return crypto
    .createHash('sha256')
    .update(`${index}|${linkId}|${createdAt}|${mode}|${previousHash}|${signature}`)
    .digest('hex');
}

function readShareLedger(): ShareBlock[] {
  try {
    if (fs.existsSync(SHARE_LEDGER_FILE)) {
      const raw = fs.readFileSync(SHARE_LEDGER_FILE, 'utf-8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed as ShareBlock[];
    }
  } catch {
    // Ignore parse errors
  }
  return [];
}

function writeShareLedger(blocks: ShareBlock[]): void {
  fs.writeFileSync(SHARE_LEDGER_FILE, JSON.stringify(blocks, null, 2), {
    encoding: 'utf-8',
    mode: 0o600,
  });
}

function verifyLedgerIntegrity(blocks: ShareBlock[]): boolean {
  let expectedPrev = GENESIS_HASH;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.index !== i) return false;
    if (b.previousHash !== expectedPrev) return false;
    const expectedSig = computeBlockSignature(
      b.index,
      b.linkId,
      b.createdAt,
      b.mode,
      b.previousHash
    );
    if (!constantTimeHexEqual(b.signature, expectedSig)) return false;
    const expectedHash = computeBlockHash(
      b.index,
      b.linkId,
      b.createdAt,
      b.mode,
      b.previousHash,
      b.signature
    );
    if (!constantTimeHexEqual(b.blockHash, expectedHash)) return false;
    expectedPrev = b.blockHash;
  }
  return true;
}

function readStoredAdminAuth(): StoredAdminAuth | null {
  try {
    if (fs.existsSync(ADMIN_AUTH_FILE)) {
      const raw = fs.readFileSync(ADMIN_AUTH_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<StoredAdminAuth>;
      if (typeof parsed.salt === 'string' && typeof parsed.hash === 'string') {
        return {
          salt: parsed.salt,
          hash: parsed.hash,
          updatedAt:
            typeof parsed.updatedAt === 'string'
              ? parsed.updatedAt
              : new Date().toISOString(),
        };
      }
    }
  } catch {
    // Ignore corrupt file
  }
  return null;
}

function writeStoredAdminAuth(auth: StoredAdminAuth): void {
  fs.writeFileSync(ADMIN_AUTH_FILE, JSON.stringify(auth, null, 2), {
    encoding: 'utf-8',
    mode: 0o600,
  });
}

function hashPinWithSalt(pin: string, salt: string): string {
  return crypto.scryptSync(pin, salt, 64).toString('hex');
}

function constantTimeHexEqual(hexA: string, hexB: string): boolean {
  if (!/^[0-9a-f]+$/i.test(hexA) || !/^[0-9a-f]+$/i.test(hexB)) return false;
  const bufA = Buffer.from(hexA, 'hex');
  const bufB = Buffer.from(hexB, 'hex');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function constantTimeStringEqual(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

const GO_ORDER_PIN_SALT = 'mubajek_go_order_v1_96b10ed9a301c832';
const GO_ORDER_PIN_HASH =
  '470aba16e16eb7c91a70c729cfcf012d92892d60179960898d76f40a0885f85cc3662cec875ea6647760a2ec3d577bdbeac6831240519f6d0165a4a6f37c4dbe';

function getEnvAdminPin(): string {
  return (process.env.ADMIN_PIN || '').trim();
}

function getEnvGoOrderPin(): string {
  return (process.env.GO_ORDER_ADMIN_PIN || '').trim();
}

function isValidPinFormat(pin: unknown): pin is string {
  return typeof pin === 'string' && pin.trim().length >= 4 && pin.trim().length <= 32;
}

function createAdminToken(): string {
  const token = crypto.randomBytes(32).toString('hex');
  activeSessions.set(token, {
    token,
    expiresAt: Date.now() + SESSION_TTL_MS,
  });
  return token;
}

function verifyBearerSession(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  const session = activeSessions.get(token);
  if (!session) return null;
  if (Date.now() > session.expiresAt) {
    activeSessions.delete(token);
    return null;
  }
  return token;
}

function requireAdminAuth(req: Request, res: Response, next: NextFunction): void {
  const token = verifyBearerSession(req);
  if (!token) {
    res.status(401).json({ error: 'Sesi admin tidak valid atau sudah berakhir.' });
    return;
  }
  next();
}

function getClientKey(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) {
    return fwd.split(',')[0].trim();
  }
  return req.ip || 'local';
}

const DANA_REJECTION_MESSAGE =
  '× YANG ANDA KIRIM INI BUKAN NOMOR DANA ADMIN, DATA ANDA TIDAK VALID, SISTEM TOMBOL PEMBAYARAN AKAN TETAP TERKUNCI DENGAN SANGAT KETAT JIKA ANDA MELAKUKAN TINDAKAN PENIPUAN';

const BRI_REJECTION_MESSAGE =
  '× INI BUKAN NOMOR REKENING ADMIN, DATA ANDA TIDAK VALID, SISTEM TOMBOL PEMBAYARAN AKAN TETAP TERKUNCI DENGAN SANGAT KETAT JIKA ANDA MELAKUKAN TINDAKAN PENIPUAN';

function normalizeStrictText(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toUpperCase();
}

function digitsOnly(value: string): string {
  return value.replace(/\D/g, '');
}

function matchesExactDanaNumber(
  detectedDigits: string,
  expectedDanaDigits: string,
  destChannelNorm = ''
): boolean {
  if (!detectedDigits || !expectedDanaDigits) return false;
  if (detectedDigits === expectedDanaDigits) {
    return true;
  }
  if (expectedDanaDigits.startsWith('0')) {
    const intlVariant = `62${expectedDanaDigits.slice(1)}`;
    if (detectedDigits === intlVariant) {
      return true;
    }
  }
  // Support Indonesian bank-to-DANA virtual account prefixes
  const knownDanaBankVaPrefixes = [
    '3901', // BCA VA DANA
    '88810', // BRI BRIVA DANA
    '89508', // Mandiri VA DANA
    '8810', // BNI VA DANA
    '8528', // Bank Permata / lainnya VA DANA
    '8059', // Danamon / lainnya VA DANA
    '8241', // CIMB Niaga VA DANA
  ];
  for (const prefix of knownDanaBankVaPrefixes) {
    if (detectedDigits === `${prefix}${expectedDanaDigits}`) {
      return true;
    }
  }
  if (destChannelNorm.includes('DANA') && expectedDanaDigits.startsWith('0')) {
    const noZero = expectedDanaDigits.slice(1);
    for (const prefix of knownDanaBankVaPrefixes) {
      if (detectedDigits === `${prefix}${noZero}`) {
        return true;
      }
    }
  }
  return false;
}

function matchesExactBriAccountNumber(
  detectedDigits: string,
  expectedBriDigits: string
): boolean {
  if (!detectedDigits || !expectedBriDigits) return false;
  return detectedDigits === expectedBriDigits;
}

type IndonesiaTzTag = 'WIB' | 'WITA' | 'WIT';

function resolveIndonesiaTimeZone(tagRaw: string): {
  tag: IndonesiaTzTag;
  iana: string;
} {
  const upper = tagRaw.trim().toUpperCase();
  if (upper === 'WITA') {
    return { tag: 'WITA', iana: 'Asia/Makassar' };
  }
  if (upper === 'WIT') {
    return { tag: 'WIT', iana: 'Asia/Jayapura' };
  }
  return { tag: 'WIB', iana: 'Asia/Jakarta' };
}

function getZonedDateTimeParts(
  epochMs: number,
  ianaZone: string
): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
} {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: ianaZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date(epochMs));

  const map: Record<string, number> = {};
  for (const p of parts) {
    if (p.type !== 'literal') {
      map[p.type] = Number(p.value);
    }
  }
  const hour = map.hour === 24 ? 0 : map.hour;
  return {
    year: map.year,
    month: map.month,
    day: map.day,
    hour,
    minute: map.minute,
  };
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function signVerifiedProofToken(payload: {
  proofHash: string;
  paymentMethod: string;
  expectedAmount: number;
  receiptYear: number;
  receiptMonth: number;
  receiptDay: number;
  receiptHour: number;
  receiptMinute: number;
  tzTag: IndonesiaTzTag;
}): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf-8').toString(
    'base64url'
  );
  const sig = crypto
    .createHmac('sha256', SHARE_SECRET)
    .update(encoded)
    .digest('hex');
  return `${encoded}.${sig}`;
}

function verifySignedProofToken(token: string): {
  proofHash: string;
  paymentMethod: string;
  expectedAmount: number;
  receiptYear: number;
  receiptMonth: number;
  receiptDay: number;
  receiptHour: number;
  receiptMinute: number;
  tzTag: IndonesiaTzTag;
} | null {
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;
  const encoded = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  const expectedSig = crypto
    .createHmac('sha256', SHARE_SECRET)
    .update(encoded)
    .digest('hex');
  if (!constantTimeHexEqual(sig, expectedSig)) return null;
  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf-8')
    ) as {
      proofHash?: unknown;
      paymentMethod?: unknown;
      expectedAmount?: unknown;
      receiptYear?: unknown;
      receiptMonth?: unknown;
      receiptDay?: unknown;
      receiptHour?: unknown;
      receiptMinute?: unknown;
      tzTag?: unknown;
    };
    if (
      typeof parsed.proofHash !== 'string' ||
      typeof parsed.paymentMethod !== 'string' ||
      typeof parsed.expectedAmount !== 'number' ||
      typeof parsed.receiptYear !== 'number' ||
      typeof parsed.receiptMonth !== 'number' ||
      typeof parsed.receiptDay !== 'number' ||
      typeof parsed.receiptHour !== 'number' ||
      typeof parsed.receiptMinute !== 'number'
    ) {
      return null;
    }
    const tzTag: IndonesiaTzTag =
      parsed.tzTag === 'WITA' || parsed.tzTag === 'WIT' ? parsed.tzTag : 'WIB';
    return {
      proofHash: parsed.proofHash,
      paymentMethod: parsed.paymentMethod,
      expectedAmount: parsed.expectedAmount,
      receiptYear: parsed.receiptYear,
      receiptMonth: parsed.receiptMonth,
      receiptDay: parsed.receiptDay,
      receiptHour: parsed.receiptHour,
      receiptMinute: parsed.receiptMinute,
      tzTag,
    };
  } catch {
    return null;
  }
}

const INDONESIA_MIN_LAT = -11;
const INDONESIA_MAX_LAT = 6;
const INDONESIA_MIN_LNG = 95;
const INDONESIA_MAX_LNG = 141;
const MAX_NATIONAL_DISTANCE_KM = 100;
const MAX_NATIONAL_DURATION_SECONDS = 3 * 3600; // 3 jam
const MAX_NATIONAL_FARE_RUPIAH = 204000;
const OUT_OF_RANGE_MESSAGE =
  'Jarak terlalu jauh/Lokasi diluar jangkauan, silahkan pilih pin di peta.';

function isWithinIndonesia(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= INDONESIA_MIN_LAT &&
    lat <= INDONESIA_MAX_LAT &&
    lng >= INDONESIA_MIN_LNG &&
    lng <= INDONESIA_MAX_LNG
  );
}

function getServerGoogleMapsKey(): string {
  const fromEnv = (
    process.env.GOOGLE_MAPS_API_KEY ||
    process.env.VITE_GOOGLE_MAPS_API_KEY ||
    ''
  ).trim();
  if (fromEnv) return fromEnv;

  for (const filename of ['.env.local', '.env']) {
    try {
      const fullPath = path.resolve(process.cwd(), filename);
      if (!fs.existsSync(fullPath)) continue;
      const raw = fs.readFileSync(fullPath, 'utf-8');
      for (const line of raw.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const match = trimmed.match(
          /^(?:export\s+)?(?:GOOGLE_MAPS_API_KEY|VITE_GOOGLE_MAPS_API_KEY)\s*=\s*(.+)$/
        );
        if (match) {
          const val = match[1].trim().replace(/^['"]|['"]$/g, '').trim();
          if (val) return val;
        }
      }
    } catch {
      // Ignore file read errors
    }
  }
  return '';
}

function calculateDirectHaversineKm(
  aLat: number,
  aLng: number,
  bLat: number,
  bLng: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(aLat)) *
      Math.cos(toRad(bLat)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  return R * c;
}

function build50KmViewbox(lat: number, lng: number): string {
  const deltaLat = 50 / 111.32;
  const cosLat = Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  const deltaLng = 50 / (111.32 * cosLat);
  const minLng = Math.max(INDONESIA_MIN_LNG, lng - deltaLng);
  const maxLng = Math.min(INDONESIA_MAX_LNG, lng + deltaLng);
  const minLat = Math.max(INDONESIA_MIN_LAT, lat - deltaLat);
  const maxLat = Math.min(INDONESIA_MAX_LAT, lat + deltaLat);
  return `${minLng.toFixed(6)},${maxLat.toFixed(6)},${maxLng.toFixed(6)},${minLat.toFixed(6)}`;
}

function calculateServerHaversineKm(
  aLat: number,
  aLng: number,
  bLat: number,
  bLng: number
): number {
  const directKm = calculateDirectHaversineKm(aLat, aLng, bLat, bLng);
  return Math.max(0.1, Math.round(directKm * 1.35 * 10) / 10);
}

function calculateServerFare(distanceKm: number): number {
  const cleanKm = Math.round(Math.max(0, distanceKm) * 100) / 100;
  if (cleanKm <= 1) return 5000;
  if (cleanKm <= 1.5) return 7000;
  if (cleanKm <= 2) return 8000;
  return 8000 + Math.ceil(cleanKm - 2) * 2000;
}

function getMaxAllowedServerFare(distanceKm: number): number {
  if (
    !Number.isFinite(distanceKm) ||
    distanceKm <= 0 ||
    distanceKm > MAX_NATIONAL_DISTANCE_KM
  ) {
    return 0;
  }
  const cleanKm = Math.round(Math.max(0.1, distanceKm) * 100) / 100;
  if (cleanKm <= 1) return 5000;
  if (cleanKm <= 1.5) return 7000;
  if (cleanKm <= 2) return 8000;
  return Math.min(
    MAX_NATIONAL_FARE_RUPIAH,
    8000 + Math.ceil(cleanKm - 2) * 2000
  );
}

function isServerFareWithinCap(distanceKm: number, fareAmount: number): boolean {
  const maxAllowed = getMaxAllowedServerFare(distanceKm);
  return (
    maxAllowed > 0 &&
    Number.isFinite(fareAmount) &&
    fareAmount >= 5000 &&
    fareAmount <= maxAllowed &&
    fareAmount <= MAX_NATIONAL_FARE_RUPIAH
  );
}

function calculateServerServiceFee(distanceKm: number): number {
  const cleanKm = Math.round(Math.max(0.1, distanceKm) * 100) / 100;
  if (cleanKm <= 2) return 1000;
  if (cleanKm <= 3.5) return 2000;
  if (cleanKm <= 5.8) return 3000;
  if (cleanKm <= 14) return 5000;
  if (cleanKm <= 17) return 6000;
  if (cleanKm <= 18.6) return 7000;
  return 10000;
}

async function startServer() {
  const app = express();

  // Instant Cloud Run health check endpoints (no DB dependency)
  app.get('/health', (_req, res) => {
    res.status(200).type('text/plain').send('OK');
  });
  app.head('/health', (_req, res) => {
    res.status(200).end();
  });
  app.head('/', (_req, res) => {
    res.status(200).end();
  });
  app.get('/', (req, res, next) => {
    const accept = String(req.headers.accept || '');
    const ua = String(req.headers['user-agent'] || '');
    const isHealthProbe =
      ua.includes('GoogleHC') ||
      ua.includes('kube-probe') ||
      !accept.includes('text/html');
    if (isHealthProbe) {
      res.status(200).type('text/plain').send('OK');
      return;
    }
    next();
  });

  app.use(express.json({ limit: '10mb' }));

  // Admin Authentication Endpoints
  app.get('/api/admin/status', (_req, res) => {
    const envPin = getEnvAdminPin();
    const stored = readStoredAdminAuth();
    res.json({
      configured: Boolean(envPin || stored),
      envManaged: Boolean(envPin),
    });
  });

  app.post('/api/admin/claim-pin', (req, res) => {
    const envPin = getEnvAdminPin();
    if (envPin || readStoredAdminAuth()) {
      res.status(409).json({
        error: 'PIN Admin sudah terdaftar. Masukkan PIN Admin untuk masuk.',
      });
      return;
    }

    const { pin } = req.body as { pin?: unknown };
    if (!isValidPinFormat(pin)) {
      res.status(400).json({
        error: 'PIN harus berupa teks/angka minimal 4 karakter dan maksimal 32 karakter.',
      });
      return;
    }

    const cleanPin = pin.trim();
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = hashPinWithSalt(cleanPin, salt);

    writeStoredAdminAuth({
      salt,
      hash,
      updatedAt: new Date().toISOString(),
    });

    const token = createAdminToken();
    res.status(201).json({ token });
  });

  app.post('/api/admin/verify-pin', (req, res) => {
    const clientKey = getClientKey(req);
    const attempt = failedAttempts.get(clientKey);
    if (attempt && Date.now() < attempt.blockedUntil) {
      const waitSec = Math.ceil((attempt.blockedUntil - Date.now()) / 1000);
      res.status(429).json({
        error: `Terlalu banyak percobaan PIN salah. Coba lagi dalam ${waitSec} detik.`,
      });
      return;
    }

    const { pin } = req.body as { pin?: unknown };
    if (!isValidPinFormat(pin)) {
      res.status(400).json({ error: 'Format PIN tidak valid.' });
      return;
    }

    const cleanPin = pin.trim();
    const envPin = getEnvAdminPin();
    const stored = readStoredAdminAuth();

    let isMatch = false;
    if (envPin) {
      isMatch = constantTimeStringEqual(cleanPin, envPin);
    } else if (stored) {
      const computed = hashPinWithSalt(cleanPin, stored.salt);
      isMatch = constantTimeHexEqual(computed, stored.hash);
    } else {
      res.status(400).json({
        error: 'PIN Admin belum diatur. Silakan atur PIN Admin terlebih dahulu.',
      });
      return;
    }

    if (!isMatch) {
      const prevCount = attempt ? attempt.count : 0;
      const nextCount = prevCount + 1;
      failedAttempts.set(clientKey, {
        count: nextCount,
        blockedUntil: nextCount >= 5 ? Date.now() + 60 * 1000 : 0,
      });
      res.status(401).json({ error: 'PIN Admin salah. Anda tidak memiliki akses.' });
      return;
    }

    failedAttempts.delete(clientKey);
    const token = createAdminToken();
    res.json({ token });
  });

  app.post('/api/admin/change-pin', requireAdminAuth, (req, res) => {
    const envPin = getEnvAdminPin();
    if (envPin) {
      res.status(400).json({
        error:
          'PIN saat ini dikunci oleh konfigurasi ADMIN_PIN di Secrets server. Ubah melalui panel Secrets atau hapus ADMIN_PIN untuk mengganti langsung dari aplikasi.',
      });
      return;
    }

    const { currentPin, newPin } = req.body as {
      currentPin?: unknown;
      newPin?: unknown;
    };

    if (!isValidPinFormat(currentPin) || !isValidPinFormat(newPin)) {
      res.status(400).json({
        error: 'PIN lama dan PIN baru harus 4–32 karakter.',
      });
      return;
    }

    const stored = readStoredAdminAuth();
    if (!stored) {
      res.status(400).json({ error: 'Konfigurasi PIN belum tersedia.' });
      return;
    }

    const computed = hashPinWithSalt(currentPin.trim(), stored.salt);
    if (!constantTimeHexEqual(computed, stored.hash)) {
      res.status(401).json({ error: 'PIN lama tidak sesuai.' });
      return;
    }

    const nextSalt = crypto.randomBytes(16).toString('hex');
    const nextHash = hashPinWithSalt(newPin.trim(), nextSalt);
    writeStoredAdminAuth({
      salt: nextSalt,
      hash: nextHash,
      updatedAt: new Date().toISOString(),
    });

    const oldToken = verifyBearerSession(req);
    if (oldToken) {
      activeSessions.delete(oldToken);
    }
    const nextToken = createAdminToken();
    res.json({ token: nextToken });
  });

  app.post('/api/admin/logout', (req, res) => {
    const token = verifyBearerSession(req);
    if (token) {
      activeSessions.delete(token);
    }
    res.json({ ok: true });
  });

  // Append-Only SHA-256 Hash-Chain Share Link Ledger (Immutable Log)
  app.get('/api/share-links', (_req, res) => {
    const blocks = readShareLedger();
    const chainValid = verifyLedgerIntegrity(blocks);
    res.json({
      chainValid,
      blocks: blocks.map((b) => ({
        index: b.index,
        linkId: b.linkId,
        createdAt: b.createdAt,
        mode: b.mode,
        previousHash: b.previousHash,
        blockHash: b.blockHash,
        sigPreview: b.signature.slice(0, 16),
      })),
    });
  });

  app.post('/api/share-links', (_req, res) => {
    const blocks = readShareLedger();
    if (!verifyLedgerIntegrity(blocks)) {
      res.status(500).json({
        error: 'Integritas log hash-chain terdeteksi tidak konsisten.',
      });
      return;
    }

    const index = blocks.length;
    const previousHash =
      index === 0 ? GENESIS_HASH : blocks[index - 1].blockHash;
    const linkId = `MJ-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const createdAt = new Date().toISOString();
    const mode = 'PUBLIC_ONLY' as const;

    const signature = computeBlockSignature(
      index,
      linkId,
      createdAt,
      mode,
      previousHash
    );
    const blockHash = computeBlockHash(
      index,
      linkId,
      createdAt,
      mode,
      previousHash,
      signature
    );

    const newBlock: ShareBlock = {
      index,
      linkId,
      createdAt,
      mode,
      previousHash,
      signature,
      blockHash,
    };

    const nextBlocks = [...blocks, newBlock];
    writeShareLedger(nextBlocks);

    res.status(201).json({
      block: {
        index: newBlock.index,
        linkId: newBlock.linkId,
        createdAt: newBlock.createdAt,
        mode: newBlock.mode,
        previousHash: newBlock.previousHash,
        blockHash: newBlock.blockHash,
      },
      tokenHash: newBlock.blockHash,
      signature: newBlock.signature,
    });
  });

  app.get('/api/share-links/verify', (req, res) => {
    const id = typeof req.query.id === 'string' ? req.query.id.trim() : '';
    const h = typeof req.query.h === 'string' ? req.query.h.trim() : '';
    const sig = typeof req.query.sig === 'string' ? req.query.sig.trim() : '';

    if (!id || !h || !sig) {
      res.status(400).json({
        valid: false,
        reason: 'Parameter verifikasi link publik tidak lengkap atau telah dimodifikasi.',
      });
      return;
    }

    const blocks = readShareLedger();
    if (!verifyLedgerIntegrity(blocks)) {
      res.status(403).json({
        valid: false,
        reason: 'Integritas rantai hash log tidak valid.',
      });
      return;
    }

    const found = blocks.find((b) => b.linkId === id);
    if (!found) {
      res.status(404).json({
        valid: false,
        reason: 'Link publik tidak terdaftar di dalam log SHA-256 resmi.',
      });
      return;
    }

    const hashMatches = constantTimeHexEqual(h, found.blockHash);
    const sigMatches = constantTimeHexEqual(sig, found.signature);

    if (!hashMatches || !sigMatches) {
      res.status(403).json({
        valid: false,
        reason:
          'Peringatan Keamanan: Hash SHA-256 atau tanda tangan link tidak cocok (link telah diubah/dimanipulasi).',
      });
      return;
    }

    res.json({
      valid: true,
      mode: found.mode,
      index: found.index,
      linkId: found.linkId,
      blockHash: found.blockHash,
      createdAt: found.createdAt,
    });
  });

  // Server-side Reverse Geocoding: OpenStreetMap Nominatim (default) or Google Geocoding REST API (only when provider=google)
  app.get('/api/maps/reverse-geocode', async (req, res) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    const provider = String(req.query.provider || '').trim().toLowerCase();

    if (!isWithinIndonesia(lat, lng)) {
      res.status(400).json({
        error: OUT_OF_RANGE_MESSAGE,
        outOfRange: true,
      });
      return;
    }

    const fallbackLabel = `Lokasi GPS (${lat.toFixed(5)}, ${lng.toFixed(5)})`;
    let googleQuotaExceeded = false;

    if (provider === 'google') {
      const apiKey = getServerGoogleMapsKey();
      if (apiKey) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5500);
        try {
          const gUrl = new URL('https://maps.googleapis.com/maps/api/geocode/json');
          gUrl.searchParams.set('latlng', `${lat},${lng}`);
          gUrl.searchParams.set('language', 'id');
          gUrl.searchParams.set('region', 'id');
          gUrl.searchParams.set('key', apiKey);

          const gRes = await fetch(gUrl.toString(), { signal: controller.signal });
          if (gRes.status === 429) {
            googleQuotaExceeded = true;
          } else if (gRes.ok) {
            const gData = (await gRes.json()) as {
              status?: string;
              results?: Array<{
                formatted_address?: string;
                types?: string[];
                address_components?: Array<{
                  short_name?: string;
                  types?: string[];
                }>;
              }>;
            };
            if (gData.status === 'OVER_QUERY_LIMIT') {
              googleQuotaExceeded = true;
            } else if (
              gData.status === 'OK' &&
              Array.isArray(gData.results) &&
              gData.results.length > 0
            ) {
              const preferred =
                gData.results.find((r) => {
                  const types = r.types || [];
                  return (
                    !types.includes('plus_code') &&
                    (types.includes('street_address') ||
                      types.includes('premise') ||
                      types.includes('subpremise') ||
                      types.includes('establishment') ||
                      types.includes('point_of_interest') ||
                      types.includes('route'))
                  );
                }) ||
                gData.results.find((r) => !(r.types || []).includes('plus_code')) ||
                gData.results[0];

              const countryComp = preferred?.address_components?.find((c) =>
                (c.types || []).includes('country')
              );
              if (
                countryComp?.short_name &&
                countryComp.short_name.toUpperCase() !== 'ID'
              ) {
                res.status(400).json({
                  error: OUT_OF_RANGE_MESSAGE,
                  outOfRange: true,
                });
                return;
              }

              const formatted = preferred?.formatted_address?.trim();
              if (formatted) {
                res.json({
                  address: formatted,
                  source: 'google_geocoding',
                });
                return;
              }
            }
          }
        } catch {
          // Graceful fallback to OpenStreetMap Nominatim below
        } finally {
          clearTimeout(timer);
        }
      }
    }

    try {
      const nomUrl = new URL('https://nominatim.openstreetmap.org/reverse');
      nomUrl.searchParams.set('format', 'json');
      nomUrl.searchParams.set('lat', String(lat));
      nomUrl.searchParams.set('lon', String(lng));
      nomUrl.searchParams.set('accept-language', 'id');

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const nomRes = await fetch(nomUrl.toString(), {
          signal: controller.signal,
          headers: {
            'User-Agent': 'MubaJekApp/1.0 (https://mubajek.id)',
          },
        });
        if (nomRes.ok) {
          const nomData = (await nomRes.json()) as {
            display_name?: string;
            address?: { country_code?: string };
          };
          const cc = nomData.address?.country_code?.toLowerCase();
          if (cc && cc !== 'id') {
            res.status(400).json({
              error: OUT_OF_RANGE_MESSAGE,
              outOfRange: true,
            });
            return;
          }
          if (nomData.display_name && nomData.display_name.trim()) {
            res.json({
              address: nomData.display_name.trim(),
              source: 'openstreetmap_nominatim',
              ...(googleQuotaExceeded ? { quotaExceeded: true } : {}),
            });
            return;
          }
        }
      } finally {
        clearTimeout(timer);
      }

      res.json({
        address: fallbackLabel,
        fallbackLabel,
        ...(googleQuotaExceeded ? { quotaExceeded: true } : {}),
      });
    } catch {
      res.json({
        address: fallbackLabel,
        fallbackLabel,
        ...(googleQuotaExceeded ? { quotaExceeded: true } : {}),
      });
    }
  });

  // Server-side Forward Place Search via free OpenStreetMap Nominatim (Seluruh Indonesia + viewbox 50 KM dari HP user)
  app.post('/api/maps/search-places', async (req, res) => {
    const body = (req.body || {}) as {
      query?: unknown;
      cityName?: unknown;
      biasLat?: unknown;
      biasLng?: unknown;
    };

    const rawQuery = typeof body.query === 'string' ? body.query.trim() : '';
    const cityName = typeof body.cityName === 'string' ? body.cityName.trim() : '';
    const biasLat = Number(body.biasLat);
    const biasLng = Number(body.biasLng);
    const hasBias = isWithinIndonesia(biasLat, biasLng);

    if (rawQuery.length < 2) {
      res.json({ places: [] });
      return;
    }

    const searchQuery =
      !hasBias &&
      cityName &&
      !rawQuery.toLowerCase().includes(cityName.toLowerCase()) &&
      rawQuery.split(/\s+/).length <= 3
        ? `${rawQuery}, ${cityName}, Indonesia`
        : rawQuery.toLowerCase().includes('indonesia')
          ? rawQuery
          : `${rawQuery}, Indonesia`;

    try {
      const nomUrl = new URL('https://nominatim.openstreetmap.org/search');
      nomUrl.searchParams.set('format', 'json');
      nomUrl.searchParams.set('limit', '10');
      nomUrl.searchParams.set('countrycodes', 'id');
      nomUrl.searchParams.set('accept-language', 'id');
      nomUrl.searchParams.set('q', searchQuery);
      if (hasBias) {
        nomUrl.searchParams.set('viewbox', build50KmViewbox(biasLat, biasLng));
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5500);
      try {
        const nomRes = await fetch(nomUrl.toString(), {
          signal: controller.signal,
          headers: {
            'User-Agent': 'MubaJekApp/1.0 (https://mubajek.id)',
          },
        });
        if (nomRes.ok) {
          const rows = (await nomRes.json()) as Array<{
            place_id?: number | string;
            lat?: string;
            lon?: string;
            display_name?: string;
            name?: string;
          }>;
          const mapped = (rows || [])
            .map((r) => {
              const lat = Number(r.lat);
              const lng = Number(r.lon);
              if (!isWithinIndonesia(lat, lng)) return null;
              const fullAddress = (r.display_name || r.name || searchQuery).trim();
              const shortName = (r.name || fullAddress.split(',')[0] || fullAddress).trim();
              const distFromUserKm = hasBias
                ? calculateDirectHaversineKm(biasLat, biasLng, lat, lng)
                : 0;
              return {
                placeId: r.place_id ? String(r.place_id) : '',
                name: shortName,
                address: fullAddress,
                lat,
                lng,
                distFromUserKm,
              };
            })
            .filter((item): item is NonNullable<typeof item> => item !== null)
            .sort((a, b) => (hasBias ? a.distFromUserKm - b.distFromUserKm : 0))
            .slice(0, 6)
            .map(({ distFromUserKm: _d, ...rest }) => rest);
          res.json({ places: mapped });
          return;
        }
      } finally {
        clearTimeout(timer);
      }

      res.json({ places: [] });
    } catch {
      res.status(500).json({ error: 'Gagal mencari lokasi di OpenStreetMap Nominatim.', places: [] });
    }
  });

  // Server-side Forward Address Resolution: OpenStreetMap Nominatim (default) or Google Places + Geocoding (only when provider=google)
  app.post('/api/maps/resolve-address', async (req, res) => {
    const body = (req.body || {}) as {
      address?: unknown;
      cityName?: unknown;
      biasLat?: unknown;
      biasLng?: unknown;
      provider?: unknown;
    };

    const rawAddress = typeof body.address === 'string' ? body.address.trim() : '';
    const cityName = typeof body.cityName === 'string' ? body.cityName.trim() : '';
    const biasLat = Number(body.biasLat);
    const biasLng = Number(body.biasLng);
    const hasBias = isWithinIndonesia(biasLat, biasLng);
    const provider =
      typeof body.provider === 'string'
        ? body.provider.trim().toLowerCase()
        : 'osm';

    if (!rawAddress) {
      res.status(400).json({ found: false, error: 'Alamat kosong.' });
      return;
    }

    // Direct coordinate string support e.g. "-2.8886, 103.8414" — reject outside Indonesia
    const coordMatch = rawAddress.match(
      /^(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)$/
    );
    if (coordMatch) {
      const lat = Number(coordMatch[1]);
      const lng = Number(coordMatch[2]);
      if (isWithinIndonesia(lat, lng)) {
        res.json({
          found: true,
          address: rawAddress,
          lat,
          lng,
          source: 'coordinates',
        });
        return;
      }
      res.status(400).json({
        found: false,
        outOfRange: true,
        error: OUT_OF_RANGE_MESSAGE,
      });
      return;
    }

    let googleQuotaExceeded = false;

    if (provider === 'google') {
      const apiKey = getServerGoogleMapsKey();
      if (apiKey) {
        const placesQuery =
          cityName && !rawAddress.toLowerCase().includes(cityName.toLowerCase())
            ? `${rawAddress}, ${cityName}, Indonesia`
            : rawAddress;

        // 1. Try Google Places API (New) Text Search (ideal for resto/food/merchant + street address queries)
        {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 5500);
          try {
            const placesBody: Record<string, unknown> = {
              textQuery: placesQuery,
              languageCode: 'id',
              regionCode: 'ID',
              maxResultCount: 3,
            };
            if (hasBias) {
              placesBody.locationBias = {
                circle: {
                  center: { latitude: biasLat, longitude: biasLng },
                  radius: 50000.0,
                },
              };
            }
            const pRes = await fetch(
              'https://places.googleapis.com/v1/places:searchText',
              {
                method: 'POST',
                signal: controller.signal,
                headers: {
                  'Content-Type': 'application/json',
                  'X-Goog-Api-Key': apiKey,
                  'X-Goog-FieldMask':
                    'places.displayName,places.formattedAddress,places.location',
                },
                body: JSON.stringify(placesBody),
              }
            );
            if (pRes.status === 429) {
              googleQuotaExceeded = true;
            } else if (pRes.ok) {
              const pData = (await pRes.json()) as {
                places?: Array<{
                  displayName?: { text?: string };
                  formattedAddress?: string;
                  location?: { latitude?: number; longitude?: number };
                }>;
              };
              const validHit = (pData.places || []).find((p) => {
                const lat = Number(p.location?.latitude);
                const lng = Number(p.location?.longitude);
                return isWithinIndonesia(lat, lng);
              });
              if (validHit?.location) {
                const lat = Number(validHit.location.latitude);
                const lng = Number(validHit.location.longitude);
                const name = validHit.displayName?.text?.trim() || '';
                const addr = validHit.formattedAddress?.trim() || '';
                const combinedAddress =
                  name && addr
                    ? addr.toLowerCase().includes(name.toLowerCase())
                      ? addr
                      : `${name}, ${addr}`
                    : addr || name || rawAddress;
                res.json({
                  found: true,
                  address: combinedAddress,
                  lat,
                  lng,
                  source: 'google_places',
                });
                return;
              }
            }
          } catch {
            // Fall through to Google Geocoding REST API
          } finally {
            clearTimeout(timer);
          }
        }

        // 2. Try Google Geocoding REST API (street addresses & house numbers)
        {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 5500);
          try {
            const gUrl = new URL(
              'https://maps.googleapis.com/maps/api/geocode/json'
            );
            gUrl.searchParams.set('address', rawAddress);
            gUrl.searchParams.set('components', 'country:ID');
            gUrl.searchParams.set('language', 'id');
            gUrl.searchParams.set('region', 'id');
            gUrl.searchParams.set('key', apiKey);
            const gRes = await fetch(gUrl.toString(), {
              signal: controller.signal,
            });
            if (gRes.status === 429) {
              googleQuotaExceeded = true;
            } else if (gRes.ok) {
              const gData = (await gRes.json()) as {
                status?: string;
                results?: Array<{
                  formatted_address?: string;
                  geometry?: { location?: { lat?: number; lng?: number } };
                }>;
              };
              if (gData.status === 'OVER_QUERY_LIMIT') {
                googleQuotaExceeded = true;
              } else if (
                gData.status === 'OK' &&
                Array.isArray(gData.results) &&
                gData.results.length > 0
              ) {
                const validHit = gData.results.find((r) => {
                  const lat = Number(r.geometry?.location?.lat);
                  const lng = Number(r.geometry?.location?.lng);
                  return isWithinIndonesia(lat, lng);
                });
                if (validHit?.geometry?.location) {
                  const lat = Number(validHit.geometry.location.lat);
                  const lng = Number(validHit.geometry.location.lng);
                  res.json({
                    found: true,
                    address: (validHit.formatted_address || rawAddress).trim(),
                    lat,
                    lng,
                    source: 'google_geocoding',
                  });
                  return;
                }
              }
            }
          } catch {
            // Graceful fallback to Nominatim below
          } finally {
            clearTimeout(timer);
          }
        }
      }
    }

    const tryNominatim = async (
      q: string
    ): Promise<{ address: string; lat: number; lng: number } | null> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5500);
      try {
        const nomUrl = new URL('https://nominatim.openstreetmap.org/search');
        nomUrl.searchParams.set('format', 'json');
        nomUrl.searchParams.set('limit', '8');
        nomUrl.searchParams.set('countrycodes', 'id');
        nomUrl.searchParams.set('accept-language', 'id');
        nomUrl.searchParams.set('q', q);
        if (hasBias) {
          nomUrl.searchParams.set('viewbox', build50KmViewbox(biasLat, biasLng));
        }
        const nomRes = await fetch(nomUrl.toString(), {
          signal: controller.signal,
          headers: {
            'User-Agent': 'MubaJekApp/1.0 (https://mubajek.id)',
          },
        });
        if (!nomRes.ok) return null;
        const rows = (await nomRes.json()) as Array<{
          lat?: string;
          lon?: string;
          display_name?: string;
        }>;
        const validIndonesiaHits = (rows || [])
          .map((hit) => {
            const lat = Number(hit?.lat);
            const lng = Number(hit?.lon);
            if (!isWithinIndonesia(lat, lng)) return null;
            return {
              address: hit?.display_name || q,
              lat,
              lng,
              distKm: hasBias
                ? calculateDirectHaversineKm(biasLat, biasLng, lat, lng)
                : 0,
            };
          })
          .filter((item): item is NonNullable<typeof item> => item !== null)
          .sort((a, b) => (hasBias ? a.distKm - b.distKm : 0));

        if (validIndonesiaHits.length > 0) {
          const best = validIndonesiaHits[0];
          return {
            address: best.address,
            lat: best.lat,
            lng: best.lng,
          };
        }
        return null;
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
      }
    };

    const simplifyIndonesianAddress = (text: string): string => {
      return text
        .replace(/\b(rt|rw|no|blok|gg|gang|rumah|kost|toko|warung|kios|depan|samping|dekat|seberang)\b\.?\s*[a-z0-9/-]*/gi, ' ')
        .replace(/\s+/g, ' ')
        .replace(/^[\s,.-]+|[\s,.-]+$/g, '')
        .trim();
    };

    const rawWithIndonesia = rawAddress.toLowerCase().includes('indonesia')
      ? rawAddress
      : `${rawAddress}, Indonesia`;
    const cityScopedQuery =
      cityName && !rawAddress.toLowerCase().includes(cityName.toLowerCase())
        ? `${rawAddress}, ${cityName}, Indonesia`
        : rawWithIndonesia;

    const primaryQuery = hasBias
      ? rawWithIndonesia
      : cityName
        ? cityScopedQuery
        : rawWithIndonesia;

    try {
      const nomDirect = await tryNominatim(primaryQuery);
      if (nomDirect) {
        res.json({
          found: true,
          address: nomDirect.address,
          lat: nomDirect.lat,
          lng: nomDirect.lng,
          source: 'openstreetmap_nominatim',
          ...(googleQuotaExceeded ? { quotaExceeded: true } : {}),
        });
        return;
      }

      if (primaryQuery !== rawWithIndonesia) {
        const nomRaw = await tryNominatim(rawWithIndonesia);
        if (nomRaw) {
          res.json({
            found: true,
            address: nomRaw.address,
            lat: nomRaw.lat,
            lng: nomRaw.lng,
            source: 'openstreetmap_nominatim',
            ...(googleQuotaExceeded ? { quotaExceeded: true } : {}),
          });
          return;
        }
      }

      const simplified = simplifyIndonesianAddress(rawAddress);
      if (simplified && simplified.toLowerCase() !== rawAddress.toLowerCase()) {
        const simplifiedQuery = hasBias
          ? `${simplified}, Indonesia`
          : cityName && !simplified.toLowerCase().includes(cityName.toLowerCase())
            ? `${simplified}, ${cityName}, Indonesia`
            : `${simplified}, Indonesia`;
        const nomSimplified = await tryNominatim(simplifiedQuery);
        if (nomSimplified) {
          res.json({
            found: true,
            address: nomSimplified.address,
            lat: nomSimplified.lat,
            lng: nomSimplified.lng,
            source: 'openstreetmap_nominatim',
            ...(googleQuotaExceeded ? { quotaExceeded: true } : {}),
          });
          return;
        }
      }

      res.json({
        found: false,
        ...(googleQuotaExceeded ? { quotaExceeded: true } : {}),
      });
    } catch {
      res
        .status(500)
        .json({ found: false, error: 'Gagal mencari koordinat di peta.' });
    }
  });

  // Server-side Automatic Route Distance Measurement (OpenStreetMap OSRM + Haversine fallback, Pengaman Nasional Indonesia)
  app.post('/api/maps/measure-distance', async (req, res) => {
    const body = (req.body || {}) as {
      pickupLat?: unknown;
      pickupLng?: unknown;
      destLat?: unknown;
      destLng?: unknown;
    };

    const pickupLat = Number(body.pickupLat);
    const pickupLng = Number(body.pickupLng);
    const destLat = Number(body.destLat);
    const destLng = Number(body.destLng);

    if (
      !Number.isFinite(pickupLat) ||
      !Number.isFinite(pickupLng) ||
      !Number.isFinite(destLat) ||
      !Number.isFinite(destLng) ||
      pickupLat < -90 ||
      pickupLat > 90 ||
      pickupLng < -180 ||
      pickupLng > 180 ||
      destLat < -90 ||
      destLat > 90 ||
      destLng < -180 ||
      destLng > 180
    ) {
      res.status(400).json({ error: 'Koordinat titik jemput dan tujuan tidak valid.' });
      return;
    }

    if (!isWithinIndonesia(pickupLat, pickupLng) || !isWithinIndonesia(destLat, destLng)) {
      res.json({
        outOfRange: true,
        reason: OUT_OF_RANGE_MESSAGE,
        distanceKm: null,
        durationSeconds: null,
        measurementSource: 'haversine_gps',
      });
      return;
    }

    let distanceKm = calculateServerHaversineKm(
      pickupLat,
      pickupLng,
      destLat,
      destLng
    );
    let durationSeconds: number | null = null;
    let measurementSource: 'osrm_openstreetmap' | 'haversine_gps' =
      'haversine_gps';

    try {
      const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${pickupLng},${pickupLat};${destLng},${destLat}?overview=false`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5500);
      try {
        const osrmRes = await fetch(osrmUrl, {
          signal: controller.signal,
          headers: {
            'User-Agent': 'MubaJekApp/1.0 (https://mubajek.id)',
          },
        });
        if (osrmRes.ok) {
          const osrmData = (await osrmRes.json()) as {
            code?: string;
            routes?: Array<{ distance?: number; duration?: number }>;
          };
          const meters = osrmData.routes?.[0]?.distance;
          const rawDuration = osrmData.routes?.[0]?.duration;
          if (
            osrmData.code === 'Ok' &&
            typeof meters === 'number' &&
            Number.isFinite(meters) &&
            meters > 0
          ) {
            distanceKm = Math.max(
              0.1,
              Math.round((meters / 1000) * 10) / 10
            );
            durationSeconds =
              typeof rawDuration === 'number' && Number.isFinite(rawDuration) && rawDuration >= 0
                ? Math.round(rawDuration)
                : null;
            measurementSource = 'osrm_openstreetmap';
          }
        }
      } finally {
        clearTimeout(timer);
      }
    } catch {
      // Fallback to Haversine GPS distance cleanly if OSRM is unreachable or times out
    }

    if (
      distanceKm > MAX_NATIONAL_DISTANCE_KM ||
      (durationSeconds !== null && durationSeconds > MAX_NATIONAL_DURATION_SECONDS)
    ) {
      res.json({
        outOfRange: true,
        reason: OUT_OF_RANGE_MESSAGE,
        distanceKm,
        durationSeconds,
        measurementSource,
      });
      return;
    }

    const fareAmount = calculateServerFare(distanceKm);
    if (!isServerFareWithinCap(distanceKm, fareAmount)) {
      res.status(400).json({
        outOfRange: true,
        fareError: true,
        reason: 'Hitungan ongkos melebihi batas maksimal jarak.',
        distanceKm,
        durationSeconds,
        measurementSource,
      });
      return;
    }

    const serviceFeeAmount = calculateServerServiceFee(distanceKm);
    const distanceProof = crypto
      .createHmac('sha256', SHARE_SECRET)
      .update(
        `${pickupLat.toFixed(5)}|${pickupLng.toFixed(5)}|${destLat.toFixed(5)}|${destLng.toFixed(5)}|${distanceKm}|${fareAmount}|${serviceFeeAmount}`
      )
      .digest('hex')
      .slice(0, 32);

    res.json({
      outOfRange: false,
      distanceKm,
      durationSeconds,
      measurementSource,
      fareAmount,
      serviceFeeAmount,
      distanceProof,
    });
  });

  // Strict Digit-by-Digit DANA & REK. BRI Photo Verification using Server-Side Gemini Vision
  app.post('/api/payments/verify-proof', async (req, res) => {
    const body = (req.body || {}) as {
      imageBase64DataUrl?: unknown;
      paymentMethod?: unknown;
      expectedAmount?: unknown;
      expectedAdminName?: unknown;
      expectedDanaNumber?: unknown;
      expectedBriBankName?: unknown;
      expectedBriAccountNumber?: unknown;
    };

    const rawDataUrl =
      typeof body.imageBase64DataUrl === 'string'
        ? body.imageBase64DataUrl.trim()
        : '';
    const paymentMethod =
      body.paymentMethod === 'QRIS DANA' ||
      body.paymentMethod === 'NO. DANA' ||
      body.paymentMethod === 'REK. BRI'
        ? body.paymentMethod
        : null;
    const expectedAmount = Number(body.expectedAmount);
    const expectedAdminName =
      typeof body.expectedAdminName === 'string' && body.expectedAdminName.trim()
        ? body.expectedAdminName.trim()
        : 'FERRY PADLI';
    const expectedDanaNumber =
      typeof body.expectedDanaNumber === 'string' && body.expectedDanaNumber.trim()
        ? body.expectedDanaNumber.trim()
        : '083801600285';
    const expectedBriBankName =
      typeof body.expectedBriBankName === 'string' && body.expectedBriBankName.trim()
        ? body.expectedBriBankName.trim()
        : 'BRI';
    const expectedBriAccountNumber =
      typeof body.expectedBriAccountNumber === 'string' &&
      body.expectedBriAccountNumber.trim()
        ? body.expectedBriAccountNumber.trim()
        : '016401161749503';

    const methodRejectionMessage =
      paymentMethod === 'REK. BRI'
        ? BRI_REJECTION_MESSAGE
        : DANA_REJECTION_MESSAGE;

    if (
      !paymentMethod ||
      !Number.isFinite(expectedAmount) ||
      expectedAmount < 0
    ) {
      res.status(400).json({
        valid: false,
        errorCode: 'BAD_VERIFICATION_REQUEST',
        message: methodRejectionMessage,
        mismatchDetails:
          'Parameter metode pembayaran atau nominal biaya layanan tidak valid.',
      });
      return;
    }

    const dataUrlMatch = rawDataUrl.match(
      /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\r\n]+)$/i
    );
    if (!dataUrlMatch) {
      res.status(422).json({
        valid: false,
        errorCode: 'INVALID_PAYMENT_PROOF',
        message: methodRejectionMessage,
        mismatchDetails:
          'Format foto bukti pembayaran harus JPG, PNG, atau WebP (foto struk kasir atau screenshot HP).',
      });
      return;
    }

    const mimeType =
      dataUrlMatch[1].toLowerCase() === 'image/jpg'
        ? 'image/jpeg'
        : dataUrlMatch[1].toLowerCase();
    const base64Data = dataUrlMatch[2].replace(/\s+/g, '');

    if (base64Data.length < 120) {
      res.status(422).json({
        valid: false,
        errorCode: 'INVALID_PAYMENT_PROOF',
        message: methodRejectionMessage,
        mismatchDetails: 'File foto bukti pembayaran terlalu kecil atau rusak.',
      });
      return;
    }

    const geminiKey = (process.env.GEMINI_API_KEY || '').trim();
    if (!geminiKey) {
      res.status(503).json({
        valid: false,
        errorCode: 'GEMINI_KEY_UNAVAILABLE',
        message: methodRejectionMessage,
        mismatchDetails:
          'Layanan verifikasi foto otomatis server belum aktif. Tombol pembayaran tetap terkunci.',
      });
      return;
    }

    const proofHash = crypto
      .createHash('sha256')
      .update(rawDataUrl)
      .digest('hex');

    const ai = new GoogleGenAI({ apiKey: geminiKey });
    try {
      const serverNowMs = Date.now();
      const serverWibNow = getZonedDateTimeParts(serverNowMs, 'Asia/Jakarta');

      const inspectionPrompt = [
        'Anda adalah auditor forensik bukti pembayaran transfer & struk kasir Indonesia yang SANGAT KETAT dan ZERO-TOLERANCE.',
        'Customer DIIZINKAN mengunggah: (1) FOTO KERTAS STRUK ASLI DARI KASIR / STRUK MESIN EDC / ATM / BRILink / Indomaret / Alfamart / Counter, ATAU (2) SCREENSHOT ASLI DARI HP.',
        'Customer DIIZINKAN melakukan TRANSFER dari SEMUA e-wallet (DANA, OVO, GOPAY, LINKAJA, KASPRO, ShopeePay, dan e-wallet lainnya) maupun SEMUA BANK (BRI, BNI, BCA, MANDIRI, BSI, SUMSEL BABEL, BTPN, SINARMAS, dan bank lainnya).',
        'TOLAK KERAS (Wajib tandai boolean true pada field pelanggaran jika ditemukan):',
        '- Foto nota tulis tangan / catatan tulis tangan / kwitansi tulisan tangan / foto di atas kertas tulis tangan -> isHandwrittenOrPaperNote = true.',
        '- Foto nota/struk/gambar hasil editan / rekayasa / tempelan teks / font tidak wajar / bekas hapus / blur tempelan di angka atau tanggal atau jam -> isEditedOrManipulated = true.',
        '- Foto mengandung pornografi, ketelanjangan, konten seksual/dewasa -> isPornographicOrExplicit = true.',
        '- Gambar hanya kartu/poster QRIS kosong tanpa transaksi selesai -> isRawQrPosterOnly = true.',
        'TUGAS VERIFIKASI NOMOR TUJUAN (ANGKA DEMI ANGKA):',
        '- Transkripsikan ANGKA-DEMI-ANGKA nomor tujuan (Nomor DANA tujuan atau Nomor Rekening BRI tujuan) SECARA LITERAL PERSIS seperti tertulis di gambar.',
        '- ATURAN ANTI-KOREKSI: JANGAN pernah mengoreksi, melengkapi, menebak, atau mengubah 1 angka pun! Jika di foto tertulis "083801600286" atau "08380160028" atau "016401161749504", tulis PERSIS angka itu apa adanya!',
        `Tujuan yang dipilih customer: ${paymentMethod}.`,
        paymentMethod === 'REK. BRI'
          ? `Nomor Rekening BRI Admin yang wajib cocok 100%: "${expectedBriAccountNumber}" (Bank ${expectedBriBankName}, a.n. ${expectedAdminName}).`
          : `Nomor DANA Admin yang wajib cocok 100%: "${expectedDanaNumber}" (a.n. ${expectedAdminName}).`,
        'TUGAS VERIFIKASI TANGGAL, BULAN, TAHUN, DAN JAM TRANSAKSI:',
        `- Waktu server Indonesia (WIB) saat ini: ${pad2(serverWibNow.day)}-${pad2(serverWibNow.month)}-${serverWibNow.year} ${pad2(serverWibNow.hour)}:${pad2(serverWibNow.minute)} WIB.`,
        '- Baca TANGGAL, BULAN, TAHUN, dan JAM (24 jam) yang tertera pada struk/screenshot SECARA LITERAL (misal jika 2-digit tahun "26" jadikan 2026; jika format AM/PM konversikan akurat ke 0..23 jam). JANGAN menebak atau menyamakan dengan hari ini jika gambar menampilkan tanggal/jam yang berbeda atau tidak terlihat!',
        '- Jika tanggal/bulan/tahun atau jam tidak terlihat/terpotong/kabur, set hasClearDateTime = false.',
        'Jika tertera Nomor Transaksi / ID Transaksi / No. Referensi / No. Resi pada bukti, salin apa adanya ke detectedTransactionIdVerbatim.',
      ].join('\n');

      const aiResponse = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType,
                data: base64Data,
              },
            },
            {
              text: inspectionPrompt,
            },
          ],
        },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              proofFormatType: {
                type: Type.STRING,
                description:
                  'Salah satu dari: CASHIER_OR_EDC_RECEIPT, MOBILE_SCREENSHOT, HANDWRITTEN_NOTE, EDITED_IMAGE, NSFW_PORN, RAW_QR_POSTER, OTHER_INVALID.',
              },
              isCompletedPaymentProof: {
                type: Type.BOOLEAN,
                description:
                  'True HANYA jika gambar adalah struk kasir/mesin EDC/ATM/BRILink cetak asli atau screenshot HP bukti transfer yang benar-benar sudah selesai/berhasil.',
              },
              isRawQrPosterOnly: {
                type: Type.BOOLEAN,
                description:
                  'True jika gambar hanya berupa kartu/kode QRIS tanpa transaksi selesai.',
              },
              isHandwrittenOrPaperNote: {
                type: Type.BOOLEAN,
                description:
                  'True jika foto berupa nota tulis tangan, catatan pulpen/spidol/pensil, atau foto di atas kertas tulis tangan.',
              },
              isEditedOrManipulated: {
                type: Type.BOOLEAN,
                description:
                  'True jika nota/struk/gambar/screenshot terindikasi diedit, ditempel angka/teks baru, font berbeda, atau dimanipulasi.',
              },
              isPornographicOrExplicit: {
                type: Type.BOOLEAN,
                description:
                  'True jika foto mengandung unsur pornografi, ketelanjangan, atau konten seksual/dewasa.',
              },
              hasClearDateTime: {
                type: Type.BOOLEAN,
                description:
                  'True HANYA jika tanggal, bulan, tahun, dan jam:menit transaksi tercetak/terlihat jelas pada bukti pembayaran.',
              },
              receiptYear: {
                type: Type.INTEGER,
                description:
                  'Tahun transaksi 4 digit (misal 2026) persis dari gambar; 0 jika tidak terbaca.',
              },
              receiptMonth: {
                type: Type.INTEGER,
                description:
                  'Bulan transaksi angka 1..12 persis dari gambar; 0 jika tidak terbaca.',
              },
              receiptDay: {
                type: Type.INTEGER,
                description:
                  'Tanggal/hari transaksi angka 1..31 persis dari gambar; 0 jika tidak terbaca.',
              },
              receiptHour: {
                type: Type.INTEGER,
                description:
                  'Jam transaksi 0..23 persis dari gambar (konversi AM/PM jika ada); -1 jika tidak terbaca.',
              },
              receiptMinute: {
                type: Type.INTEGER,
                description:
                  'Menit transaksi 0..59 persis dari gambar; -1 jika tidak terbaca.',
              },
              receiptTimezoneTag: {
                type: Type.STRING,
                description:
                  'Label zona waktu pada bukti jika tertulis (WIB, WITA, WIT, atau string kosong).',
              },
              receiptDateTimeVerbatim: {
                type: Type.STRING,
                description:
                  'Teks lengkap tanggal dan jam persis seperti yang tertulis pada gambar.',
              },
              statusTextVerbatim: {
                type: Type.STRING,
                description: 'Teks status transaksi persis seperti di gambar.',
              },
              senderChannelVerbatim: {
                type: Type.STRING,
                description:
                  'Aplikasi e-wallet, bank pengirim, atau kasir/mesin EDC pengirim persis seperti di gambar (misal DANA, OVO, GoPay, LinkAja, KasPro, BRI, BNI, BCA, Mandiri, BSI, Sumsel Babel, BTPN, Sinarmas, Indomaret, Alfamart, BRILink).',
              },
              destinationBankOrWalletVerbatim: {
                type: Type.STRING,
                description:
                  'Nama bank/dompet digital TUJUAN penerima persis seperti di gambar (misal DANA, BRI).',
              },
              recipientNameVerbatim: {
                type: Type.STRING,
                description:
                  'Nama penerima jika tertera di gambar, persis huruf demi huruf (kosongkan jika struk kasir tidak mencantumkan nama).',
              },
              recipientAccountOrPhoneVerbatim: {
                type: Type.STRING,
                description:
                  'HANYA nomor DANA tujuan atau nomor rekening tujuan penerima persis digit demi digit tanpa koreksi (kosongkan jika tidak terbaca).',
              },
              detectedTransactionIdVerbatim: {
                type: Type.STRING,
                description:
                  'Nomor transaksi, ID referensi, atau nomor resi jika tertera di gambar (kosongkan jika tidak ada).',
              },
              amountRupiah: {
                type: Type.INTEGER,
                description:
                  'Nominal pembayaran utama dalam rupiah (angka bulat tanpa titik/koma, 0 jika tidak terbaca).',
              },
              reasonSummary: {
                type: Type.STRING,
                description: 'Ringkasan singkat isi gambar dalam bahasa Indonesia.',
              },
            },
            required: [
              'proofFormatType',
              'isCompletedPaymentProof',
              'isRawQrPosterOnly',
              'isHandwrittenOrPaperNote',
              'isEditedOrManipulated',
              'isPornographicOrExplicit',
              'hasClearDateTime',
              'receiptYear',
              'receiptMonth',
              'receiptDay',
              'receiptHour',
              'receiptMinute',
              'receiptTimezoneTag',
              'receiptDateTimeVerbatim',
              'statusTextVerbatim',
              'senderChannelVerbatim',
              'destinationBankOrWalletVerbatim',
              'recipientNameVerbatim',
              'recipientAccountOrPhoneVerbatim',
              'detectedTransactionIdVerbatim',
              'amountRupiah',
              'reasonSummary',
            ],
          },
        },
      });

      const finishReason = aiResponse.candidates?.[0]?.finishReason;
      const blockReason = aiResponse.promptFeedback?.blockReason;
      if (finishReason === 'SAFETY' || blockReason) {
        res.status(422).json({
          valid: false,
          errorCode: 'NSFW_OR_UNSAFE_CONTENT',
          rejectionCode: 'NSFW_PORN_REJECTED',
          message:
            '× BUKTI DITOLAK: Foto mengandung konten tidak pantas/porno atau melanggar aturan keamanan. Sistem tombol pembayaran tetap terkunci dengan sangat ketat.',
          mismatchDetails:
            'Upload foto porno/terlarang ditolak otomatis oleh sistem. Gunakan foto struk kasir/EDC atau screenshot pembayaran resmi yang sah.',
          proofHash,
        });
        return;
      }

      const rawJson = (aiResponse.text ?? '').trim();
      if (!rawJson) {
        res.status(502).json({
          valid: false,
          errorCode: 'EMPTY_AI_VERIFICATION',
          rejectionCode: 'UNREADABLE_PROOF',
          message: methodRejectionMessage,
          mismatchDetails: 'Sistem verifikasi tidak menerima hasil pembacaan foto.',
        });
        return;
      }

      const extracted = JSON.parse(rawJson) as {
        proofFormatType: string;
        isCompletedPaymentProof: boolean;
        isRawQrPosterOnly: boolean;
        isHandwrittenOrPaperNote: boolean;
        isEditedOrManipulated: boolean;
        isPornographicOrExplicit: boolean;
        hasClearDateTime: boolean;
        receiptYear: number;
        receiptMonth: number;
        receiptDay: number;
        receiptHour: number;
        receiptMinute: number;
        receiptTimezoneTag: string;
        receiptDateTimeVerbatim: string;
        statusTextVerbatim: string;
        senderChannelVerbatim: string;
        destinationBankOrWalletVerbatim: string;
        recipientNameVerbatim: string;
        recipientAccountOrPhoneVerbatim: string;
        detectedTransactionIdVerbatim: string;
        amountRupiah: number;
        reasonSummary: string;
      };

      const mismatches: string[] = [];
      const expectedDanaDigits = digitsOnly(expectedDanaNumber);
      const expectedBriDigits = digitsOnly(expectedBriAccountNumber);
      const detectedAccountDigits = digitsOnly(
        extracted.recipientAccountOrPhoneVerbatim || ''
      );
      const destChannelNorm = normalizeStrictText(
        extracted.destinationBankOrWalletVerbatim || ''
      );
      const formatUpper = normalizeStrictText(extracted.proofFormatType || '');

      let activeRejectionMessage = methodRejectionMessage;
      let rejectionCode = 'INVALID_PAYMENT_PROOF';

      // 1. Strict NSFW / Pornography Check
      if (extracted.isPornographicOrExplicit || formatUpper === 'NSFW_PORN') {
        rejectionCode = 'NSFW_PORN_REJECTED';
        activeRejectionMessage =
          '× BUKTI DITOLAK: Foto mengandung konten porno / tidak senonoh. Pembayaran ditolak dan tombol tetap terkunci dengan sangat ketat.';
        mismatches.push(
          'Sistem melarang keras upload gambar pornografi/tidak pantas.'
        );
      }

      // 2. Strict Handwritten / Paper Note Check
      if (
        extracted.isHandwrittenOrPaperNote ||
        formatUpper === 'HANDWRITTEN_NOTE'
      ) {
        rejectionCode = 'HANDWRITTEN_NOTE_REJECTED';
        if (mismatches.length === 0) {
          activeRejectionMessage =
            '× BUKTI DITOLAK: Dilarang upload foto nota tulis tangan atau foto di atas kertas tulis tangan. Gunakan struk kasir/mesin EDC atau screenshot HP asli.';
        }
        mismatches.push(
          'Nota tulis tangan atau kertas tulisan tangan tidak diterima sebagai bukti pembayaran.'
        );
      }

      // 3. Strict Edited / Tampered Image Check
      if (
        extracted.isEditedOrManipulated ||
        formatUpper === 'EDITED_IMAGE'
      ) {
        rejectionCode = 'EDITED_PROOF_REJECTED';
        if (mismatches.length === 0) {
          activeRejectionMessage =
            '× BUKTI DITOLAK: Foto nota, struk, atau gambar terdeteksi hasil editan/rekayasa. Data tidak valid dan tombol pembayaran tetap terkunci dengan sangat ketat.';
        }
        mismatches.push(
          'Foto struk/screenshot terindikasi diedit atau dimanipulasi.'
        );
      }

      // 4. Strict Digit-by-Digit Destination Account Check (DANA 083801600285 / REK. BRI)
      if (paymentMethod === 'REK. BRI') {
        if (
          !matchesExactBriAccountNumber(detectedAccountDigits, expectedBriDigits)
        ) {
          if (mismatches.length === 0) {
            activeRejectionMessage = BRI_REJECTION_MESSAGE;
            rejectionCode = 'WRONG_BRI_NUMBER';
          }
          mismatches.push(
            `Nomor rekening tujuan terbaca "${
              extracted.recipientAccountOrPhoneVerbatim || 'tidak terbaca'
            }", wajib persis ${expectedBriAccountNumber}.`
          );
        } else if (
          destChannelNorm &&
          /(BCA|BNI|MANDIRI|BSI|SUMSEL|BTPN|SINARMAS|CIMB|PERMATA|DANAMON|BTN|DANA|OVO|GOPAY|LINKAJA|KASPRO)/.test(
            destChannelNorm
          ) &&
          !destChannelNorm.includes('BRI')
        ) {
          if (mismatches.length === 0) {
            activeRejectionMessage = BRI_REJECTION_MESSAGE;
            rejectionCode = 'WRONG_BRI_BANK';
          }
          mismatches.push(
            `Rekening bank tujuan terbaca "${extracted.destinationBankOrWalletVerbatim}", bukan ${expectedBriBankName}.`
          );
        }
      } else {
        if (
          !matchesExactDanaNumber(
            detectedAccountDigits,
            expectedDanaDigits,
            destChannelNorm
          )
        ) {
          if (mismatches.length === 0) {
            activeRejectionMessage = DANA_REJECTION_MESSAGE;
            rejectionCode = 'WRONG_DANA_NUMBER';
          }
          mismatches.push(
            `Nomor DANA tujuan terbaca "${
              extracted.recipientAccountOrPhoneVerbatim || 'tidak terbaca'
            }", wajib persis ${expectedDanaNumber}.`
          );
        }
      }

      // 5. Strict Date (Day, Month, Year MUST equal today) & Time (Max 20 minutes late) Check
      const tzResolved = resolveIndonesiaTimeZone(
        extracted.receiptTimezoneTag || ''
      );
      const currentNow = getZonedDateTimeParts(serverNowMs, tzResolved.iana);
      const rYear = Number(extracted.receiptYear);
      const rMonth = Number(extracted.receiptMonth);
      const rDay = Number(extracted.receiptDay);
      const rHour = Number(extracted.receiptHour);
      const rMinute = Number(extracted.receiptMinute);

      const datePartsValid =
        extracted.hasClearDateTime &&
        Number.isInteger(rYear) &&
        rYear >= 2024 &&
        Number.isInteger(rMonth) &&
        rMonth >= 1 &&
        rMonth <= 12 &&
        Number.isInteger(rDay) &&
        rDay >= 1 &&
        rDay <= 31 &&
        Number.isInteger(rHour) &&
        rHour >= 0 &&
        rHour <= 23 &&
        Number.isInteger(rMinute) &&
        rMinute >= 0 &&
        rMinute <= 59;

      if (!datePartsValid) {
        if (mismatches.length === 0) {
          rejectionCode = 'MISSING_DATE_TIME';
          activeRejectionMessage =
            '× BUKTI DITOLAK: Tanggal, bulan, tahun, atau jam transaksi tidak terbaca pada foto. Data tidak valid dan tombol pembayaran tetap terkunci dengan sangat ketat.';
        }
        mismatches.push(
          'Bukti wajib menampilkan tanggal hari ini (tanggal/bulan/tahun) dan jam transaksi dengan jelas.'
        );
      } else {
        const sameCalendarDate =
          rYear === currentNow.year &&
          rMonth === currentNow.month &&
          rDay === currentNow.day;

        if (!sameCalendarDate) {
          if (mismatches.length === 0) {
            rejectionCode = 'WRONG_DATE';
            activeRejectionMessage =
              '× BUKTI DITOLAK: Tanggal, bulan, atau tahun pada bukti tidak sama dengan hari ini/waktu terkini. Bukti kedaluarsa ditolak otomatis dan tombol tetap terkunci dengan sangat ketat.';
          }
          mismatches.push(
            `Tanggal pada bukti terbaca ${pad2(rDay)}/${pad2(rMonth)}/${rYear}, sedangkan hari ini adalah ${pad2(currentNow.day)}/${pad2(currentNow.month)}/${currentNow.year}.`
          );
        } else {
          const nowTotalMins = currentNow.hour * 60 + currentNow.minute;
          const receiptTotalMins = rHour * 60 + rMinute;
          const diffMinutes = nowTotalMins - receiptTotalMins;

          if (diffMinutes > 20) {
            if (mismatches.length === 0) {
              rejectionCode = 'EXPIRED_OVER_20_MINUTES';
              activeRejectionMessage =
                '× BUKTI KEDALUARSA: Jam transaksi di bukti foto sudah lewat lebih dari 20 menit dari waktu sekarang. Data tidak valid dan tombol pembayaran tetap terkunci dengan sangat ketat.';
            }
            mismatches.push(
              `Jam pada bukti ${pad2(rHour)}:${pad2(rMinute)} ${tzResolved.tag} sudah lewat ${diffMinutes} menit dari jam sekarang ${pad2(currentNow.hour)}:${pad2(currentNow.minute)} ${tzResolved.tag} (maksimal telat 20 menit).`
            );
          } else if (diffMinutes < -2) {
            if (mismatches.length === 0) {
              rejectionCode = 'FUTURE_TIMESTAMP_INVALID';
              activeRejectionMessage =
                '× BUKTI DITOLAK: Jam pada bukti foto tidak sesuai dengan waktu terkini saat ini. Data tidak valid dan tombol tetap terkunci dengan sangat ketat.';
            }
            mismatches.push(
              `Jam pada bukti (${pad2(rHour)}:${pad2(rMinute)} ${tzResolved.tag}) mendahului jam sekarang (${pad2(currentNow.hour)}:${pad2(currentNow.minute)} ${tzResolved.tag}).`
            );
          }
        }
      }

      // 6. Proof Completion & Raw QR Poster Check
      if (!extracted.isCompletedPaymentProof || extracted.isRawQrPosterOnly) {
        if (mismatches.length === 0) {
          rejectionCode = extracted.isRawQrPosterOnly
            ? 'RAW_QR_POSTER'
            : 'NOT_COMPLETED_PROOF';
        }
        mismatches.push(
          extracted.isRawQrPosterOnly
            ? 'Gambar hanya berupa kartu QR kosong, bukan foto struk/screenshot transaksi berhasil.'
            : 'Gambar bukan bukti pembayaran transaksi berhasil (wajib struk kasir/EDC atau screenshot HP resmi).'
        );
      }

      const statusUpper = normalizeStrictText(extracted.statusTextVerbatim || '');
      if (
        /(GAGAL|FAILED|PENDING|MENUNGGU|BATAL|CANCEL|EXPIRED|KADALUARSA|DITOLAK)/.test(
          statusUpper
        )
      ) {
        if (mismatches.length === 0) {
          rejectionCode = 'FAILED_STATUS';
        }
        mismatches.push(
          `Status transaksi tidak valid (${extracted.statusTextVerbatim || 'tidak berhasil'}).`
        );
      }

      const receiptTimestampText =
        extracted.receiptDateTimeVerbatim?.trim() ||
        (datePartsValid
          ? `${pad2(rDay)}/${pad2(rMonth)}/${rYear} ${pad2(rHour)}:${pad2(rMinute)} ${tzResolved.tag}`
          : 'tidak terbaca');

      if (mismatches.length > 0) {
        res.status(422).json({
          valid: false,
          errorCode: 'INVALID_PAYMENT_PROOF',
          rejectionCode,
          receiptTimestampText,
          message: activeRejectionMessage,
          mismatchDetails: mismatches.join(' '),
          proofHash,
          extracted,
        });
        return;
      }

      const shortHash = proofHash.slice(0, 16);
      const paymentProofStatus = `verified-strict-${shortHash}`;
      const verificationToken = signVerifiedProofToken({
        proofHash,
        paymentMethod,
        expectedAmount,
        receiptYear: rYear,
        receiptMonth: rMonth,
        receiptDay: rDay,
        receiptHour: rHour,
        receiptMinute: rMinute,
        tzTag: tzResolved.tag,
      });

      res.json({
        valid: true,
        proofHash,
        verificationToken,
        paymentProofStatus,
        receiptTimestampText,
        verifiedServerAt: new Date(serverNowMs).toISOString(),
        detectedTransactionId: (extracted.detectedTransactionIdVerbatim || '').trim(),
        extracted,
      });
    } catch (err) {
      const detail =
        err instanceof Error ? err.message : 'Gagal menghubungi layanan verifikasi.';
      res.status(502).json({
        valid: false,
        errorCode: 'GEMINI_VERIFICATION_FAILED',
        rejectionCode: 'SERVER_VERIFICATION_ERROR',
        message: methodRejectionMessage,
        mismatchDetails: `Verifikasi bukti pembayaran gagal diproses (${detail}). Tombol pembayaran tetap terkunci.`,
      });
    }
  });

  // Re-verify freshness window (same date & <= 20 min late) right before unlocking "saya sudah bayar"
  app.post('/api/payments/confirm-verified-proof', (req, res) => {
    const body = (req.body || {}) as {
      verificationToken?: unknown;
      proofHash?: unknown;
      paymentMethod?: unknown;
      expectedAmount?: unknown;
    };

    const token =
      typeof body.verificationToken === 'string' ? body.verificationToken.trim() : '';
    const parsed = token ? verifySignedProofToken(token) : null;

    if (
      !parsed ||
      parsed.proofHash !== body.proofHash ||
      parsed.paymentMethod !== body.paymentMethod ||
      parsed.expectedAmount !== Number(body.expectedAmount)
    ) {
      res.status(422).json({
        valid: false,
        rejectionCode: 'INVALID_VERIFICATION_TOKEN',
        message:
          '× Sesi verifikasi foto tidak valid. Silakan upload ulang foto bukti pembayaran terbaru.',
      });
      return;
    }

    const tzResolved = resolveIndonesiaTimeZone(parsed.tzTag);
    const nowParts = getZonedDateTimeParts(Date.now(), tzResolved.iana);
    const sameDate =
      parsed.receiptYear === nowParts.year &&
      parsed.receiptMonth === nowParts.month &&
      parsed.receiptDay === nowParts.day;
    const diffMinutes =
      nowParts.hour * 60 +
      nowParts.minute -
      (parsed.receiptHour * 60 + parsed.receiptMinute);

    if (!sameDate || diffMinutes > 20 || diffMinutes < -2) {
      res.status(422).json({
        valid: false,
        rejectionCode: 'EXPIRED_OVER_20_MINUTES',
        message:
          '× BUKTI KEDALUARSA: Waktu transaksi di bukti foto sudah lewat lebih dari 20 menit atau sudah berganti hari. Silakan lakukan pembayaran baru dan upload bukti terkini.',
        mismatchDetails: `Bukti jam ${pad2(parsed.receiptHour)}:${pad2(parsed.receiptMinute)} ${tzResolved.tag} vs waktu sekarang ${pad2(nowParts.hour)}:${pad2(nowParts.minute)} ${tzResolved.tag}.`,
      });
      return;
    }

    res.json({
      valid: true,
      verifiedServerAt: new Date().toISOString(),
      receiptTimestampText: `${pad2(parsed.receiptDay)}/${pad2(parsed.receiptMonth)}/${parsed.receiptYear} ${pad2(parsed.receiptHour)}:${pad2(parsed.receiptMinute)} ${tzResolved.tag}`,
    });
  });

  // Server-Side Admin-Only "GO ORDER" PIN Verification (Zero plaintext PIN in client bundle)
  app.post('/api/driver/verify-go-order-pin', (req, res) => {
    const clientKey = `go_order:${getClientKey(req)}`;
    const attempt = failedAttempts.get(clientKey);
    if (attempt && Date.now() < attempt.blockedUntil) {
      const waitSec = Math.ceil((attempt.blockedUntil - Date.now()) / 1000);
      res.status(429).json({
        ok: false,
        error: `Terlalu banyak percobaan PIN salah. Coba lagi dalam ${waitSec} detik.`,
      });
      return;
    }

    const body = (req.body || {}) as {
      pin?: unknown;
      driverUid?: unknown;
    };

    if (!isValidPinFormat(body.pin)) {
      res.status(400).json({
        ok: false,
        error: 'Masukkan PIN password Admin yang valid.',
      });
      return;
    }

    const cleanPin = body.pin.trim();
    const envGoOrderPin = getEnvGoOrderPin();
    let isMatch = false;
    if (envGoOrderPin) {
      isMatch = constantTimeStringEqual(cleanPin, envGoOrderPin);
    } else {
      const computed = hashPinWithSalt(cleanPin, GO_ORDER_PIN_SALT);
      isMatch = constantTimeHexEqual(computed, GO_ORDER_PIN_HASH);
    }

    if (!isMatch) {
      const prevCount = attempt ? attempt.count : 0;
      const nextCount = prevCount + 1;
      failedAttempts.set(clientKey, {
        count: nextCount,
        blockedUntil: nextCount >= 5 ? Date.now() + 60 * 1000 : 0,
      });
      res.status(401).json({
        ok: false,
        error: 'PIN Admin GO ORDER salah. Fitur ini khusus untuk Admin MUBA.JEK.',
      });
      return;
    }

    failedAttempts.delete(clientKey);
    const cleanUid =
      typeof body.driverUid === 'string' && body.driverUid.trim()
        ? body.driverUid.trim().replace(/[^a-zA-Z0-9_\-]/g, '').slice(0, 128)
        : 'admin_driver';
    const activatedAt = new Date().toISOString();
    const goOrderProofSig = crypto
      .createHmac('sha256', SHARE_SECRET)
      .update(`go_order_admin|${cleanUid}|${activatedAt}`)
      .digest('hex');

    res.json({
      ok: true,
      activatedAt,
      goOrderProofSig,
    });
  });

  // Starter-Tier Stateless OCR & Vision Verification for Driver Mitra Paket Hemat Payment Proof (No Admin SDK / No IAM)
  app.post('/api/driver/verify-package-proof', async (req, res) => {
    const body = (req.body || {}) as {
      imageBase64DataUrl?: unknown;
      packageId?: unknown;
      paymentMethod?: unknown;
      expectedAdminName?: unknown;
      expectedDanaNumber?: unknown;
      expectedBriBankName?: unknown;
      expectedBriAccountNumber?: unknown;
      clientOcr?: {
        succeeded?: unknown;
        rawText?: unknown;
        confidence?: unknown;
        extractedDates?: Array<{ year?: unknown; month?: unknown; day?: unknown }>;
        extractedAccountNumbers?: unknown[];
      } | null;
    };

    const packageMetaMap: Record<
      'paket_mini' | 'paket_hemat' | 'paket_juara',
      { title: string; price: number; durationMs: number; durationLabel: string }
    > = {
      paket_mini: {
        title: 'Paket MINI',
        price: 10000,
        durationMs: 24 * 60 * 60 * 1000,
        durationLabel: '24 jam',
      },
      paket_hemat: {
        title: 'Paket HEMAT',
        price: 20000,
        durationMs: 7 * 24 * 60 * 60 * 1000,
        durationLabel: '7 hari',
      },
      paket_juara: {
        title: 'Paket JUARA',
        price: 50000,
        durationMs: 30 * 24 * 60 * 60 * 1000,
        durationLabel: '30 Hari',
      },
    };

    const packageId =
      body.packageId === 'paket_mini' ||
      body.packageId === 'paket_hemat' ||
      body.packageId === 'paket_juara'
        ? body.packageId
        : null;
    const paymentMethod =
      body.paymentMethod === 'NO. DANA' || body.paymentMethod === 'REK. BRI'
        ? body.paymentMethod
        : null;
    const rawDataUrl =
      typeof body.imageBase64DataUrl === 'string'
        ? body.imageBase64DataUrl.trim()
        : '';

    const expectedAdminName =
      typeof body.expectedAdminName === 'string' ? body.expectedAdminName.trim() : '';
    const expectedDanaNumber =
      typeof body.expectedDanaNumber === 'string' ? body.expectedDanaNumber.trim() : '';
    const expectedBriBankName =
      typeof body.expectedBriBankName === 'string' && body.expectedBriBankName.trim()
        ? body.expectedBriBankName.trim()
        : 'BRI';
    const expectedBriAccountNumber =
      typeof body.expectedBriAccountNumber === 'string'
        ? body.expectedBriAccountNumber.trim()
        : '';

    const methodRejectionMessage =
      paymentMethod === 'REK. BRI'
        ? BRI_REJECTION_MESSAGE
        : DANA_REJECTION_MESSAGE;

    if (!packageId || !paymentMethod) {
      res.status(400).json({
        valid: false,
        errorCode: 'BAD_PACKAGE_PROOF_REQUEST',
        message: methodRejectionMessage,
        mismatchDetails:
          'Pilih paket Mitra (Paket MINI / HEMAT / JUARA) dan tujuan transfer (NO. DANA / REK. BRI).',
      });
      return;
    }

    if (
      (paymentMethod === 'NO. DANA' && !digitsOnly(expectedDanaNumber)) ||
      (paymentMethod === 'REK. BRI' && !digitsOnly(expectedBriAccountNumber))
    ) {
      res.status(400).json({
        valid: false,
        errorCode: 'MISSING_APP_ADMIN_ACCOUNT',
        message: methodRejectionMessage,
        mismatchDetails:
          'Nomor DANA / Rekening BRI Admin pada aplikasi belum tersedia.',
      });
      return;
    }

    const pkgMeta = packageMetaMap[packageId];

    const dataUrlMatch = rawDataUrl.match(
      /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\r\n]+)$/i
    );
    if (!dataUrlMatch) {
      res.status(422).json({
        valid: false,
        errorCode: 'INVALID_PAYMENT_PROOF',
        message: methodRejectionMessage,
        mismatchDetails:
          'Format foto bukti pembayaran harus JPG, PNG, atau WebP (struk kasir/EDC/ATM atau screenshot HP).',
      });
      return;
    }

    const mimeType =
      dataUrlMatch[1].toLowerCase() === 'image/jpg'
        ? 'image/jpeg'
        : dataUrlMatch[1].toLowerCase();
    const base64Data = dataUrlMatch[2].replace(/\s+/g, '');

    if (base64Data.length < 120) {
      res.status(422).json({
        valid: false,
        errorCode: 'INVALID_PAYMENT_PROOF',
        message: methodRejectionMessage,
        mismatchDetails: 'File foto bukti pembayaran terlalu kecil atau rusak.',
      });
      return;
    }

    const geminiKey = (process.env.GEMINI_API_KEY || '').trim();
    if (!geminiKey) {
      res.status(503).json({
        valid: false,
        errorCode: 'GEMINI_KEY_UNAVAILABLE',
        message: methodRejectionMessage,
        mismatchDetails:
          'Layanan verifikasi foto otomatis server belum aktif. Tombol terkunci sistem tetap terkunci.',
      });
      return;
    }

    const proofHash = crypto
      .createHash('sha256')
      .update(rawDataUrl)
      .digest('hex');

    const ai = new GoogleGenAI({
      apiKey: geminiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    try {
      const serverNowMs = Date.now();
      const inspectionPrompt = [
        'Anda adalah auditor forensik bukti pembayaran di Indonesia.',
        'Foto dapat berupa: (1) FOTO KERTAS STRUK CETAK ASLI kasir / mesin EDC / ATM / BRILink / Indomaret / Alfamart / Counter, ATAU (2) SCREENSHOT ASLI HP bukti transfer berhasil.',
        'Nominal pembayaran bebas.',
        'TOLAK KERAS (Wajib set true pada field pelanggaran jika terlihat):',
        '- Nota tulis tangan / kertas catatan pulpen/spidol/pensil -> isHandwrittenOrPaperNote = true.',
        '- Gambar/screenshot/nota hasil editan, tempelan teks/angka, font tidak wajar, atau rekayasa -> isEditedOrManipulated = true.',
        '- Konten pornografi, ketelanjangan, atau seksual -> isPornographicOrExplicit = true.',
        '- Hanya poster QRIS/kartu rekening kosong tanpa transaksi selesai -> isRawQrPosterOnly = true.',
        'TUGAS TRANSKRIPSI LITERAL BUTA (TANPA MENEBAK / TANPA KOREKSI):',
        '- Baca dan salin ANGKA-DEMI-ANGKA Nomor Tujuan / Rekening Tujuan / Nomor HP DANA Tujuan / BRIVA Tujuan persis seperti yang tertulis pada foto ke recipientAccountOrPhoneVerbatim. JANGAN mengambil nomor pengirim atau nomor referensi/ID transaksi.',
        '- JANGAN mengoreksi atau melengkapi digit yang terpotong/kabur/disensor.',
        '- Salin nama bank/dompet tujuan (contoh: DANA, BRI, BRIVA, Bank BRI) ke destinationBankOrWalletVerbatim.',
        '- Salin nama penerima persis seperti tertulis di foto ke recipientNameVerbatim.',
        '- Baca TANGGAL, BULAN, dan TAHUN transaksi SECARA LITERAL dari foto ke receiptDay, receiptMonth, receiptYear (jika tahun 2 digit seperti "26" ubah ke 2026). JANGAN menebak jika foto menampilkan tanggal lain atau tidak terbaca.',
        '- Jika tanggal/bulan/tahun tidak terlihat atau terpotong/kabur, set hasClearDate = false.',
        '- Salin Nomor Transaksi / Referensi / Resi ke detectedTransactionIdVerbatim jika ada.',
      ].join('\n');

      const aiResponse = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType,
                data: base64Data,
              },
            },
            {
              text: inspectionPrompt,
            },
          ],
        },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              proofFormatType: {
                type: Type.STRING,
                description:
                  'CASHIER_OR_EDC_RECEIPT, MOBILE_SCREENSHOT, HANDWRITTEN_NOTE, EDITED_IMAGE, NSFW_PORN, RAW_QR_POSTER, atau OTHER_INVALID.',
              },
              isCompletedPaymentProof: {
                type: Type.BOOLEAN,
              },
              isRawQrPosterOnly: {
                type: Type.BOOLEAN,
              },
              isHandwrittenOrPaperNote: {
                type: Type.BOOLEAN,
              },
              isEditedOrManipulated: {
                type: Type.BOOLEAN,
              },
              isPornographicOrExplicit: {
                type: Type.BOOLEAN,
              },
              hasClearDate: {
                type: Type.BOOLEAN,
                description:
                  'True HANYA jika tanggal, bulan, dan tahun transaksi tercetak/terlihat jelas.',
              },
              receiptYear: {
                type: Type.INTEGER,
              },
              receiptMonth: {
                type: Type.INTEGER,
              },
              receiptDay: {
                type: Type.INTEGER,
              },
              receiptHour: {
                type: Type.INTEGER,
              },
              receiptMinute: {
                type: Type.INTEGER,
              },
              receiptTimezoneTag: {
                type: Type.STRING,
              },
              receiptDateTimeVerbatim: {
                type: Type.STRING,
              },
              statusTextVerbatim: {
                type: Type.STRING,
              },
              destinationBankOrWalletVerbatim: {
                type: Type.STRING,
              },
              recipientNameVerbatim: {
                type: Type.STRING,
              },
              recipientAccountOrPhoneVerbatim: {
                type: Type.STRING,
              },
              detectedTransactionIdVerbatim: {
                type: Type.STRING,
              },
              amountRupiah: {
                type: Type.INTEGER,
              },
              reasonSummary: {
                type: Type.STRING,
              },
            },
            required: [
              'proofFormatType',
              'isCompletedPaymentProof',
              'isRawQrPosterOnly',
              'isHandwrittenOrPaperNote',
              'isEditedOrManipulated',
              'isPornographicOrExplicit',
              'hasClearDate',
              'receiptYear',
              'receiptMonth',
              'receiptDay',
              'receiptHour',
              'receiptMinute',
              'receiptTimezoneTag',
              'receiptDateTimeVerbatim',
              'statusTextVerbatim',
              'destinationBankOrWalletVerbatim',
              'recipientNameVerbatim',
              'recipientAccountOrPhoneVerbatim',
              'detectedTransactionIdVerbatim',
              'amountRupiah',
              'reasonSummary',
            ],
          },
        },
      });

      const finishReason = aiResponse.candidates?.[0]?.finishReason;
      const blockReason = aiResponse.promptFeedback?.blockReason;
      if (finishReason === 'SAFETY' || blockReason) {
        res.status(422).json({
          valid: false,
          errorCode: 'NSFW_OR_UNSAFE_CONTENT',
          rejectionCode: 'NSFW_PORN_REJECTED',
          message:
            '× BUKTI DITOLAK: Foto mengandung konten tidak pantas/porno. Tombol terkunci sistem tetap terkunci.',
          mismatchDetails:
            'Upload foto terlarang ditolak otomatis oleh sistem. Gunakan bukti transfer resmi yang sah.',
          proofHash,
        });
        return;
      }

      const rawJson = (aiResponse.text ?? '').trim();
      if (!rawJson) {
        res.status(502).json({
          valid: false,
          errorCode: 'EMPTY_AI_VERIFICATION',
          rejectionCode: 'UNREADABLE_PROOF',
          message: methodRejectionMessage,
          mismatchDetails: 'Sistem verifikasi tidak menerima hasil pembacaan foto.',
        });
        return;
      }

      const extracted = JSON.parse(rawJson) as {
        proofFormatType: string;
        isCompletedPaymentProof: boolean;
        isRawQrPosterOnly: boolean;
        isHandwrittenOrPaperNote: boolean;
        isEditedOrManipulated: boolean;
        isPornographicOrExplicit: boolean;
        hasClearDate: boolean;
        receiptYear: number;
        receiptMonth: number;
        receiptDay: number;
        receiptHour: number;
        receiptMinute: number;
        receiptTimezoneTag: string;
        receiptDateTimeVerbatim: string;
        statusTextVerbatim: string;
        destinationBankOrWalletVerbatim: string;
        recipientNameVerbatim: string;
        recipientAccountOrPhoneVerbatim: string;
        detectedTransactionIdVerbatim: string;
        amountRupiah: number;
        reasonSummary: string;
      };

      const mismatches: string[] = [];
      const expectedDanaDigits = digitsOnly(expectedDanaNumber);
      const expectedBriDigits = digitsOnly(expectedBriAccountNumber);
      const detectedAccountDigits = digitsOnly(
        extracted.recipientAccountOrPhoneVerbatim || ''
      );
      const destChannelNorm = normalizeStrictText(
        extracted.destinationBankOrWalletVerbatim || ''
      );
      const recipientNameNorm = normalizeStrictText(
        extracted.recipientNameVerbatim || ''
      );
      const expectedAdminNameNorm = normalizeStrictText(expectedAdminName);
      const formatUpper = normalizeStrictText(extracted.proofFormatType || '');

      let activeRejectionMessage = methodRejectionMessage;
      let rejectionCode = 'INVALID_PAYMENT_PROOF';

      if (extracted.isPornographicOrExplicit || formatUpper === 'NSFW_PORN') {
        rejectionCode = 'NSFW_PORN_REJECTED';
        activeRejectionMessage =
          '× BUKTI DITOLAK: Foto mengandung konten tidak pantas. Tombol terkunci sistem tetap terkunci.';
        mismatches.push(
          'Sistem melarang keras upload gambar tidak senonoh.'
        );
      }

      if (
        extracted.isHandwrittenOrPaperNote ||
        formatUpper === 'HANDWRITTEN_NOTE'
      ) {
        rejectionCode = 'HANDWRITTEN_NOTE_REJECTED';
        if (mismatches.length === 0) {
          activeRejectionMessage =
            '× BUKTI DITOLAK: Nota tulis tangan tinta/pulpen tidak diterima. Gunakan foto struk kasir/EDC/ATM atau screenshot HP transfer asli.';
        }
        mismatches.push(
          'Nota tulis tangan atau kertas tulisan tangan tidak valid.'
        );
      }

      if (
        extracted.isEditedOrManipulated ||
        formatUpper === 'EDITED_IMAGE'
      ) {
        rejectionCode = 'EDITED_PROOF_REJECTED';
        if (mismatches.length === 0) {
          activeRejectionMessage =
            '× BUKTI DITOLAK: Foto nota/struk/screenshot terdeteksi hasil editan atau rekayasa. Tombol terkunci sistem tetap terkunci.';
        }
        mismatches.push('Foto bukti terindikasi diedit atau dimanipulasi.');
      }

      // Destination Account validation strictly using admin DANA / BRI numbers displayed in the app:
      const isExactAppDana = matchesExactDanaNumber(
        detectedAccountDigits,
        expectedDanaDigits,
        destChannelNorm
      );
      const isOtherSpecificBank =
        Boolean(destChannelNorm) &&
        /(BCA|BNI|MANDIRI|BSI|SUMSEL|BTPN|SINARMAS|CIMB|PERMATA|DANAMON|BTN|OVO|GOPAY|LINKAJA|KASPRO)/.test(
          destChannelNorm
        ) &&
        !destChannelNorm.includes('BRI') &&
        !destChannelNorm.includes('RAKYAT INDONESIA');
      const isExactAppBri =
        matchesExactBriAccountNumber(detectedAccountDigits, expectedBriDigits) &&
        !isOtherSpecificBank;

      let verifiedPaymentMethod: 'NO. DANA' | 'REK. BRI' = paymentMethod;

      if (paymentMethod === 'REK. BRI') {
        if (isExactAppBri) {
          verifiedPaymentMethod = 'REK. BRI';
        } else if (isExactAppDana) {
          verifiedPaymentMethod = 'NO. DANA';
        } else {
          if (mismatches.length === 0) {
            activeRejectionMessage = BRI_REJECTION_MESSAGE;
            rejectionCode =
              isOtherSpecificBank &&
              matchesExactBriAccountNumber(detectedAccountDigits, expectedBriDigits)
                ? 'WRONG_BRI_BANK'
                : 'WRONG_BRI_NUMBER';
          }
          mismatches.push(
            `Nomor rekening tujuan terbaca "${
              extracted.recipientAccountOrPhoneVerbatim || 'tidak terbaca'
            }", wajib persis rekening BRI Admin ${expectedBriAccountNumber} atau DANA Admin ${expectedDanaNumber}.`
          );
        }

        if (verifiedPaymentMethod === 'REK. BRI' && expectedAdminNameNorm) {
          const expectedTokens = expectedAdminNameNorm
            .split(' ')
            .filter((t) => t.length >= 2);
          const isMaskedOrGeneric =
            recipientNameNorm.includes('*') ||
            recipientNameNorm === 'BRI' ||
            recipientNameNorm === 'BANK BRI' ||
            recipientNameNorm === 'DANA';
          const hasAnyTokenMatch = expectedTokens.some((tok) =>
            recipientNameNorm.includes(tok)
          );
          if (
            recipientNameNorm &&
            !isMaskedOrGeneric &&
            expectedTokens.length > 0 &&
            !hasAnyTokenMatch
          ) {
            if (mismatches.length === 0) {
              activeRejectionMessage = BRI_REJECTION_MESSAGE;
              rejectionCode = 'WRONG_BRI_RECIPIENT_NAME';
            }
            mismatches.push(
              `Nama penerima REK. BRI terbaca "${extracted.recipientNameVerbatim}", wajib a.n. ${expectedAdminName}.`
            );
          }
        }
      } else {
        if (isExactAppDana) {
          verifiedPaymentMethod = 'NO. DANA';
        } else if (isExactAppBri) {
          verifiedPaymentMethod = 'REK. BRI';
        } else {
          if (mismatches.length === 0) {
            activeRejectionMessage = DANA_REJECTION_MESSAGE;
            rejectionCode = 'WRONG_DANA_NUMBER';
          }
          mismatches.push(
            `Nomor tujuan terbaca "${
              extracted.recipientAccountOrPhoneVerbatim || 'tidak terbaca'
            }", wajib persis DANA Admin ${expectedDanaNumber} atau rekening BRI Admin ${expectedBriAccountNumber}.`
          );
        }
      }

      // Same Calendar Date Check (tanggal, bulan, tahun MUST match today)
      const rawTzTag = (extracted.receiptTimezoneTag || '').trim();
      const hasExplicitTzTag = /(WIB|WITA|WIT)/i.test(rawTzTag);
      const tzResolved = resolveIndonesiaTimeZone(rawTzTag);
      const currentNow = getZonedDateTimeParts(serverNowMs, tzResolved.iana);
      const witaNow = getZonedDateTimeParts(serverNowMs, 'Asia/Makassar');
      const witNow = getZonedDateTimeParts(serverNowMs, 'Asia/Jayapura');
      const rYear = Number(extracted.receiptYear);
      const rMonth = Number(extracted.receiptMonth);
      const rDay = Number(extracted.receiptDay);
      const rHour = Number(extracted.receiptHour);
      const rMinute = Number(extracted.receiptMinute);

      const hasValidDate =
        extracted.hasClearDate &&
        Number.isInteger(rYear) &&
        rYear >= 2024 &&
        Number.isInteger(rMonth) &&
        rMonth >= 1 &&
        rMonth <= 12 &&
        Number.isInteger(rDay) &&
        rDay >= 1 &&
        rDay <= 31;

      if (!hasValidDate) {
        if (mismatches.length === 0) {
          rejectionCode = 'MISSING_DATE';
          activeRejectionMessage =
            '× BUKTI DITOLAK: Tanggal, bulan, dan tahun transaksi tidak terbaca jelas pada foto (indikasi data tidak valid/penipuan). Tombol terkunci sistem tetap terkunci.';
        }
        mismatches.push(
          'Bukti foto wajib menampilkan tanggal, bulan, dan tahun hari ini secara jelas.'
        );
      } else {
        const matchesCalendar = (parts: { year: number; month: number; day: number }) =>
          rYear === parts.year && rMonth === parts.month && rDay === parts.day;

        const sameCalendarDate = hasExplicitTzTag
          ? matchesCalendar(currentNow)
          : matchesCalendar(currentNow) ||
            matchesCalendar(witaNow) ||
            matchesCalendar(witNow);

        if (!sameCalendarDate) {
          if (mismatches.length === 0) {
            rejectionCode = 'EXPIRED_OR_WRONG_DATE';
            activeRejectionMessage =
              '× BUKTI DITOLAK (KEDALUARSA / PENIPUAN): Tanggal, bulan, atau tahun pada bukti tidak sama dengan hari ini. Tombol terkunci sistem tetap terkunci.';
          }
          mismatches.push(
            `Tanggal di bukti (${pad2(rDay)}/${pad2(rMonth)}/${rYear}) tidak sama dengan hari ini (${pad2(currentNow.day)}/${pad2(currentNow.month)}/${currentNow.year}).`
          );
        }
      }

      if (!extracted.isCompletedPaymentProof || extracted.isRawQrPosterOnly) {
        if (mismatches.length === 0) {
          rejectionCode = extracted.isRawQrPosterOnly
            ? 'RAW_QR_POSTER'
            : 'NOT_COMPLETED_PROOF';
        }
        mismatches.push(
          extracted.isRawQrPosterOnly
            ? 'Gambar hanya berupa poster/kartu QR, bukan bukti pembayaran selesai.'
            : 'Gambar bukan bukti transaksi berhasil yang sah.'
        );
      }

      const statusUpper = normalizeStrictText(extracted.statusTextVerbatim || '');
      if (
        /(GAGAL|FAILED|PENDING|MENUNGGU|BATAL|CANCEL|EXPIRED|KADALUARSA|DITOLAK)/.test(
          statusUpper
        )
      ) {
        if (mismatches.length === 0) {
          rejectionCode = 'FAILED_STATUS';
        }
        mismatches.push(
          `Status transaksi tidak berhasil (${extracted.statusTextVerbatim || 'ditolak'}).`
        );
      }

      const hasValidTime =
        Number.isInteger(rHour) &&
        rHour >= 0 &&
        rHour <= 23 &&
        Number.isInteger(rMinute) &&
        rMinute >= 0 &&
        rMinute <= 59;
      const receiptTimestampText =
        extracted.receiptDateTimeVerbatim?.trim() ||
        (hasValidDate
          ? hasValidTime
            ? `${pad2(rDay)}/${pad2(rMonth)}/${rYear} ${pad2(rHour)}:${pad2(rMinute)} ${tzResolved.tag}`
            : `${pad2(rDay)}/${pad2(rMonth)}/${rYear} ${tzResolved.tag}`
          : 'tidak terbaca');

      if (mismatches.length > 0) {
        res.status(422).json({
          valid: false,
          errorCode: 'INVALID_PAYMENT_PROOF',
          rejectionCode,
          receiptTimestampText,
          message: activeRejectionMessage,
          mismatchDetails: mismatches.join(' '),
          proofHash,
          extracted,
        });
        return;
      }

      const detectedTxId = (extracted.detectedTransactionIdVerbatim || '').trim();
      const expiresAtMs = serverNowMs + pkgMeta.durationMs;
      const purchasedAt = new Date(serverNowMs).toISOString();
      const expiresAt = new Date(expiresAtMs).toISOString();
      const shortHash = proofHash.slice(0, 16);

      res.json({
        valid: true,
        proofHash,
        packageId,
        verifiedPaymentMethod,
        verifiedAccountDigits: detectedAccountDigits,
        verifiedReceiptDate: {
          year: rYear,
          month: rMonth,
          day: rDay,
        },
        packageTitle: pkgMeta.title,
        packagePrice: pkgMeta.price,
        durationMs: pkgMeta.durationMs,
        durationLabel: pkgMeta.durationLabel,
        purchasedAt,
        expiresAt,
        expiresAtMs,
        paymentProofStatus: `verified-mitra-${shortHash}`,
        receiptTimestampText,
        verifiedServerAt: purchasedAt,
        detectedTransactionId: detectedTxId,
        successMessage: 'Selamat.! ANDA sudah resmi sebagai MITRA MUBA.JEK.',
        extracted,
      });
    } catch (err) {
      const detail =
        err instanceof Error ? err.message : 'Gagal menghubungi layanan verifikasi.';
      res.status(502).json({
        valid: false,
        errorCode: 'GEMINI_VERIFICATION_FAILED',
        rejectionCode: 'SERVER_VERIFICATION_ERROR',
        message: methodRejectionMessage,
        mismatchDetails: `Verifikasi foto gagal diproses (${detail}). Tombol terkunci sistem tetap terkunci.`,
      });
    }
  });

  const PORT = Number(process.env.PORT) || 3000;

  if (process.env.NODE_ENV === 'production') {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });

    app.listen(PORT, '0.0.0.0', () => {
      console.log(`MUBA.JEK server listening on http://0.0.0.0:${PORT}`);
    });
  } else {
    const server = app.listen(PORT, '0.0.0.0', () => {
      console.log(`MUBA.JEK server listening on http://0.0.0.0:${PORT}`);
    });

    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        ws: hmrDisabled ? false : undefined,
        hmr: hmrDisabled ? false : { server },
      },
      appType: 'spa',
    });

    if (hmrDisabled) {
      app.get('/@vite/client', async (_req, res, next) => {
        try {
          const transformed = await vite.transformRequest('/@vite/client');
          if (!transformed) {
            next();
            return;
          }
          const patchedCode = transformed.code
            .replace(
              /const transport = normalizeModuleRunnerTransport\(\(\(\) => \{[\s\S]*?\}\)\(\)\);/,
              'const transport = normalizeModuleRunnerTransport({ async connect() {}, async disconnect() {}, send() {} });'
            )
            .replace(
              'setupForwardConsoleHandler(transport, forwardConsole);',
              '/* Console forward disabled */'
            );
          res.status(200).type('application/javascript').send(patchedCode);
        } catch (err) {
          next(err);
        }
      });
    }

    app.use(vite.middlewares);
  }
}

startServer();
