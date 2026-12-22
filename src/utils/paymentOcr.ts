export interface OcrExtractedDate {
  year: number;
  month: number;
  day: number;
  rawMatch: string;
}

export interface PaymentOcrResult {
  engine: 'tesseract.js';
  succeeded: boolean;
  timedOut: boolean;
  rawText: string;
  confidence: number;
  extractedDates: OcrExtractedDate[];
  extractedAccountNumbers: string[];
  matchedTodayDate: OcrExtractedDate | null;
  matchedAdminAccountDigits: string | null;
  matchedPaymentMethod: 'NO. DANA' | 'REK. BRI' | null;
  errorMessage?: string;
}

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  januari: 1,
  january: 1,
  feb: 2,
  februari: 2,
  february: 2,
  peb: 2,
  pebruari: 2,
  mar: 3,
  maret: 3,
  march: 3,
  apr: 4,
  april: 4,
  mei: 5,
  may: 5,
  jun: 6,
  juni: 6,
  june: 6,
  jul: 7,
  juli: 7,
  july: 7,
  agu: 8,
  agt: 8,
  agus: 8,
  agustus: 8,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  okt: 10,
  oktober: 10,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  nop: 11,
  nopember: 11,
  des: 12,
  desember: 12,
  dec: 12,
  december: 12,
};

const DANA_VA_PREFIXES = ['3901', '88810', '89508', '8810', '8528', '8059', '8241'];

export function digitsOnlyOcr(raw: string): string {
  return raw.replace(/\D/g, '');
}

export function getIndonesiaCalendarPartsForOcr(
  nowMs: number,
  timeZone: string
): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(nowMs));
  const map: Record<string, number> = {};
  for (const p of parts) {
    if (p.type !== 'literal') {
      map[p.type] = Number(p.value);
    }
  }
  return {
    year: map.year,
    month: map.month,
    day: map.day,
  };
}

export function isDateMatchingIndonesiaToday(
  date: { year: number; month: number; day: number },
  nowMs: number = Date.now()
): boolean {
  const zones = ['Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura'];
  return zones.some((tz) => {
    const p = getIndonesiaCalendarPartsForOcr(nowMs, tz);
    return date.year === p.year && date.month === p.month && date.day === p.day;
  });
}

export function matchesAdminAccountDigits(
  candidateDigitsRaw: string,
  adminDanaRaw: string,
  adminBriRaw: string
): { matched: boolean; method: 'NO. DANA' | 'REK. BRI' | null } {
  const candidate = digitsOnlyOcr(candidateDigitsRaw);
  const dana = digitsOnlyOcr(adminDanaRaw);
  const bri = digitsOnlyOcr(adminBriRaw);
  if (!candidate) return { matched: false, method: null };

  if (bri && candidate === bri) {
    return { matched: true, method: 'REK. BRI' };
  }

  if (dana) {
    if (candidate === dana) return { matched: true, method: 'NO. DANA' };
    if (dana.startsWith('0') && candidate === `62${dana.slice(1)}`) {
      return { matched: true, method: 'NO. DANA' };
    }
    for (const prefix of DANA_VA_PREFIXES) {
      if (candidate === `${prefix}${dana}`) {
        return { matched: true, method: 'NO. DANA' };
      }
      if (dana.startsWith('0') && candidate === `${prefix}${dana.slice(1)}`) {
        return { matched: true, method: 'NO. DANA' };
      }
    }
  }

  return { matched: false, method: null };
}

function normalizeTwoDigitYear(yearNum: number): number {
  if (yearNum < 100) {
    return 2000 + yearNum;
  }
  return yearNum;
}

function isPlausibleDate(year: number, month: number, day: number): boolean {
  return (
    Number.isInteger(year) &&
    year >= 2024 &&
    year <= 2035 &&
    Number.isInteger(month) &&
    month >= 1 &&
    month <= 12 &&
    Number.isInteger(day) &&
    day >= 1 &&
    day <= 31
  );
}

export function parseDatesFromOcrText(rawText: string): OcrExtractedDate[] {
  const results: OcrExtractedDate[] = [];
  const seen = new Set<string>();

  const pushDate = (year: number, month: number, day: number, rawMatch: string) => {
    const normalizedYear = normalizeTwoDigitYear(year);
    if (!isPlausibleDate(normalizedYear, month, day)) return;
    const key = `${normalizedYear}-${month}-${day}`;
    if (!seen.has(key)) {
      seen.add(key);
      results.push({ year: normalizedYear, month, day, rawMatch: rawMatch.trim() });
    }
  };

  // 1. DD MMM YYYY or DD MMMM YYYY or DD MMM YY (e.g. "30 Nov 2026", "30 November 2026", "30-Nov-26")
  const dmyWordRegex =
    /\b(\d{1,2})[\s./-]+([A-Za-z]{3,12})[\s.,/'-]+(\d{2,4})\b/gi;
  let match: RegExpExecArray | null;
  while ((match = dmyWordRegex.exec(rawText)) !== null) {
    const day = Number(match[1]);
    const monthKey = match[2].toLowerCase().replace(/[^a-z]/g, '');
    const month = MONTH_MAP[monthKey];
    const year = Number(match[3]);
    if (month) {
      pushDate(year, month, day, match[0]);
    }
  }

  // 2. MMM DD, YYYY (e.g. "Nov 30, 2026")
  const mdyWordRegex =
    /\b([A-Za-z]{3,12})[\s.]+(\d{1,2})[\s,./-]+(\d{2,4})\b/gi;
  while ((match = mdyWordRegex.exec(rawText)) !== null) {
    const monthKey = match[1].toLowerCase().replace(/[^a-z]/g, '');
    const month = MONTH_MAP[monthKey];
    const day = Number(match[2]);
    const year = Number(match[3]);
    if (month) {
      pushDate(year, month, day, match[0]);
    }
  }

  // 3. YYYY-MM-DD or YYYY/MM/DD
  const ymdNumRegex = /\b(20\d{2})[/.-](\d{1,2})[/.-](\d{1,2})\b/g;
  while ((match = ymdNumRegex.exec(rawText)) !== null) {
    pushDate(Number(match[1]), Number(match[2]), Number(match[3]), match[0]);
  }

  // 4. DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY or DD/MM/YY
  const dmyNumRegex = /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})\b/g;
  while ((match = dmyNumRegex.exec(rawText)) !== null) {
    const first = Number(match[1]);
    const second = Number(match[2]);
    const third = Number(match[3]);
    if (first >= 2024) continue;
    if (second >= 1 && second <= 12) {
      pushDate(third, second, first, match[0]);
    } else if (first >= 1 && first <= 12 && second >= 1 && second <= 31) {
      pushDate(third, first, second, match[0]);
    }
  }

  return results;
}

export function parseAccountNumbersFromOcrText(rawText: string): string[] {
  const results: string[] = [];
  const seen = new Set<string>();

  // Match contiguous digit sequences allowing spaces, hyphens, dots, or leading +
  const candidateRegex = /(?:\+?\d[\d\s.\-]{6,26}\d)/g;
  let match: RegExpExecArray | null;
  while ((match = candidateRegex.exec(rawText)) !== null) {
    const rawSegment = match[0];
    // Skip obvious timestamps/dates/currency formatted like Rp 10.000
    if (/[/,:]/.test(rawSegment)) continue;
    const digits = digitsOnlyOcr(rawSegment);
    if (digits.length >= 9 && digits.length <= 22 && !seen.has(digits)) {
      seen.add(digits);
      results.push(digits);
    }
  }

  // Also check line-by-line collapsed digits for split numbers on EDC/ATM slips
  for (const line of rawText.split(/\r?\n/)) {
    const cleanLine = line.replace(/[^\d]/g, '');
    if (cleanLine.length >= 9 && cleanLine.length <= 22 && !seen.has(cleanLine)) {
      seen.add(cleanLine);
      results.push(cleanLine);
    }
  }

  return results;
}

async function createOcrPreprocessedCanvas(
  imageDataUrl: string
): Promise<HTMLCanvasElement | string> {
  if (typeof document === 'undefined') return imageDataUrl;
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const targetMinWidth = 1200;
      const scale =
        img.width < targetMinWidth
          ? Math.min(2.4, targetMinWidth / Math.max(1, img.width))
          : Math.min(1, 1800 / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(imageDataUrl);
        return;
      }
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.filter = 'grayscale(100%) contrast(135%)';
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas);
    };
    img.onerror = () => resolve(imageDataUrl);
    img.src = imageDataUrl;
  });
}

export async function runPaymentProofOcr(
  imageDataUrl: string,
  adminDanaNumber: string,
  adminBriAccountNumber: string,
  onProgress?: (pct: number) => void
): Promise<PaymentOcrResult> {
  try {
    const ocrSource = await createOcrPreprocessedCanvas(imageDataUrl);
    const tesseractMod = await import('tesseract.js');
    const recognizeFn =
      tesseractMod.recognize ??
      (tesseractMod as unknown as { default?: { recognize?: typeof tesseractMod.recognize } })
        .default?.recognize;

    if (!recognizeFn) {
      return {
        engine: 'tesseract.js',
        succeeded: false,
        timedOut: false,
        rawText: '',
        confidence: 0,
        extractedDates: [],
        extractedAccountNumbers: [],
        matchedTodayDate: null,
        matchedAdminAccountDigits: null,
        matchedPaymentMethod: null,
        errorMessage: 'Modul OCR tidak tersedia.',
      };
    }

    let timedOut = false;
    const recognizePromise = recognizeFn(ocrSource, 'eng', {
      logger: (m) => {
        if (
          onProgress &&
          m.status === 'recognizing text' &&
          typeof m.progress === 'number'
        ) {
          onProgress(Math.round(m.progress * 100));
        }
      },
    });

    const timeoutPromise = new Promise<null>((resolve) => {
      setTimeout(() => {
        timedOut = true;
        resolve(null);
      }, 16000);
    });

    const result = await Promise.race([recognizePromise, timeoutPromise]);
    if (!result) {
      return {
        engine: 'tesseract.js',
        succeeded: false,
        timedOut,
        rawText: '',
        confidence: 0,
        extractedDates: [],
        extractedAccountNumbers: [],
        matchedTodayDate: null,
        matchedAdminAccountDigits: null,
        matchedPaymentMethod: null,
        errorMessage: 'Waktu pembacaan OCR lokal habis.',
      };
    }

    const rawText = (result.data?.text || '').trim();
    const confidence = Number(result.data?.confidence || 0);
    const extractedDates = parseDatesFromOcrText(rawText);
    const extractedAccountNumbers = parseAccountNumbersFromOcrText(rawText);

    const nowMs = Date.now();
    const matchedTodayDate =
      extractedDates.find((d) => isDateMatchingIndonesiaToday(d, nowMs)) || null;

    let matchedAdminAccountDigits: string | null = null;
    let matchedPaymentMethod: 'NO. DANA' | 'REK. BRI' | null = null;
    for (const accDigits of extractedAccountNumbers) {
      const check = matchesAdminAccountDigits(
        accDigits,
        adminDanaNumber,
        adminBriAccountNumber
      );
      if (check.matched) {
        matchedAdminAccountDigits = accDigits;
        matchedPaymentMethod = check.method;
        break;
      }
    }

    return {
      engine: 'tesseract.js',
      succeeded: rawText.length >= 8,
      timedOut: false,
      rawText,
      confidence,
      extractedDates,
      extractedAccountNumbers,
      matchedTodayDate,
      matchedAdminAccountDigits,
      matchedPaymentMethod,
    };
  } catch (err) {
    return {
      engine: 'tesseract.js',
      succeeded: false,
      timedOut: false,
      rawText: '',
      confidence: 0,
      extractedDates: [],
      extractedAccountNumbers: [],
      matchedTodayDate: null,
      matchedAdminAccountDigits: null,
      matchedPaymentMethod: null,
      errorMessage:
        err instanceof Error ? err.message : 'Gagal menjalankan OCR pada gambar.',
    };
  }
}
