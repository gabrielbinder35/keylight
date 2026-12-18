// Sound output. Piano notes are synthesised once into short recordings, then played with sample accuracy.
// Every time in here is on the app's clock: performance.now() in seconds, meaning when the sound is HEARD.
import { frequency } from './core/music.js';

export const now = () => performance.now() / 1000;

const STEP = 3; // one recording every three semitones, shifted to cover the keys between

/** Additive piano: slightly inharmonic partials, each fading at its own rate, under a two-stage envelope. */
function renderNote(ctx, pitch) {
  const sr = ctx.sampleRate, t = (pitch - 21) / 87, f0 = frequency(pitch), B = 0.00008 * 2 ** (t * 5.5);
  const seconds = 6 - 4 * t, buffer = ctx.createBuffer(1, Math.ceil(seconds * sr), sr), out = buffer.getChannelData(0);
  const t60 = 14 * 0.1 ** (t * 1.05), fast = Math.max(0.25, 1.8 * 0.25 ** t);
  for (let n = 1; n <= 12; n++) {
    const f = n * f0 * Math.sqrt(1 + B * n * n);
    if (f > sr * 0.45) break;
    const amp = (1 / n ** (0.95 + t * 1.5)) * (n === 1 && pitch < 40 ? 0.55 : 1), w = (2 * Math.PI * f) / sr;
    const decay = Math.exp(-6.9 / (Math.max(0.25, t60 / (1 + 0.45 * (n - 1))) * sr));
    // Two strings a hair out of tune give the slow shimmer of a real piano.
    for (const [detune, share] of [[1, 0.62], [1.0006, 0.38]]) {
      const c = 2 * Math.cos(w * detune);
      let a = 0, b = Math.sin(w * detune), g = amp * share;
      for (let i = 0; i < out.length; i++) { out[i] += a * g; const next = c * b - a; a = b; b = next; g *= decay; }
    }
  }
  let hammer = 1, peak = 0;
  const hammerDecay = Math.exp(-1 / (0.004 * sr)), attack = 0.0015 * sr, tail = 0.25 * sr;
  for (let i = 0; i < out.length; i++) {
    const s = i / sr;
    out[i] = out[i] * (0.55 * Math.exp((-6.9 * s) / fast) + 0.45) + (Math.random() - 0.5) * 0.12 * hammer;
    out[i] *= Math.min(1, i / attack) * Math.min(1, (out.length - i) / tail);
    hammer *= hammerDecay;
    peak = Math.max(peak, Math.abs(out[i]));
  }
  for (let i = 0; i < out.length; i++) out[i] *= 0.8 / peak;
  return buffer;
}

function renderClick(ctx, hz) {
  const sr = ctx.sampleRate, buffer = ctx.createBuffer(1, 0.06 * sr, sr), out = buffer.getChannelData(0);
  for (let i = 0; i < out.length; i++) out[i] = Math.sin((2 * Math.PI * hz * i) / sr) * Math.exp(-i / (0.011 * sr)) * Math.min(1, i / 20);
  return buffer;
}

function renderRoom(ctx) {
  const sr = ctx.sampleRate, buffer = ctx.createBuffer(2, 1.3 * sr, sr);
  for (let c = 0; c < 2; c++) {
    const out = buffer.getChannelData(c);
    let low = 0;
    for (let i = 0; i < out.length; i++) { low += 0.35 * (Math.random() * 2 - 1 - low); out[i] = low * Math.exp((-5 * i) / out.length) ** 1.4; }
  }
  return buffer;
}

class AudioOut {
  constructor() { this.ctx = null; this.offset = null; this.samples = new Map(); this.playing = new Set(); this.held = new Map(); }

  /** Must first be called from a tap: phones keep audio off until then. */
  async unlock() {
    if (!this.ctx) {
      // Without this the iPhone's silent switch would mute the app.
      try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* older Safari */ }
      const ctx = (this.ctx = new (window.AudioContext ?? window.webkitAudioContext)({ latencyHint: 'interactive' }));
      this.master = ctx.createGain();
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -10; limiter.ratio.value = 8; limiter.attack.value = 0.002; limiter.release.value = 0.15;
      const room = ctx.createConvolver(), wet = ctx.createGain();
      room.buffer = renderRoom(ctx);
      wet.gain.value = 0.16;
      this.piano = ctx.createGain();
      this.piano.connect(this.master);
      this.piano.connect(room).connect(wet).connect(this.master);
      this.master.connect(limiter).connect(ctx.destination);
      this.clicks = [renderClick(ctx, 1250), renderClick(ctx, 1900)];
      this.setVolume(this.volume ?? 0.8);
      this.ready = this.#renderAll();
    }
    if (this.ctx.state !== 'running') await Promise.race([this.ctx.resume(), new Promise((r) => setTimeout(r, 1000))]);
    await this.ready;
  }
  async #renderAll() {
    for (let p = 22; p <= 109; p += STEP) {
      this.samples.set(p, renderNote(this.ctx, p));
      if (p % 4 === 0) await new Promise((r) => setTimeout(r)); // let the screen breathe
    }
  }
  setVolume(v) { this.volume = v; if (this.master) this.master.gain.value = v; }

  /** Keeps the audio clock lined up with the app's clock. Call every frame. */
  sync() {
    if (this.ctx?.state !== 'running') return;
    // currentTime moves in jumps, so the smallest difference seen is the truest one.
    const d = now() - this.ctx.currentTime;
    if (this.offset === null || d < this.offset || d - this.offset > 0.08) this.offset = d;
    else this.offset += (d - this.offset) * 0.001;
  }
  get latency() {
    const l = this.ctx?.outputLatency || this.ctx?.baseLatency || 0.015;
    return Math.min(0.4, l);
  }
  /** Converts a microphone timestamp on the audio clock to the app's clock. */
  fromAudioClock(t) { return t + (this.offset ?? 0); }
  #at(time) { return Math.max(this.ctx.currentTime, time - (this.offset ?? 0) - this.latency); }

  #start(buffer, rate, gain, at, out) {
    const src = this.ctx.createBufferSource(), env = this.ctx.createGain();
    src.buffer = buffer;
    src.playbackRate.value = rate;
    env.gain.value = gain;
    src.connect(env).connect(out);
    src.start(at);
    const voice = { src, env };
    this.playing.add(voice);
    src.onended = () => { this.playing.delete(voice); env.disconnect(); };
    return voice;
  }
  #release(voice, at, time = 0.07) {
    voice.env.gain.setTargetAtTime(0, at, time);
    voice.src.stop(at + time * 8);
  }
  #voice(pitch, vel, at, level) {
    const root = Math.max(22, Math.min(109, 22 + Math.round((pitch - 22) / STEP) * STEP)), buffer = this.samples.get(root);
    return buffer && this.#start(buffer, 2 ** ((pitch - root) / 12), level * (vel / 127) ** 1.5, at, this.piano);
  }

  note(pitch, vel, start, end, level = 0.55) {
    if (!this.ctx) return;
    const at = this.#at(start), voice = this.#voice(pitch, vel, at, level);
    if (voice) this.#release(voice, Math.max(at + 0.05, this.#at(end)));
  }
  click(accent, start, level = 0.5) {
    if (this.ctx) this.#start(this.clicks[accent ? 1 : 0], 1, accent ? level * 1.3 : level, this.#at(start), this.master);
  }
  /** The player's own keys: they sound immediately and ring until released. */
  keyDown(pitch, vel) {
    if (!this.ctx) return;
    this.keyUp(pitch);
    const voice = this.#voice(pitch, vel, this.ctx.currentTime, 0.75);
    if (voice) this.held.set(pitch, voice);
  }
  keyUp(pitch) {
    const voice = this.held.get(pitch);
    if (voice) this.#release(voice, this.ctx.currentTime);
    this.held.delete(pitch);
  }
  /** Silences everything sounding or scheduled (pause, loop restart, leaving). */
  flush() {
    for (const voice of this.playing) {
      voice.env.gain.cancelScheduledValues(0);
      this.#release(voice, this.ctx.currentTime, 0.015);
    }
    this.held.clear();
  }
}

export const audio = new AudioOut();
