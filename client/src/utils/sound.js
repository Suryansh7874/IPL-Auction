let audioCtx = null;

function getCtx() {
  if (typeof window === 'undefined') return null;
  if (!audioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (Ctx) audioCtx = new Ctx();
  }
  if (audioCtx?.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function isMuted() {
  return localStorage.getItem('auction_muted') === '1';
}

export function setMuted(muted) {
  localStorage.setItem('auction_muted', muted ? '1' : '0');
}

function playTone(freq, duration, type = 'sine', gainVal = 0.08, delay = 0) {
  if (isMuted()) return;
  const ctx = getCtx();
  if (!ctx) return;

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, ctx.currentTime + delay);
  gain.gain.setValueAtTime(gainVal, ctx.currentTime + delay);
  gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + delay + duration);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(ctx.currentTime + delay);
  osc.stop(ctx.currentTime + delay + duration);
}

export function playBidSound() {
  playTone(520, 0.09, 'triangle', 0.08, 0);
  playTone(680, 0.12, 'triangle', 0.07, 0.06);
}

export function playTickSound() {
  playTone(880, 0.05, 'sine', 0.05, 0);
}

export function playSoldSound() {
  playTone(523.25, 0.14, 'triangle', 0.1, 0);
  playTone(659.25, 0.14, 'triangle', 0.1, 0.1);
  playTone(783.99, 0.25, 'triangle', 0.12, 0.2);
}
