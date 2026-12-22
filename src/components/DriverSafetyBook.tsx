import { useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  ScrollText,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';

interface DriverSafetyBookProps {
  appName: string;
}

const BOOK_PAGES = [
  {
    pageNumber: 1,
    chapterLabel: 'Bab 1 · Keselamatan & Kenyamanan',
    title: 'Tata Tertib Berkendara Mitra Driver',
    accent: 'teal' as const,
    paragraphs: [
      'Demi keselamatan Dan kenyamanan, Silahkan Anda berkendara dengan sportif, patuhi aturan dan Rambu Lalu Lintas.',
      'Gunakan Helm sebelum mengendarai sepeda Motor, Lengkapi surat surat kendaraan anda( SIM + STNK ).',
      'DiLarang membawa penumpang bonceng Tiga, Gak boleh melawan Arus, Hindari berkendara secara ugal-ugalan.',
      'Karena keselamatan Anda, Ada keluarga yang menanti di Rumah.',
    ],
  },
  {
    pageNumber: 2,
    chapterLabel: 'Bab 2 · Peringatan Keras',
    title: 'Peringatan.!',
    accent: 'amber' as const,
    bullets: [
      'DiLarang meminta ongkos lebih terhadap penumpang, Tarif ongkos tlah Admin Tetapkan ( Wajib sesuai Aplikasi ).',
      'Dilarang Melakukan Tindakan Kriminal Terhadap Penumpang.',
      'Dilarang Bonceng Tiga.',
      'Dilarang Melawan Arus Lalu Lintas.',
      'Dilarang ugal ugalan pada saat membawa Penumpang.',
    ],
  },
  {
    pageNumber: 3,
    chapterLabel: 'Bab 3 · Sanksi & Hukum',
    title: 'Konsekuensi :',
    accent: 'rose' as const,
    paragraphs: [
      'Jika ada penumpang yang Laporan melalui Admin perihal salah satu kasus diatas, Maka Admin akan melakukan tindakan PEMBLOKIRAN akun DRIVER SECARA PERMANEN.',
      'sehingga DRIVER tidak bisa Login dan tidak bisa menerima orderan Lagi.',
      'Jangan melakukan Tindakan KRIMINAL terhadap penumpang, ( Seperti pelecehan,Asusila, bersifat memaksa,menganiaya, dll ).',
      'Jika Anda tetap melakukan tindakan KRIMINAL terhadap penumpang, maka penumpang Akan secepatnya melaporkan Anda Lewat kontak PETUGAS KEPOLISIAN yang sudah ADMIN siapkan DI HALAMAN CUSTOMER, sehingga kurang dari waktu 24 jam Anda akan di CARI dan berhadapan dengan HUKUM.',
      'Terimakasih.',
    ],
  },
] as const;

export function DriverSafetyBook({ appName }: DriverSafetyBookProps) {
  const [readMode, setReadMode] = useState<'book' | 'scroll'>('book');
  const [currentPageIndex, setCurrentPageIndex] = useState<number>(0);

  const page = BOOK_PAGES[currentPageIndex] || BOOK_PAGES[0];
  const totalPages = BOOK_PAGES.length;

  return (
    <section
      aria-label="Buku Panduan Keselamatan dan Peringatan Driver"
      className="bg-white border-2 border-amber-200 rounded-2xl overflow-hidden shadow-xs"
    >
      {/* Library Book Top Spine / Header */}
      <div className="bg-gradient-to-r from-slate-900 via-teal-950 to-slate-900 text-white px-4 sm:px-6 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-400/15 border border-amber-300/35 text-amber-300 flex items-center justify-center shrink-0">
            <BookOpen className="w-5 h-5" />
          </div>
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-amber-300">
              Buku Pedoman Resmi · {appName}
            </p>
            <h2 className="text-sm sm:text-base font-extrabold text-white leading-tight">
              Keselamatan Berkendara, Peringatan &amp; Konsekuensi Driver
            </h2>
          </div>
        </div>

        {/* Reading Mode Toggle: Book Page-by-Page vs Scrollable Column */}
        <div className="inline-flex items-center gap-1 bg-white/10 border border-white/15 p-1 rounded-xl self-start sm:self-center shrink-0">
          <button
            type="button"
            onClick={() => setReadMode('book')}
            className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors ${
              readMode === 'book'
                ? 'bg-amber-400 text-slate-950 shadow-xs'
                : 'text-slate-200 hover:bg-white/10'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>Mode Buku</span>
          </button>
          <button
            type="button"
            onClick={() => setReadMode('scroll')}
            className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors ${
              readMode === 'scroll'
                ? 'bg-amber-400 text-slate-950 shadow-xs'
                : 'text-slate-200 hover:bg-white/10'
            }`}
          >
            <ScrollText className="w-3.5 h-3.5" />
            <span>Kolom Gulir</span>
          </button>
        </div>
      </div>

      {readMode === 'book' ? (
        <div className="p-4 sm:p-6 bg-[#F4EFE4] space-y-4">
          {/* Chapter Quick Navigation */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {BOOK_PAGES.map((item, idx) => {
                const isActive = idx === currentPageIndex;
                return (
                  <button
                    key={item.pageNumber}
                    type="button"
                    onClick={() => setCurrentPageIndex(idx)}
                    className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-bold border transition-all ${
                      isActive
                        ? 'bg-slate-900 text-amber-300 border-slate-900 shadow-xs'
                        : 'bg-[#FCF9F2] text-slate-700 border-amber-200 hover:border-slate-400'
                    }`}
                  >
                    Hal. {item.pageNumber}
                  </button>
                );
              })}
            </div>

            <span className="text-xs font-bold text-amber-950 bg-amber-100 border border-amber-300 px-2.5 py-1 rounded-lg tabular-nums">
              Halaman {page.pageNumber} dari {totalPages}
            </span>
          </div>

          {/* Library Book Open Page Surface */}
          <article className="relative bg-[#FFFDF8] border border-amber-200/90 rounded-2xl shadow-sm overflow-hidden">
            {/* Subtle book spine & top bookmark ribbon */}
            <div className="hidden sm:block absolute inset-y-0 left-0 w-3 bg-gradient-to-r from-amber-200/60 via-amber-100/20 to-transparent pointer-events-none" />
            <div className="p-5 sm:p-7 sm:pl-9 space-y-4 min-h-[250px] flex flex-col justify-between">
              <div className="space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200/70 pb-3">
                  <div className="flex items-center gap-2">
                    {page.accent === 'teal' && (
                      <ShieldCheck className="w-5 h-5 text-teal-700 shrink-0" />
                    )}
                    {page.accent === 'amber' && (
                      <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
                    )}
                    {page.accent === 'rose' && (
                      <ShieldAlert className="w-5 h-5 text-rose-700 shrink-0" />
                    )}
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                        {page.chapterLabel}
                      </p>
                      <h3
                        className={`text-base sm:text-lg font-extrabold tracking-tight ${
                          page.accent === 'rose'
                            ? 'text-rose-800'
                            : page.accent === 'amber'
                              ? 'text-amber-900'
                              : 'text-slate-900'
                        }`}
                      >
                        {page.title}
                      </h3>
                    </div>
                  </div>
                  <span className="text-[11px] font-serif italic text-slate-400">
                    Perpustakaan Driver {appName}
                  </span>
                </div>

                {'paragraphs' in page && (
                  <div className="space-y-2.5 text-sm sm:text-[15px] text-slate-800 leading-relaxed font-serif">
                    {page.paragraphs.map((line, i) => (
                      <p
                        key={i}
                        className={
                          line.includes('PEMBLOKIRAN') ||
                          line.includes('HUKUM') ||
                          line.includes('keluarga yang menanti')
                            ? 'font-semibold text-slate-900'
                            : ''
                        }
                      >
                        {line}
                      </p>
                    ))}
                  </div>
                )}

                {'bullets' in page && (
                  <ul className="space-y-2.5 text-sm sm:text-[15px] text-slate-900 leading-relaxed font-serif">
                    {page.bullets.map((bullet, i) => (
                      <li
                        key={i}
                        className="flex items-start gap-2.5 bg-amber-50/70 border border-amber-200/70 rounded-xl px-3.5 py-2.5"
                      >
                        <span className="font-mono font-extrabold text-amber-800 shrink-0">
                          -
                        </span>
                        <span>{bullet}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="pt-3 border-t border-amber-200/60 flex items-center justify-between text-[11px] font-serif italic text-slate-500">
                <span>Pedoman Keselamatan Mitra</span>
                <span className="tabular-nums">
                  — {page.pageNumber} / {totalPages} —
                </span>
              </div>
            </div>
          </article>

          {/* Page Flipper Controls */}
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              disabled={currentPageIndex === 0}
              onClick={() =>
                setCurrentPageIndex((prev) => Math.max(0, prev - 1))
              }
              className={`min-h-[42px] px-4 py-2 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 transition-colors ${
                currentPageIndex === 0
                  ? 'bg-white/60 border-amber-200 text-slate-400 cursor-not-allowed'
                  : 'bg-white hover:bg-amber-50 border-amber-300 text-slate-900 shadow-xs'
              }`}
            >
              <ChevronLeft className="w-4 h-4" />
              <span>Halaman Sebelumnya</span>
            </button>

            <button
              type="button"
              disabled={currentPageIndex === totalPages - 1}
              onClick={() =>
                setCurrentPageIndex((prev) =>
                  Math.min(totalPages - 1, prev + 1)
                )
              }
              className={`min-h-[42px] px-4 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-colors ${
                currentPageIndex === totalPages - 1
                  ? 'bg-slate-200 text-slate-400 cursor-not-allowed'
                  : 'bg-slate-900 hover:bg-slate-800 text-amber-300 shadow-xs'
              }`}
            >
              <span>Halaman Berikutnya</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      ) : (
        /* Scrollable Column View (All text cleanly scrollable vertically) */
        <div className="p-4 sm:p-5 bg-[#F4EFE4]">
          <div className="bg-[#FFFDF8] border border-amber-200 rounded-xl p-4 sm:p-5 max-h-80 overflow-y-auto space-y-4 font-serif text-sm sm:text-[15px] text-slate-800 leading-relaxed shadow-inner">
            <div className="space-y-2">
              <p>
                Demi keselamatan Dan kenyamanan, Silahkan Anda berkendara dengan sportif, patuhi aturan dan Rambu Lalu Lintas.
              </p>
              <p>
                Gunakan Helm sebelum mengendarai sepeda Motor, Lengkapi surat surat kendaraan anda( SIM + STNK ).
              </p>
              <p>
                DiLarang membawa penumpang bonceng Tiga, Gak boleh melawan Arus, Hindari berkendara secara ugal-ugalan.
              </p>
              <p className="font-semibold text-slate-900">
                Karena keselamatan Anda, Ada keluarga yang menanti di Rumah.
              </p>
            </div>

            <div className="pt-3 border-t border-amber-200 space-y-2">
              <h3 className="text-base font-extrabold text-amber-900 font-sans">
                Peringatan.!
              </h3>
              <ul className="space-y-1.5 text-slate-900">
                <li>
                  - DiLarang meminta ongkos lebih terhadap penumpang, Tarif ongkos tlah Admin Tetapkan ( Wajib sesuai Aplikasi ).
                </li>
                <li>- Dilarang Melakukan Tindakan Kriminal Terhadap Penumpang.</li>
                <li>- Dilarang Bonceng Tiga.</li>
                <li>- Dilarang Melawan Arus Lalu Lintas.</li>
                <li>- Dilarang ugal ugalan pada saat membawa Penumpang.</li>
              </ul>
            </div>

            <div className="pt-3 border-t border-amber-200 space-y-2">
              <h3 className="text-base font-extrabold text-rose-800 font-sans">
                Konsekuensi :
              </h3>
              <p>
                Jika ada penumpang yang Laporan melalui Admin perihal salah satu kasus diatas, Maka Admin akan melakukan tindakan PEMBLOKIRAN akun DRIVER SECARA PERMANEN.
              </p>
              <p>sehingga DRIVER tidak bisa Login dan tidak bisa menerima orderan Lagi.</p>
              <p>
                Jangan melakukan Tindakan KRIMINAL terhadap penumpang, ( Seperti pelecehan,Asusila, bersifat memaksa,menganiaya, dll ).
              </p>
              <p className="font-semibold text-rose-950">
                Jika Anda tetap melakukan tindakan KRIMINAL terhadap penumpang, maka penumpang Akan secepatnya melaporkan Anda Lewat kontak PETUGAS KEPOLISIAN yang sudah ADMIN siapkan DI HALAMAN CUSTOMER, sehingga kurang dari waktu 24 jam Anda akan di CARI dan berhadapan dengan HUKUM.
              </p>
              <p className="font-bold text-slate-900">Terimakasih.</p>
            </div>
          </div>
          <p className="text-[11px] text-amber-950/75 text-center mt-2 font-medium">
            Geser tulisan ke bawah di dalam kolom untuk membaca sampai akhir
          </p>
        </div>
      )}
    </section>
  );
}
