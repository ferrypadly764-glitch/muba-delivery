// High-volume Web Audio API synthesizer with DynamicsCompressorNode for loud MUBA.JEK alerts
import { ServiceType } from '../types/order';

let sharedAudioCtx: AudioContext | null = null;
let sharedMasterChain: GainNode | null = null;
let unlockRegistered = false;

function getAudioChain(): { ctx: AudioContext; destination: AudioNode } | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) return null;

  if (!sharedAudioCtx) {
    sharedAudioCtx = new AudioCtx();
    const compressor = sharedAudioCtx.createDynamicsCompressor();
    compressor.threshold.setValueAtTime(-20, sharedAudioCtx.currentTime);
    compressor.knee.setValueAtTime(10, sharedAudioCtx.currentTime);
    compressor.ratio.setValueAtTime(16, sharedAudioCtx.currentTime);
    compressor.attack.setValueAtTime(0.001, sharedAudioCtx.currentTime);
    compressor.release.setValueAtTime(0.12, sharedAudioCtx.currentTime);

    const masterGain = sharedAudioCtx.createGain();
    masterGain.gain.setValueAtTime(1.0, sharedAudioCtx.currentTime);

    masterGain.connect(compressor);
    compressor.connect(sharedAudioCtx.destination);
    sharedMasterChain = masterGain;
  }

  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {});
  }

  return {
    ctx: sharedAudioCtx,
    destination: sharedMasterChain || sharedAudioCtx.destination,
  };
}

function registerAudioUnlock(): void {
  if (typeof window === 'undefined' || unlockRegistered) return;
  unlockRegistered = true;

  const unlock = () => {
    const chain = getAudioChain();
    if (chain && chain.ctx.state === 'suspended') {
      chain.ctx.resume().catch(() => {});
    }
  };

  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('touchstart', unlock, { passive: true });
  window.addEventListener('keydown', unlock, { passive: true });
}

registerAudioUnlock();

function triggerHapticAlert(pattern: number[]): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern);
    }
  } catch {
    // Ignore unsupported vibration environments
  }
}

function playLoudNote(
  ctx: AudioContext,
  destination: AudioNode,
  freq: number,
  startOffset: number,
  duration: number,
  primaryType: OscillatorType = 'sawtooth',
  peakGain = 0.72
): void {
  const now = ctx.currentTime + startOffset;

  // Layer 1: Primary bright waveform for maximum phone speaker projection
  const osc1 = ctx.createOscillator();
  const gain1 = ctx.createGain();
  osc1.type = primaryType;
  osc1.frequency.setValueAtTime(freq, now);

  gain1.gain.setValueAtTime(0.0001, now);
  gain1.gain.exponentialRampToValueAtTime(peakGain, now + 0.015);
  gain1.gain.setValueAtTime(peakGain * 0.9, now + Math.max(0.03, duration * 0.65));
  gain1.gain.exponentialRampToValueAtTime(0.0001, now + duration);

  osc1.connect(gain1);
  gain1.connect(destination);

  osc1.start(now);
  osc1.stop(now + duration + 0.03);

  // Layer 2: Upper octave harmonic chime so notification cuts through noisy streets
  const osc2 = ctx.createOscillator();
  const gain2 = ctx.createGain();
  osc2.type = 'triangle';
  osc2.frequency.setValueAtTime(freq * 2, now);

  gain2.gain.setValueAtTime(0.0001, now);
  gain2.gain.exponentialRampToValueAtTime(peakGain * 0.45, now + 0.015);
  gain2.gain.exponentialRampToValueAtTime(0.0001, now + duration);

  osc2.connect(gain2);
  gain2.connect(destination);

  osc2.start(now);
  osc2.stop(now + duration + 0.03);
}

/** VERY LOUD celebratory alert when passenger payment ("SAYA SUDAH BAYAR") succeeds */
export function playPaymentSuccessSound(): void {
  const chain = getAudioChain();
  if (!chain) return;
  const { ctx, destination } = chain;

  triggerHapticAlert([120, 60, 220]);
  playLoudNote(ctx, destination, 783.99, 0.0, 0.14, 'triangle', 0.78); // G5
  playLoudNote(ctx, destination, 987.77, 0.12, 0.14, 'triangle', 0.8); // B5
  playLoudNote(ctx, destination, 1174.66, 0.24, 0.16, 'sawtooth', 0.78); // D6
  playLoudNote(ctx, destination, 1567.98, 0.38, 0.42, 'square', 0.76); // G6
}

/** VERY LOUD dispatch chime when passenger submits BIKE or DELIVERY order */
export function playCustomerOrderSound(serviceType: ServiceType = 'BIKE'): void {
  const chain = getAudioChain();
  if (!chain) return;
  const { ctx, destination } = chain;

  triggerHapticAlert([150, 70, 150, 70, 280]);

  if (serviceType === 'DELIVERY') {
    // Crisp courier dispatch chime
    playLoudNote(ctx, destination, 739.99, 0.0, 0.14, 'square', 0.75); // F#5
    playLoudNote(ctx, destination, 987.77, 0.13, 0.16, 'sawtooth', 0.8); // B5
    playLoudNote(ctx, destination, 1174.66, 0.27, 0.16, 'sawtooth', 0.82); // D6
    playLoudNote(ctx, destination, 1479.98, 0.41, 0.44, 'square', 0.78); // F#6
    return;
  }

  // BIKE dispatch chime
  playLoudNote(ctx, destination, 698.46, 0.0, 0.14, 'sawtooth', 0.78); // F5
  playLoudNote(ctx, destination, 880.0, 0.12, 0.16, 'sawtooth', 0.82); // A5
  playLoudNote(ctx, destination, 1046.5, 0.25, 0.18, 'square', 0.78); // C6
  playLoudNote(ctx, destination, 1396.91, 0.4, 0.44, 'sawtooth', 0.86); // F6
}

/** ULTRA-LOUD Gojek-style double siren-chime when Driver receives BIKE or DELIVERY orders */
export function playDriverIncomingSound(serviceType?: ServiceType): void {
  const chain = getAudioChain();
  if (!chain) return;
  const { ctx, destination } = chain;

  triggerHapticAlert([250, 90, 250, 90, 350]);

  const rootFreq =
    serviceType === 'DELIVERY'
      ? 739.99 // F#5
      : 659.25; // E5

  // Burst 1
  playLoudNote(ctx, destination, rootFreq, 0.0, 0.13, 'sawtooth', 0.86);
  playLoudNote(ctx, destination, rootFreq * 1.334, 0.11, 0.15, 'square', 0.84);
  playLoudNote(ctx, destination, rootFreq * 1.668, 0.23, 0.24, 'sawtooth', 0.88);

  // Burst 2 (louder repeat ring so Driver hears it unmistakably)
  playLoudNote(ctx, destination, rootFreq, 0.54, 0.13, 'sawtooth', 0.88);
  playLoudNote(ctx, destination, rootFreq * 1.334, 0.65, 0.15, 'square', 0.86);
  playLoudNote(ctx, destination, rootFreq * 2.0, 0.78, 0.42, 'sawtooth', 0.92);
}

/** VERY LOUD confirmation bell when driver accepts or completes a BIKE or DELIVERY order */
export function playDriverActionSound(serviceType?: ServiceType): void {
  const chain = getAudioChain();
  if (!chain) return;
  const { ctx, destination } = chain;

  triggerHapticAlert([120, 60, 180]);

  const base =
    serviceType === 'DELIVERY'
      ? 587.33
      : 523.25;

  playLoudNote(ctx, destination, base, 0.0, 0.14, 'sawtooth', 0.76);
  playLoudNote(ctx, destination, base * 1.5, 0.12, 0.16, 'triangle', 0.82);
  playLoudNote(ctx, destination, base * 2.0, 0.25, 0.34, 'square', 0.78);
}
