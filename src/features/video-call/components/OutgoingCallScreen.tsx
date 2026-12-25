import { RefObject } from 'react';
import { createPortal } from 'react-dom';
import { PhoneCall, PhoneOff, User, VideoOff } from 'lucide-react';
import { isSafeImageSrc } from '../../../components/MubaJekLogo';

interface OutgoingCallScreenProps {
  driverName: string;
  driverPhotoUrl: string;
  orderCode: string;
  statusText: string;
  isTerminalNotice: boolean;
  localVideoRef: RefObject<HTMLVideoElement | null>;
  isCamOff: boolean;
  mediaError: string;
  onCancel: () => void;
}

export function OutgoingCallScreen({
  driverName,
  driverPhotoUrl,
  orderCode,
  statusText,
  isTerminalNotice,
  localVideoRef,
  isCamOff,
  mediaError,
  onCancel,
}: OutgoingCallScreenProps) {
  if (typeof document === 'undefined') return null;

  const displayDriverName = driverName.trim() || 'Driver MUBA.JEK';
  const displayOrderCode = orderCode.trim() || '-';

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Sedang Menelpon Driver"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        overflow: 'hidden',
        touchAction: 'none',
        background:
          'linear-gradient(165deg, #f0fdfa 0%, #e0f2fe 50%, #ffffff 100%)',
      }}
      className="flex flex-col items-center justify-between px-5 py-8 sm:py-10 text-slate-900 select-none"
    >
      {/* Top Status & Order Header */}
      <div className="w-full max-w-md flex flex-col items-center gap-2 pt-2">
        <div
          className={`inline-flex items-center gap-2 px-4 py-1.5 rounded-full border text-xs font-extrabold shadow-xs ${
            isTerminalNotice
              ? 'bg-rose-100 border-rose-300 text-rose-900'
              : 'bg-teal-100 border-teal-300 text-teal-900'
          }`}
        >
          <PhoneCall
            className={`w-4 h-4 shrink-0 ${
              isTerminalNotice ? 'text-rose-700' : 'text-teal-700 animate-pulse'
            }`}
          />
          <span>Video Call MUBA.JEK · Order {displayOrderCode}</span>
        </div>
      </div>

      {/* Center Bright Placeholder: Large Driver Photo + Full Name + Pulsing Wave */}
      <div className="w-full max-w-md flex flex-col items-center text-center gap-4 my-auto py-4">
        <div className="relative flex items-center justify-center">
          {!isTerminalNotice && (
            <>
              <span className="absolute w-40 h-40 rounded-full bg-teal-400/20 animate-ping" />
              <span className="absolute w-34 h-34 rounded-full bg-sky-400/25 animate-pulse" />
            </>
          )}
          {isSafeImageSrc(driverPhotoUrl) ? (
            <img
              src={driverPhotoUrl}
              alt={displayDriverName}
              className="relative w-28 h-28 sm:w-32 sm:h-32 rounded-full object-cover border-4 border-teal-500 shadow-xl bg-white"
            />
          ) : (
            <div className="relative w-28 h-28 sm:w-32 sm:h-32 rounded-full bg-teal-100 border-4 border-teal-500 flex items-center justify-center shadow-xl">
              <User className="w-14 h-14 text-teal-700" />
            </div>
          )}
        </div>

        <div className="w-full px-2 space-y-2">
          <h2 className="text-2xl sm:text-3xl font-black text-slate-900 leading-tight break-words whitespace-normal">
            {displayDriverName}
          </h2>
          <p
            className={`text-sm sm:text-base font-extrabold ${
              isTerminalNotice ? 'text-rose-700' : 'text-teal-800'
            }`}
          >
            {statusText}
          </p>

          {!isTerminalNotice && (
            <div
              aria-hidden="true"
              className="flex items-center justify-center gap-1.5 pt-1"
            >
              <span
                className="w-2.5 h-2.5 rounded-full bg-teal-600 animate-bounce"
                style={{ animationDelay: '0ms' }}
              />
              <span
                className="w-2.5 h-2.5 rounded-full bg-teal-600 animate-bounce"
                style={{ animationDelay: '150ms' }}
              />
              <span
                className="w-2.5 h-2.5 rounded-full bg-teal-600 animate-bounce"
                style={{ animationDelay: '300ms' }}
              />
            </div>
          )}
        </div>

        {mediaError && (
          <div className="max-w-sm rounded-xl bg-amber-50 border border-amber-300 px-3.5 py-2 text-xs font-semibold text-amber-900 shadow-xs">
            {mediaError}
          </div>
        )}
      </div>

      {/* Small Self-Preview PiP in Corner (never covers screen) */}
      <div
        style={{ width: '110px', height: '160px', borderRadius: '16px' }}
        className="fixed bottom-28 right-4 z-[10000] overflow-hidden border-2 border-teal-500/60 bg-slate-100 shadow-xl"
      >
        <video
          id="localVideo"
          ref={localVideoRef}
          autoPlay
          playsInline
          muted
          style={{ objectFit: 'cover' }}
          className={`w-full h-full object-cover ${
            isCamOff ? 'hidden' : 'block'
          }`}
        />
        {isCamOff && (
          <div className="w-full h-full flex flex-col items-center justify-center text-slate-600 text-[11px] font-semibold gap-1">
            <VideoOff className="w-5 h-5" />
            <span>Kamera Mati</span>
          </div>
        )}
      </div>

      {/* Bottom Cancel Call Button (Red, Separate Handler) */}
      <div className="w-full max-w-md flex justify-center pb-4">
        <button
          type="button"
          onClick={onCancel}
          className="w-full max-w-xs min-h-[58px] px-6 py-3.5 rounded-2xl bg-rose-600 hover:bg-rose-700 active:scale-[0.98] text-white font-extrabold text-base flex items-center justify-center gap-2.5 shadow-lg transition-all cursor-pointer"
        >
          <PhoneOff className="w-5 h-5 shrink-0" />
          <span>Batalkan Panggilan</span>
        </button>
      </div>
    </div>,
    document.body
  );
}
