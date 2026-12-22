import { useMemo, useState } from 'react';
import {
  Bike,
  Check,
  CheckCircle2,
  Copy,
  Database,
  Globe,
  MessageCircle,
  Plus,
  Share2,
  ShieldAlert,
  Trash2,
  UserCheck,
} from 'lucide-react';
import {
  AdminShareLink,
  AppConfig,
  ShareLinkType,
  formatTimeWib,
} from '../types/order';
import {
  FIRESTORE_SAVE_TIMEOUT_MS,
  formatFirestoreSaveError,
  withFirestoreTimeout,
} from '../utils/firestoreWriteGuard';

interface AdminShareLinksTabProps {
  config: AppConfig;
  shareLinks: AdminShareLink[];
  isCloudAdmin: boolean;
  onSignInAdminGoogle?: () => Promise<unknown>;
  onCreateShareLink?: (payload: {
    id: string;
    linkType: ShareLinkType;
    title: string;
    url: string;
  }) => Promise<AdminShareLink | null>;
  onDeleteShareLink?: (linkId: string) => Promise<void>;
}

interface ShareCardMeta {
  linkType: ShareLinkType;
  title: string;
  badgeText: string;
  description: string;
  defaultRef: string;
  promoText: string;
  accentCard: string;
  accentBadge: string;
  accentButton: string;
}

function getSafeAppOrigin(): string {
  if (typeof window === 'undefined') return '';
  return window.location.origin;
}

function buildDedicatedModeUrl(
  linkType: ShareLinkType,
  refId: string
): string {
  const origin = getSafeAppOrigin();
  const cleanRef = refId.replace(/[^a-zA-Z0-9_-]/g, '') || `mj_${linkType}`;
  return `${origin}/?mode=${linkType}&ref=${encodeURIComponent(cleanRef)}`;
}

async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function AdminShareLinksTab({
  config,
  shareLinks,
  isCloudAdmin,
  onSignInAdminGoogle,
  onCreateShareLink,
  onDeleteShareLink,
}: AdminShareLinksTabProps) {
  const [busyType, setBusyType] = useState<ShareLinkType | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [feedbackMsg, setFeedbackMsg] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [copiedKey, setCopiedKey] = useState<string>('');

  const cardMetas: ShareCardMeta[] = useMemo(
    () => [
      {
        linkType: 'customer',
        title: `Link Khusus Aplikasi CUSTOMER ${config.appName}`,
        badgeText: 'KHUSUS CUSTOMER · TERHUBUNG FIREBASE',
        description:
          'Link aplikasi khusus untuk penumpang/customer. Langsung membuka halaman pemesanan BIKE dan DELIVERY dengan tarif & data yang sama dan tersambung realtime ke Firebase.',
        defaultRef: 'mj_customer_app',
        promoText: `Pesan Ojek Online & DELIVERY cepat lewat Aplikasi Customer ${config.appName} (${config.regionLabel})! Klik link resmi:`,
        accentCard: 'border-teal-200 bg-white',
        accentBadge: 'bg-teal-50 text-teal-800 border-teal-200',
        accentButton: 'bg-teal-700 hover:bg-teal-800 text-white',
      },
      {
        linkType: 'driver',
        title: `Link Khusus Aplikasi DRIVER ${config.appName}`,
        badgeText: 'KHUSUS DRIVER · TERHUBUNG FIREBASE',
        description:
          'Link aplikasi khusus untuk mitra driver. Langsung membuka halaman Driver untuk menyalakan GPS, tekan GO ONLINE, menerima order customer realtime, dan menyelesaikan pengantaran lewat Firebase.',
        defaultRef: 'mj_driver_app',
        promoText: `Gabung & terima orderan realtime di Aplikasi Driver resmi ${config.appName} (${config.regionLabel})! Buka lewat link:`,
        accentCard: 'border-sky-200 bg-white',
        accentBadge: 'bg-sky-50 text-sky-900 border-sky-200',
        accentButton: 'bg-sky-700 hover:bg-sky-800 text-white',
      },
      {
        linkType: 'public',
        title: `Link Publik Aplikasi ${config.appName} (Customer & Driver)`,
        badgeText: 'PUBLIK SOSMED · CUSTOMER & DRIVER',
        description:
          'Link publik resmi untuk dibagikan ke WhatsApp, Facebook, Instagram, Twitter/X, TikTok, dan semua sosial media. Pengunjung dapat memilih Login Customer atau Login Driver tanpa akses Menu Admin.',
        defaultRef: 'mj_public_portal',
        promoText: `Pakai ${config.appName} — Ojek Online & DELIVERY ${config.regionLabel}! Pesan ojek atau daftar driver sekarang lewat link resmi:`,
        accentCard: 'border-slate-200 bg-white',
        accentBadge: 'bg-slate-100 text-slate-800 border-slate-300',
        accentButton: 'bg-slate-900 hover:bg-slate-800 text-white',
      },
    ],
    [config.appName, config.regionLabel]
  );

  const getLatestUrlForType = (meta: ShareCardMeta): string => {
    const saved = shareLinks.find(
      (item) => item.linkType === meta.linkType && item.active
    );
    if (saved && saved.url) {
      return saved.url;
    }
    return buildDedicatedModeUrl(meta.linkType, meta.defaultRef);
  };

  const handleGenerateAndSaveToFirebase = async (meta: ShareCardMeta) => {
    if (busyType) return;
    setErrorMsg('');
    setFeedbackMsg('');
    if (!isCloudAdmin || !onCreateShareLink) {
      setErrorMsg(
        'Silakan hubungkan akun Google Admin utama (ferrypadly764@gmail.com) terlebih dahulu agar link baru tersimpan permanen ke Firebase Firestore.'
      );
      return;
    }

    setBusyType(meta.linkType);
    try {
      const prefix =
        meta.linkType === 'customer'
          ? 'cust'
          : meta.linkType === 'driver'
            ? 'drv'
            : 'pub';
      const linkId = `mj_${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const url = buildDedicatedModeUrl(meta.linkType, linkId);
      const saved = await withFirestoreTimeout(
        onCreateShareLink({
          id: linkId,
          linkType: meta.linkType,
          title: meta.title,
          url,
        }),
        FIRESTORE_SAVE_TIMEOUT_MS
      );
      if (saved) {
        await copyTextSafe(saved.url);
        setCopiedKey(`save_${meta.linkType}`);
        setTimeout(() => setCopiedKey(''), 2500);
        setFeedbackMsg(
          `Berhasil disimpan! ${meta.title} tersimpan di Firebase Firestore dan otomatis disalin.`
        );
      }
    } catch (err) {
      const parsed = formatFirestoreSaveError(err);
      setErrorMsg(parsed.userMessage);
    } finally {
      setBusyType(null);
    }
  };

  const handleCopyUrl = async (key: string, url: string, label: string) => {
    setErrorMsg('');
    const ok = await copyTextSafe(url);
    if (ok) {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(''), 2500);
      setFeedbackMsg(`${label} berhasil disalin ke clipboard.`);
    } else {
      setErrorMsg('Browser tidak mengizinkan salin otomatis. Salin link dari kotak alamat secara manual.');
    }
  };

  const handleSocialCopyHelper = async (
    platformName: 'Instagram' | 'TikTok',
    url: string,
    promoText: string
  ) => {
    setErrorMsg('');
    const combined = `${promoText}\n${url}`;
    const ok = await copyTextSafe(combined);
    if (ok) {
      setFeedbackMsg(
        `Link & teks promosi untuk ${platformName} berhasil disalin! Silakan buka ${platformName} lalu tempel (Paste) di Bio, Story, Reels/Video, atau DM.`
      );
    } else {
      setErrorMsg(`Gagal menyalin link untuk ${platformName}. Gunakan tombol Salin Link.`);
    }
  };

  const handleNativeWebShare = async (
    title: string,
    promoText: string,
    url: string
  ) => {
    setErrorMsg('');
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title,
          text: promoText,
          url,
        });
        setFeedbackMsg(`Link "${title}" berhasil dibagikan.`);
        return;
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
      }
    }
    const ok = await copyTextSafe(`${promoText}\n${url}`);
    if (ok) {
      setFeedbackMsg(
        'Link & pesan promosi disalin! Siap ditempel dan dibagikan ke semua aplikasi sosial media.'
      );
    }
  };

  const handleDeleteSavedLink = async (linkId: string) => {
    if (!onDeleteShareLink || deletingId) return;
    setErrorMsg('');
    setFeedbackMsg('');
    setDeletingId(linkId);
    try {
      await withFirestoreTimeout(
        onDeleteShareLink(linkId),
        FIRESTORE_SAVE_TIMEOUT_MS
      );
      setFeedbackMsg('Link berhasil dihapus dari daftar Firebase Firestore.');
    } catch (err) {
      const parsed = formatFirestoreSaveError(err);
      setErrorMsg(parsed.userMessage);
    } finally {
      setDeletingId(null);
    }
  };

  const formatCreatedAt = (iso: string): string => {
    try {
      const datePart = new Date(iso).toLocaleDateString('id-ID', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      });
      const timePart = formatTimeWib(iso);
      return timePart ? `${datePart}, ${timePart} WIB` : datePart;
    } catch {
      return iso;
    }
  };

  return (
    <div className="space-y-5">
      {/* Firebase Connection & Intro Banner */}
      <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-xs font-extrabold text-teal-800">
              <Database className="w-4 h-4" />
              <span>TERHUBUNG REALTIME KE FIREBASE MUBA.JEK</span>
            </div>
            <h2 className="text-lg font-extrabold text-slate-900">
              Bagikan Link Publik, Link Khusus Customer &amp; Link Khusus Driver
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
              Semua link di bawah terhubung langsung ke database Firebase {config.appName} yang sama. Customer dapat memesan order dan Driver dapat menerima order secara realtime dengan harga &amp; data yang identik.
            </p>
          </div>

          <span
            className={`px-3 py-1.5 rounded-xl text-xs font-extrabold border whitespace-nowrap self-start shrink-0 ${
              isCloudAdmin
                ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
                : 'bg-amber-50 text-amber-900 border-amber-300'
            }`}
          >
            {isCloudAdmin
              ? 'Firebase Admin Aktif'
              : 'Mode Link Siap Bagikan'}
          </span>
        </div>

        {!isCloudAdmin && (
          <div className="bg-amber-50 border border-amber-300 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <ShieldAlert className="w-5 h-5 text-amber-800 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <p className="text-xs sm:text-sm font-extrabold text-amber-950">
                  Hubungkan Akun Google Admin untuk Menyimpan Riwayat Link di Firebase
                </p>
                <p className="text-xs text-amber-900">
                  Link di bawah sudah langsung terhubung ke Firebase untuk Customer &amp; Driver. Login dengan Google Admin (<span className="font-mono font-bold">ferrypadly764@gmail.com</span>) jika ingin membuat dan menyimpan banyak link khusus baru di Firestore.
                </p>
              </div>
            </div>
            {onSignInAdminGoogle && (
              <button
                type="button"
                onClick={() => void onSignInAdminGoogle()}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-extrabold whitespace-nowrap shrink-0"
              >
                Hubungkan Google Admin
              </button>
            )}
          </div>
        )}

        {feedbackMsg && (
          <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-xl p-3.5 text-xs font-bold flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>{feedbackMsg}</span>
          </div>
        )}

        {errorMsg && (
          <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-xl p-3.5 text-xs font-bold flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-rose-700 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}
      </section>

      {/* 3 Dedicated Share Link Cards */}
      <div className="grid grid-cols-1 gap-5">
        {cardMetas.map((meta) => {
          const activeUrl = getLatestUrlForType(meta);
          const encodedUrl = encodeURIComponent(activeUrl);
          const encodedWhatsAppText = encodeURIComponent(
            `${meta.promoText}\n${activeUrl}`
          );
          const encodedQuote = encodeURIComponent(meta.promoText);

          const waHref = `https://wa.me/?text=${encodedWhatsAppText}`;
          const fbHref = `https://www.facebook.com/sharer/sharer.php?u=${encodedUrl}&quote=${encodedQuote}`;
          const xHref = `https://twitter.com/intent/tweet?text=${encodedQuote}&url=${encodedUrl}`;
          const tgHref = `https://t.me/share/url?url=${encodedUrl}&text=${encodedQuote}`;

          const isCopyDone = copiedKey === `copy_${meta.linkType}`;
          const isCreating = busyType === meta.linkType;

          return (
            <section
              key={meta.linkType}
              className={`border-2 rounded-2xl p-5 sm:p-6 shadow-xs space-y-4 ${meta.accentCard}`}
            >
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div className="space-y-1.5">
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-extrabold tracking-wide ${meta.accentBadge}`}
                  >
                    {meta.linkType === 'customer' && (
                      <UserCheck className="w-3.5 h-3.5" />
                    )}
                    {meta.linkType === 'driver' && <Bike className="w-3.5 h-3.5" />}
                    {meta.linkType === 'public' && <Globe className="w-3.5 h-3.5" />}
                    <span>{meta.badgeText}</span>
                  </span>
                  <h3 className="text-base sm:text-lg font-extrabold text-slate-900">
                    {meta.title}
                  </h3>
                  <p className="text-xs sm:text-sm text-slate-600 leading-relaxed max-w-3xl">
                    {meta.description}
                  </p>
                </div>

                <button
                  type="button"
                  disabled={isCreating}
                  onClick={() => void handleGenerateAndSaveToFirebase(meta)}
                  className={`min-h-[42px] px-4 py-2 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors shadow-xs ${meta.accentButton}`}
                >
                  <Plus className="w-4 h-4" />
                  <span>
                    {isCreating
                      ? 'Menyimpan...'
                      : 'Buat & Simpan ke Firebase'}
                  </span>
                </button>
              </div>

              {/* URL Box + Quick Copy */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <code className="text-xs font-mono text-slate-800 break-all select-all">
                  {activeUrl}
                </code>
                <button
                  type="button"
                  onClick={() =>
                    void handleCopyUrl(
                      `copy_${meta.linkType}`,
                      activeUrl,
                      meta.title
                    )
                  }
                  className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-900 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  {isCopyDone ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-700" />
                      <span>Tersalin</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Salin Link</span>
                    </>
                  )}
                </button>
              </div>

              {/* Social Media & WhatsApp Share Action Grid */}
              <div className="space-y-2 pt-1">
                <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wide">
                  Bagikan Langsung ke WhatsApp &amp; Semua Sosial Media:
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={waHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[40px] px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors"
                  >
                    <MessageCircle className="w-4 h-4" />
                    <span>WhatsApp</span>
                  </a>

                  <a
                    href={fbHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[40px] px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>Facebook</span>
                  </a>

                  <button
                    type="button"
                    onClick={() =>
                      void handleSocialCopyHelper(
                        'Instagram',
                        activeUrl,
                        meta.promoText
                      )
                    }
                    className="min-h-[40px] px-3.5 py-2 rounded-xl bg-pink-600 hover:bg-pink-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Instagram</span>
                  </button>

                  <a
                    href={xHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[40px] px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>Twitter / X</span>
                  </a>

                  <button
                    type="button"
                    onClick={() =>
                      void handleSocialCopyHelper(
                        'TikTok',
                        activeUrl,
                        meta.promoText
                      )
                    }
                    className="min-h-[40px] px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>TikTok</span>
                  </button>

                  <a
                    href={tgHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[40px] px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>Telegram</span>
                  </a>

                  <button
                    type="button"
                    onClick={() =>
                      void handleNativeWebShare(
                        meta.title,
                        meta.promoText,
                        activeUrl
                      )
                    }
                    className="min-h-[40px] px-3.5 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>Semua Sosmed Lainnya</span>
                  </button>
                </div>
              </div>
            </section>
          );
        })}
      </div>

      {/* Saved Share Links Ledger in Firebase */}
      <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-base font-extrabold text-slate-900">
              Daftar Link Tersimpan di Firebase Firestore ({shareLinks.length})
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Setiap link tersimpan di koleksi <span className="font-mono">shareLinks</span> Firebase dan berfungsi penuh untuk order &amp; terima order.
            </p>
          </div>
        </div>

        {shareLinks.length === 0 ? (
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-6 text-center text-xs text-slate-600">
            Belum ada link tambahan yang disimpan di Firebase. Anda dapat langsung menyalin atau membagikan link di atas, atau menekan tombol &quot;Buat &amp; Simpan ke Firebase&quot;.
          </div>
        ) : (
          <div className="space-y-2.5">
            {shareLinks.map((item) => {
              const typeLabel =
                item.linkType === 'customer'
                  ? 'CUSTOMER'
                  : item.linkType === 'driver'
                    ? 'DRIVER'
                    : 'PUBLIK';
              const waSavedUrl = `https://wa.me/?text=${encodeURIComponent(
                `${item.title}\n${item.url}`
              )}`;

              return (
                <div
                  key={item.id}
                  className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold ${
                          item.linkType === 'customer'
                            ? 'bg-teal-100 text-teal-900'
                            : item.linkType === 'driver'
                              ? 'bg-sky-100 text-sky-900'
                              : 'bg-slate-200 text-slate-800'
                        }`}
                      >
                        {typeLabel}
                      </span>
                      <span className="text-xs font-bold text-slate-900">
                        {item.title}
                      </span>
                      <span className="text-[11px] text-slate-500">
                        · {formatCreatedAt(item.createdAt)}
                      </span>
                    </div>
                    <p className="text-xs font-mono text-slate-600 break-all">
                      {item.url}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopyUrl(
                          `saved_${item.id}`,
                          item.url,
                          item.title
                        )
                      }
                      className="min-h-[36px] px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 text-xs font-bold inline-flex items-center gap-1"
                    >
                      {copiedKey === `saved_${item.id}` ? (
                        <Check className="w-3.5 h-3.5 text-emerald-700" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>Salin</span>
                    </button>

                    <a
                      href={waSavedUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[36px] px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      <span>WA</span>
                    </a>

                    {onDeleteShareLink && (
                      <button
                        type="button"
                        disabled={deletingId === item.id}
                        onClick={() => void handleDeleteSavedLink(item.id)}
                        className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-bold inline-flex items-center gap-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>{deletingId === item.id ? '...' : 'Hapus'}</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
