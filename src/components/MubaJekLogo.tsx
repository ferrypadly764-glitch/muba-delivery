import { useState } from 'react';
import { DEFAULT_LOGO_URL } from '../types/order';

export function isSafeImageSrc(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  return (
    trimmed.startsWith('/assets/') ||
    trimmed.startsWith('/src/assets/') ||
    trimmed.startsWith('data:image/') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://')
  );
}

interface MubaJekLogoProps {
  size?: 'sm' | 'md' | 'lg';
  showWordmark?: boolean;
  logoUrl?: string;
  appName?: string;
}

export function MubaJekLogo({
  size = 'md',
  showWordmark = true,
  logoUrl = DEFAULT_LOGO_URL,
  appName = 'MUBA.JEK',
}: MubaJekLogoProps) {
  const [imgFailed, setImgFailed] = useState(false);

  const iconDim =
    size === 'sm'
      ? 'w-12 h-12 sm:w-14 sm:h-14'
      : size === 'lg'
        ? 'w-36 h-36 sm:w-44 sm:h-44'
        : 'w-16 h-16 sm:w-20 sm:h-20';

  const textSize =
    size === 'sm'
      ? 'text-xl sm:text-2xl'
      : size === 'lg'
        ? 'text-3xl'
        : 'text-2xl';

  const safeSrc = isSafeImageSrc(logoUrl) ? logoUrl : DEFAULT_LOGO_URL;

  const dotIndex = appName.indexOf('.');
  const prefix = dotIndex > 0 ? appName.slice(0, dotIndex) : appName;
  const suffix = dotIndex > 0 ? appName.slice(dotIndex) : '';

  return (
    <div className="inline-flex items-center gap-3 select-none whitespace-nowrap shrink-0">
      <div
        className={`${iconDim} rounded-full bg-white border border-slate-200 overflow-hidden flex items-center justify-center shadow-sm shrink-0`}
      >
        {!imgFailed ? (
          <img
            src={safeSrc}
            alt={`Logo ${appName}`}
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover scale-[1.28]"
          />
        ) : (
          <span className="font-extrabold text-teal-700 text-xs">{appName}</span>
        )}
      </div>
      {showWordmark && (
        <span
          className={`${textSize} font-extrabold tracking-tight text-slate-900`}
        >
          {prefix}
          {suffix && <span className="text-teal-700">{suffix}</span>}
        </span>
      )}
    </div>
  );
}
