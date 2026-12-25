import { createPortal } from 'react-dom';
import { PhoneIncoming, PhoneOff, User, Video } from 'lucide-react';
import { isSafeImageSrc } from '../../../components/MubaJekLogo';

interface IncomingCallOverlayProps {
  callerName: string;
  callerPhotoUrl: string;
  orderCode: string;
  onAccept: () => void;
  onReject: () => void;
}

export function IncomingCallOverlay({
  callerName,
  callerPhotoUrl,
  orderCode,
  onAccept,
  onReject,
}: IncomingCallOverlayProps) {
  if (typeof document === 'undefined') return null;

  const displayCallerName = callerName.trim() || 'Customer MUBA.JEK';
  const displayOrderCode = orderCode.trim() || '-';

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Panggilan Video Masuk"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        overflow: 'hidden',
        touchAction: 'none',
        background:
          'linear-gradient(165deg, #ecfeff 0%, #f0fdfa 45%, #ffffff 100%)',
      }}
      className="flex flex-col items-center justify-between px-5 py-8 sm:py-10 text-slate-900 select-none"
    >
      {/* Top Call Type & Order Badge */}
      <div className="w-full max-w-md flex flex-col items-center gap-2 pt-2">
        <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-emerald-100 border border-emerald-300 text-emerald-900 text-xs font-extrabold shadow-xs">
          <PhoneIncoming className="w-4 h-4 text-emerald-700 animate-bounce shrink-0" />
          <span>Video Call</span>
        </div>
        <p className="text-sm font-bold text-teal-800 tracking-wide">
          Panggilan Video masuk dari
        </p>
      </div>

      {/* Center Caller Avatar & Full Un-truncated Name */}
      <div className="w-full max-w-md flex flex-col items-center text-center gap-4 my-auto py-4">
        <div className="relative flex items-center justify-center">
          <span className="absolute w-36 h-36 rounded-full bg-emerald-400/25 animate-ping" />
          <span className="absolute w-32 h-32 rounded-full bg-teal-300/35 animate-pulse" />
          {isSafeImageSrc(callerPhotoUrl) ? (
            <img
              src={callerPhotoUrl}
              alt={displayCallerName}
              className="relative w-28 h-28 sm:w-32 sm:h-32 rounded-full object-cover border-4 border-emerald-500 shadow-xl bg-white"
            />
          ) : (
            <div className="relative w-28 h-28 sm:w-32 sm:h-32 rounded-full bg-teal-100 border-4 border-emerald-500 flex items-center justify-center shadow-xl">
              <User className="w-14 h-14 text-teal-700" />
            </div>
          )}
        </div>

        <div className="w-full px-2 space-y-2">
          <h2 className="text-2xl sm:text-3xl font-black text-slate-900 leading-tight break-words whitespace-normal">
            {displayCallerName}
          </h2>
          <div className="inline-flex flex-wrap items-center justify-center gap-2 text-xs sm:text-sm font-bold text-slate-700">
            <span className="px-3 py-1 rounded-full bg-white border border-slate-300 shadow-xs">
              Order: {displayOrderCode}
            </span>
            <span className="px-3 py-1 rounded-full bg-teal-50 border border-teal-200 text-teal-900 shadow-xs">
              Video Call
            </span>
          </div>
        </div>
      </div>

      {/* Bottom Separate Action Buttons: TOLAK (Red) & ANGKAT (Green) */}
      <div className="w-full max-w-md grid grid-cols-2 gap-4 pb-4">
        <button
          type="button"
          onClick={onReject}
          className="min-h-[60px] px-4 py-3.5 rounded-2xl bg-rose-600 hover:bg-rose-700 active:scale-[0.98] text-white font-extrabold text-base flex items-center justify-center gap-2.5 shadow-lg transition-all cursor-pointer"
        >
          <PhoneOff className="w-5 h-5 shrink-0" />
          <span>TOLAK</span>
        </button>

        <button
          type="button"
          onClick={onAccept}
          className="min-h-[60px] px-4 py-3.5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] text-white font-extrabold text-base flex items-center justify-center gap-2.5 shadow-lg transition-all cursor-pointer"
        >
          <Video className="w-5 h-5 shrink-0" />
          <span>ANGKAT</span>
        </button>
      </div>
    </div>,
    document.body
  );
}
