// Single Source of Truth for Video Call Ringtone & Vibration Alerts.
// Ensures strictly 1 active ringtone audio and 1 active vibration interval at any time.

let ringtoneActive = false;
let activeAudioEl: HTMLAudioElement | null = null;
let cachedRingtoneBlobUrl: string | null = null;
let fallbackAudioCtx: AudioContext | null = null;
let fallbackIntervalId: number | null = null;
let gestureUnlockListener: (() => void) | null = null;
let vibrationIntervalId: number | null = null;

function createPhoneRingtoneWavBlobUrl(): string {
  if (cachedRingtoneBlobUrl) return cachedRingtoneBlobUrl;

  const sampleRate = 22050;
  const durationSec = 2.6;
  const numSamples = Math.floor(sampleRate * durationSec);
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  // Classic loud dual-burst telephone ringtone cadence:
  // Burst 1: 0.00s - 0.55s, Pause: 0.55s - 0.72s, Burst 2: 0.72s - 1.42s, Silence: 1.42s - 2.60s
  for (let i = 0; i < numSamples; i += 1) {
    const t = i / sampleRate;
    const inBurst1 = t >= 0.0 && t < 0.55;
    const inBurst2 = t >= 0.72 && t < 1.42;

    let sample = 0;
    if (inBurst1 || inBurst2) {
      const localT = inBurst1 ? t : t - 0.72;
      const burstDur = inBurst1 ? 0.55 : 0.7;
      const fadeIn = Math.min(1, localT / 0.015);
      const fadeOut = Math.min(1, (burstDur - localT) / 0.02);
      const envelope = fadeIn * fadeOut;
      // 20 Hz telephone bell modulation + loud 440Hz/480Hz/880Hz harmonics
      const ringMod = 0.65 + 0.35 * Math.sin(2 * Math.PI * 22 * t);
      const tone =
        0.42 * Math.sin(2 * Math.PI * 440 * t) +
        0.38 * Math.sin(2 * Math.PI * 480 * t) +
        0.2 * Math.sin(2 * Math.PI * 920 * t);
      sample = tone * ringMod * envelope * 0.96;
    }

    const clamped = Math.max(-1, Math.min(1, sample));
    view.setInt16(44 + i * 2, Math.round(clamped * 32767), true);
  }

  const blob = new Blob([buffer], { type: 'audio/wav' });
  cachedRingtoneBlobUrl = URL.createObjectURL(blob);
  return cachedRingtoneBlobUrl;
}

function clearGestureUnlock(): void {
  if (!gestureUnlockListener) return;
  window.removeEventListener('pointerdown', gestureUnlockListener, true);
  window.removeEventListener('touchstart', gestureUnlockListener, true);
  window.removeEventListener('keydown', gestureUnlockListener, true);
  gestureUnlockListener = null;
}

function clearFallbackAudio(): void {
  if (fallbackIntervalId !== null) {
    window.clearInterval(fallbackIntervalId);
    fallbackIntervalId = null;
  }
  if (fallbackAudioCtx) {
    try {
      void fallbackAudioCtx.close();
    } catch {
      // Ignore close error
    }
    fallbackAudioCtx = null;
  }
}

function startFallbackOscillatorRingtone(): void {
  clearFallbackAudio();
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    fallbackAudioCtx = ctx;

    const playDoubleRing = () => {
      if (!ringtoneActive || fallbackAudioCtx !== ctx) return;
      try {
        if (ctx.state === 'suspended') {
          void ctx.resume();
        }
        const now = ctx.currentTime;
        const scheduleBurst = (startOffset: number, dur: number) => {
          const osc1 = ctx.createOscillator();
          const osc2 = ctx.createOscillator();
          const gain = ctx.createGain();
          osc1.type = 'triangle';
          osc2.type = 'sine';
          osc1.frequency.setValueAtTime(440, now + startOffset);
          osc2.frequency.setValueAtTime(480, now + startOffset);
          gain.gain.setValueAtTime(0.001, now + startOffset);
          gain.gain.linearRampToValueAtTime(1.0, now + startOffset + 0.02);
          gain.gain.setValueAtTime(1.0, now + startOffset + dur - 0.02);
          gain.gain.linearRampToValueAtTime(0.001, now + startOffset + dur);
          osc1.connect(gain);
          osc2.connect(gain);
          gain.connect(ctx.destination);
          osc1.start(now + startOffset);
          osc2.start(now + startOffset);
          osc1.stop(now + startOffset + dur + 0.01);
          osc2.stop(now + startOffset + dur + 0.01);
        };
        scheduleBurst(0, 0.52);
        scheduleBurst(0.7, 0.65);
      } catch {
        // Ignore playback error
      }
    };

    playDoubleRing();
    fallbackIntervalId = window.setInterval(playDoubleRing, 2400);
  } catch {
    // Ignore AudioContext init error
  }
}

export function stopRingtone(): void {
  ringtoneActive = false;
  clearGestureUnlock();
  clearFallbackAudio();
  if (activeAudioEl) {
    try {
      activeAudioEl.pause();
      activeAudioEl.currentTime = 0;
      activeAudioEl.removeAttribute('src');
      activeAudioEl.load();
    } catch {
      // Ignore audio cleanup error
    }
    activeAudioEl = null;
  }
}

export function startRingtone(): void {
  if (ringtoneActive) return;
  stopRingtone();
  ringtoneActive = true;

  try {
    const wavUrl = createPhoneRingtoneWavBlobUrl();
    const audio = new Audio(wavUrl);
    audio.loop = true;
    audio.volume = 1.0;
    audio.preload = 'auto';
    activeAudioEl = audio;

    const playPromise = audio.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        if (!ringtoneActive) return;
        // Browser blocked autoplay prior to interaction: unlock on first gesture + try fallback
        clearGestureUnlock();
        gestureUnlockListener = () => {
          if (!ringtoneActive || !activeAudioEl) return;
          activeAudioEl.volume = 1.0;
          void activeAudioEl.play().catch(() => {});
          clearGestureUnlock();
        };
        window.addEventListener('pointerdown', gestureUnlockListener, true);
        window.addEventListener('touchstart', gestureUnlockListener, true);
        window.addEventListener('keydown', gestureUnlockListener, true);
        startFallbackOscillatorRingtone();
      });
    }
  } catch {
    startFallbackOscillatorRingtone();
  }
}

export function stopVibration(): void {
  if (vibrationIntervalId !== null) {
    window.clearInterval(vibrationIntervalId);
    vibrationIntervalId = null;
  }
  try {
    if (
      typeof navigator !== 'undefined' &&
      'vibrate' in navigator &&
      typeof navigator.vibrate === 'function'
    ) {
      navigator.vibrate(0);
    }
  } catch {
    // Ignore vibrate stop error
  }
}

export function startVibration(): void {
  stopVibration();
  if (
    typeof navigator === 'undefined' ||
    !('vibrate' in navigator) ||
    typeof navigator.vibrate !== 'function'
  ) {
    return;
  }

  const pulse = () => {
    try {
      navigator.vibrate([500, 300, 500, 300]);
    } catch {
      // Ignore browser vibrate block
    }
  };

  pulse();
  vibrationIntervalId = window.setInterval(pulse, 1800);
}
