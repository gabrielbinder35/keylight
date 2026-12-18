// Score-informed piano note detection from the microphone.
//
// Instead of transcribing whatever it hears, this answers an easier question many times a second: are the
// notes the song expects right now being struck? A note is confirmed when the energy at its partials jumps,
// beats its semitone neighbours, has the odd harmonics a real note of that pitch has (which rejects octave
// errors), and coincides with an attack. Timing is taken from the attack, not from the confirmation.
import { frequency, LOWEST, HIGHEST } from './music.js';

export class FFT {
  constructor(size) {
    this.size = size;
    this.cos = new Float32Array(size / 2);
    this.sin = new Float32Array(size / 2);
    this.window = new Float32Array(size);
    this.rev = new Uint32Array(size);
    this.re = new Float32Array(size);
    this.im = new Float32Array(size);
    this.mag = new Float32Array(size / 2 + 1);
    const bits = Math.log2(size);
    for (let i = 0; i < size / 2; i++) {
      this.cos[i] = Math.cos((-2 * Math.PI * i) / size);
      this.sin[i] = Math.sin((-2 * Math.PI * i) / size);
    }
    for (let i = 0; i < size; i++) {
      this.window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size);
      let r = 0;
      for (let b = 0; b < bits; b++) r = (r << 1) | ((i >> b) & 1);
      this.rev[i] = r;
    }
  }
  /** Hann-windowed magnitudes (bins 0 to size/2) of `input` starting at `offset`. */
  magnitudes(input, offset = 0) {
    const { size: n, re, im, cos, sin, rev, window, mag } = this;
    for (let i = 0; i < n; i++) { const j = rev[i]; re[j] = input[offset + i] * window[i]; im[j] = 0; }
    for (let len = 2; len <= n; len <<= 1) {
      const half = len >> 1, step = n / len;
      for (let i = 0; i < n; i += len) {
        for (let k = 0, t = 0; k < half; k++, t += step) {
          const a = i + k, b = a + half, c = cos[t], s = sin[t];
          const xr = re[b] * c - im[b] * s, xi = re[b] * s + im[b] * c;
          re[b] = re[a] - xr; im[b] = im[a] - xi;
          re[a] += xr; im[a] += xi;
        }
      }
    }
    for (let i = 0; i <= n / 2; i++) mag[i] = Math.hypot(re[i], im[i]);
    return mag;
  }
}

const inharmonicity = (p) => 0.00006 * 40 ** ((p - 21) / 87);
const partial = (p, h) => h * frequency(p) * Math.sqrt(1 + inharmonicity(p) * h * h);
const inPiano = (p) => p >= LOWEST && p <= HIGHEST;

export class NoteDetector {
  /** `sensitivity` runs from 0 (strict) to 1 (catches soft playing). */
  constructor(sampleRate, { sensitivity = 0.5 } = {}) {
    this.sampleRate = sampleRate;
    this.sensitivity = sensitivity;
    // Keep the analysis windows near 85 ms and 21 ms whatever the sample rate.
    this.long = new FFT(sampleRate > 50000 ? 8192 : 4096);
    this.short = new FFT(this.long.size / 4);
    this.hop = this.short.size / 4;
    this.ring = new Float32Array(this.long.size);
    this.scratch = new Float32Array(this.long.size);
    this.write = 0; this.total = 0; this.sinceHop = 0;
    this.prevLog = new Float32Array(this.short.size / 2 + 1);
    this.flux = [];
    this.lastOnset = -1e9;
    this.noiseFloor = 1e-4;
    this.rms = 0;
    this.history = new Map();
    this.lastConfirmed = new Map();
    this.expected = new Set(); this.suppressed = new Set();
    this.binHz = sampleRate / this.long.size;
    this.nyquist = (sampleRate / 2) * 0.9;
  }
  /** The pitches the song expects soon, and those the app itself is sounding (which need more evidence). */
  setExpected(pitches, suppressed = []) {
    this.expected = new Set([...pitches].filter(inPiano));
    this.suppressed = new Set(suppressed);
  }
  /** Feed mono samples; returns detections as { pitch, onset } with onset in samples since the start. */
  process(samples) {
    const found = [], n = this.ring.length;
    for (let i = 0; i < samples.length; i++) {
      this.ring[this.write] = samples[i];
      this.write = (this.write + 1) % n;
      this.total++;
      if (++this.sinceHop >= this.hop) { this.sinceHop = 0; this.#frame(found); }
    }
    return found;
  }
  #frame(found) {
    const n = this.ring.length, { scratch } = this, sens = this.sensitivity, sr = this.sampleRate;
    scratch.set(this.ring.subarray(this.write));
    scratch.set(this.ring.subarray(0, this.write), n - this.write);

    const shortStart = n - this.short.size;
    let sum = 0;
    for (let i = shortStart; i < n; i++) sum += scratch[i] * scratch[i];
    const rms = (this.rms = Math.sqrt(sum / this.short.size));
    const shortMag = this.short.magnitudes(scratch, shortStart);

    // Attack strength: how much the log spectrum above 200 Hz grew since the last frame.
    const lowBin = Math.floor((200 * this.short.size) / sr);
    let flux = 0;
    for (let i = 0; i < shortMag.length; i++) {
      const v = Math.log1p(100 * shortMag[i]);
      if (i >= lowBin && v > this.prevLog[i]) flux += v - this.prevLog[i];
      this.prevLog[i] = v;
    }
    this.flux.push(flux);
    if (this.flux.length > 40) this.flux.shift();
    const median = [...this.flux].sort((a, b) => a - b)[this.flux.length >> 1];
    this.noiseFloor = rms < this.noiseFloor ? rms : this.noiseFloor * 0.999 + rms * 0.001;
    if (flux > median * 1.6 + 2.5 - 1.5 * sens && rms > Math.max(0.0015 * (1.2 - sens), this.noiseFloor * 2.5)
      && this.total - this.lastOnset > 0.04 * sr) this.lastOnset = this.total - this.short.size / 2;

    if (!this.expected.size) { this.history.clear(); return; }
    const mag = (this.mag = this.long.magnitudes(scratch));
    let level = 1e-6;
    for (let i = 0; i < mag.length; i++) level += Math.sqrt(mag[i]);
    level /= mag.length;

    for (const p of this.history.keys()) if (!this.expected.has(p)) this.history.delete(p);
    for (const p of this.expected) {
      const s = this.#salience(p, [1, 2, 3, 4, 5, 6, 7, 8]), h = this.history.get(p) ?? [];
      h.push(s);
      if (h.length > 12) h.shift();
      this.history.set(p, h);
      if (h.length < 4) continue;
      const rise = (s - Math.min(...h.slice(-9, -1))) / level, quiet = this.suppressed.has(p);
      const riseNeeded = (1.1 - 0.7 * sens) * (quiet ? 2 : 1), levelNeeded = (2 - 1.2 * sens) * (quiet ? 1.6 : 1);
      if (rise <= riseNeeded || s / level <= levelNeeded) continue;

      const others = [...this.expected].filter((q) => q !== p);
      if ([p - 1, p + 1].some((q) => inPiano(q) && !this.expected.has(q) && this.#contrast(p, q, others) < 1.3)) continue;
      // A note an octave above would only supply the even partials.
      const odd = this.#salience(p, [1, 3, 5]);
      if (odd <= 0.3 * s) continue;
      // If the octave below is sounding its own odd partials, p is probably just its second harmonic.
      if (inPiano(p - 12) && !this.expected.has(p - 12) && this.#salience(p - 12, [1, 3, 5], others) > 0.55 * odd) continue;

      const attacked = this.total - this.lastOnset < 0.07 * sr;
      if (!attacked && rise <= riseNeeded * 2.2) continue;
      const onset = attacked ? this.lastOnset : this.total - this.hop * 2 - this.long.size / 4;
      if (onset - (this.lastConfirmed.get(p) ?? -1e9) < 0.09 * sr) continue;
      this.lastConfirmed.set(p, onset);
      found.push({ pitch: p, onset });
    }
  }
  #peak(f) {
    const center = f / this.binHz, width = Math.max(1, center * 0.0204);
    const hi = Math.min(this.mag.length - 1, Math.ceil(center + width));
    let m = 0;
    for (let i = Math.max(1, Math.floor(center - width)); i <= hi; i++) if (this.mag[i] > m) m = this.mag[i];
    return Math.sqrt(m);
  }
  #explained(f, pitches) {
    return pitches.some((q) => {
      for (let h = 1; h <= 6; h++) if (Math.abs(partial(q, h) - f) < Math.max(this.binHz, f * 0.021)) return true;
      return false;
    });
  }
  /** Energy at the given partials of p, ignoring any that the notes in `explainedBy` account for. */
  #salience(p, harmonics, explainedBy = []) {
    let s = 0, count = 0;
    for (const h of harmonics) {
      const f = partial(p, h);
      if (f > this.nyquist) break;
      count++;
      if (!this.#explained(f, explainedBy)) s += this.#peak(f) / h ** 0.35;
    }
    return count ? s / Math.sqrt(count) : 0;
  }
  /** How much better p explains the sound than q, over partials the spectrum can tell apart. */
  #contrast(p, q, others) {
    let P = 0, Q = 0, used = 0;
    for (let h = 1; h <= 12 && used < 6; h++) {
      const fp = partial(p, h), fq = partial(q, h);
      if (fp > this.nyquist || fq > this.nyquist) break;
      if (Math.abs(fp - fq) < 2.2 * this.binHz || this.#explained(fp, others) || this.#explained(fq, others)) continue;
      P += this.#peak(fp); Q += this.#peak(fq); used++;
    }
    return used ? P / Math.max(Q, 1e-6) : 2; // nothing separable: don't block
  }
}
