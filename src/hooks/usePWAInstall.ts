import { useCallback, useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

// Singleton event capture so beforeinstallprompt is never missed across page/tab switches
let capturedDeferredPrompt: BeforeInstallPromptEvent | null = null;
let capturedInstalled = false;
const listeners = new Set<() => void>();

function notifyListeners() {
  listeners.forEach((fn) => fn());
}

function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function detectIOS(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent.toLowerCase();
  const isIPadOS =
    window.navigator.platform === 'MacIntel' &&
    window.navigator.maxTouchPoints > 1;
  return /iphone|ipad|ipod/.test(ua) || isIPadOS;
}

function detectInIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

if (typeof window !== 'undefined') {
  capturedInstalled = detectStandalone();

  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    capturedDeferredPrompt = e as BeforeInstallPromptEvent;
    notifyListeners();
  });

  window.addEventListener('appinstalled', () => {
    capturedDeferredPrompt = null;
    capturedInstalled = true;
    notifyListeners();
  });
}

export function usePWAInstall() {
  const [, setTick] = useState(0);
  const [isIOS] = useState<boolean>(detectIOS);
  const [isInIframe] = useState<boolean>(detectInIframe);

  useEffect(() => {
    const bump = () => setTick((t) => t + 1);
    listeners.add(bump);

    const mq =
      typeof window !== 'undefined' && window.matchMedia
        ? window.matchMedia('(display-mode: standalone)')
        : null;
    if (mq && mq.addEventListener) {
      mq.addEventListener('change', bump);
    }

    return () => {
      listeners.delete(bump);
      if (mq && mq.removeEventListener) {
        mq.removeEventListener('change', bump);
      }
    };
  }, []);

  const promptNativeInstall = useCallback(async (): Promise<
    'accepted' | 'dismissed' | 'unavailable'
  > => {
    if (!capturedDeferredPrompt) return 'unavailable';
    const promptEvent = capturedDeferredPrompt;
    capturedDeferredPrompt = null;
    try {
      await promptEvent.prompt();
      const { outcome } = await promptEvent.userChoice;
      if (outcome === 'accepted') {
        capturedInstalled = true;
      }
      notifyListeners();
      return outcome;
    } catch {
      notifyListeners();
      return 'unavailable';
    }
  }, []);

  return {
    canNativePrompt: capturedDeferredPrompt !== null,
    isInstalled: capturedInstalled || detectStandalone(),
    isIOS,
    isInIframe,
    promptNativeInstall,
  };
}
