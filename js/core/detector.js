// Score-informed piano note detection from the microphone.
//
// Instead of transcribing whatever it hears, this answers an easier question many times a second: are the
// notes the song expects right now being struck? Each note is judged by its own overtones: are there peaks at
// the right frequencies, standing clear of the sound around them, and louder than a moment ago? Overtones that
// another expected note would also produce prove nothing, so they are left out. That is what lets every note of
// a chord be heard, however loud the others are. Timing is taken from the attack, not from the confirmation.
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
const unit = (x) => Math.max(0, Math.min(1, x));
const inPiano = (p) => p >= LOWEST && p <= HIGHEST;

// How much each clue counts. Fitted on simulated chords (uneven hands, echo, noise, weak phone bass) so that real
// notes score above zero and unplayed ones below.
const WEIGHTS = { bias: -2.9, overall: 1.87, low: 1.71, best: 0.93, loud: 5.58, versus: 3.8, hidden: -3.53, hiddenLoud: -1.9 };
const AVERAGE = 4; // looks averaged before deciding, about 10 ms apart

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
    this.past = []; // recent spectra, oldest first: what was already sounding before this moment
    this.odd = false;
    this.looks = new Map();
    this.lastUsed = -1e9; // the newest attack that confirmed a note
    this.addedAfter = new Map();
    this.lastConfirmed = new Map();
    this.expected = []; this.suppressed = new Set();
    this.binHz = sampleRate / this.long.size;
    this.nyquist = Math.min(7000, (sampleRate / 2) * 0.9);
  }
  /** The pitches the song expects soon, and those the app itself is sounding (which need more evidence). */
  setExpected(pitches, suppressed = []) {
    this.expected = [...new Set(pitches)].filter(inPiano).sort((a, b) => a - b);
    this.suppressed = new Set(suppressed);
    this.plans = new Map(this.expected.map((p) => {
      const others = this.expected.filter((q) => q !== p);
      const rivals = [p - 2, p - 1, p + 1, p + 2].filter((q) => !this.expected.includes(q));
      const odd = (plan) => ({ ...plan, partials: plan.partials.filter((o) => o.h % 2) });
      const me = this.#plan(p, others), below = odd(this.#plan(p - 12, others));
      return [p, { ...me, rivals: rivals.map((q) => this.#plan(q, others)), odd: odd(me), below: this.expected.includes(p - 12) ? null : below }];
    }));
    for (const p of this.looks.keys()) if (!this.plans.has(p)) { this.looks.delete(p); this.addedAfter.delete(p); }
    for (const p of this.expected) if (!this.looks.has(p)) { this.looks.set(p, []); this.addedAfter.set(p, this.lastUsed); }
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

  /** Which overtones can prove this note, given the other notes expected with it. */
  #plan(p, others) {
    const own = [], shared = [];
    for (let h = 1; h <= 14; h++) {
      const f = partial(p, h);
      if (f > this.nyquist) break;
      const clash = others.some((q) => {
        const k = Math.round(f / frequency(q));
        return k >= 1 && k <= 14 && Math.abs(partial(q, k) - f) < Math.max(1.6 * this.binHz, f * 0.02);
      });
      (clash ? shared : own).push({ h, f });
    }
    // A note an octave or two above another has no overtones of its own, so it can only be judged by the shared ones.
    const hidden = own.length < 3;
    return { hidden, partials: hidden ? [...own, ...shared].sort((a, b) => a.h - b.h).slice(0, 6) : own.slice(0, 8) };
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
    const audible = rms > Math.max(0.0012 * (1.2 - sens), this.noiseFloor * 1.8);
    if (flux > median * 1.6 + 2.5 - 1.5 * sens && audible && this.total - this.lastOnset > 0.04 * sr) this.lastOnset = this.total - this.short.size / 2;

    this.odd = !this.odd;
    if (this.odd) return; // the long spectrum changes slowly: every other step is plenty
    const mag = this.long.magnitudes(scratch), back = Math.round((0.107 * sr) / (2 * this.hop));
    if (this.past.length === back) {
      const before = this.past.shift();
      if (audible) {
        let top = 1e-9;
        for (let i = Math.round(94 / this.binHz); i < 3050 / this.binHz; i++) if (mag[i] > top) top = mag[i];
        for (const p of this.expected) this.#judge(p, mag, before, top, found);
      }
      before.set(mag);
      this.past.push(before);
    } else this.past.push(Float32Array.from(mag));
  }

  #judge(p, mag, before, top, found) {
    const sr = this.sampleRate, plan = this.plans.get(p), looks = this.looks.get(p), w = WEIGHTS;
    const me = this.#clues(plan, mag, before, top);
    const rival = plan.rivals.reduce((m, r) => Math.max(m, this.#clues(r, mag, before, top).overall), 0);
    // A key an octave too high has only the even overtones; one an octave too low adds overtones in between.
    const strength = (part) => this.#clues(part, mag, before, top).overall;
    const wrongOctave = !plan.hidden && ((plan.odd.partials.length > 1 && strength(plan.odd) < 0.35 * me.overall)
      || (plan.below?.partials.length > 1 && strength(plan.below) > 0.8 * me.overall));
    looks.push(wrongOctave ? -4 : w.bias + w.overall * me.overall + w.low * me.low + w.best * me.best + w.loud * me.loud + w.versus * (me.overall - rival)
      + (plan.hidden ? w.hidden + w.hiddenLoud * me.loud : 0));
    if (looks.length > AVERAGE) looks.shift();
    if (looks.length < AVERAGE) return;
    const attacked = this.total - this.lastOnset < 0.22 * sr;
    const needed = 2 * (0.5 - this.sensitivity) + (attacked ? 0 : 1.5) + (this.suppressed.has(p) ? 1.5 : 0);
    if (looks.reduce((a, b) => a + b, 0) / AVERAGE < needed) return;
    const onset = attacked ? this.lastOnset : this.total - this.long.size / 2;
    if (onset - (this.lastConfirmed.get(p) ?? -1e9) < 0.09 * sr) return;
    // The ringing of the previous step must not count towards the next one.
    if (onset < this.addedAfter.get(p) + 0.03 * sr) return;
    this.lastConfirmed.set(p, onset);
    this.lastUsed = Math.max(this.lastUsed, onset);
    found.push({ pitch: p, onset });
  }

  /** Sums up a note's overtones, each from 0 (nothing new there) to 1 (a clear, fresh peak). */
  #clues({ partials }, mag, before, top) {
    if (!partials.length) return { overall: 0, low: 0, best: 0, loud: 0 };
    const fresh = [], loud = [];
    let sum = 0, weights = 0;
    for (const { h, f } of partials) {
      const b = this.#peak(mag, f);
      let e = 0, l = 0;
      if (b > 0) {
        const a = mag[b], around = [];
        for (let i = Math.max(1, b - 9); i <= b + 9; i++) if (Math.abs(i - b) > 2) around.push(mag[i]);
        around.sort((x, y) => x - y);
        const was = Math.max(before[b - 1], before[b], before[b + 1]);
        e = unit(Math.min(Math.log(a / (around[4] * 2 + 1e-9)) / 1.4, Math.log(a / (was * 1.2 + 1e-9)) / 1.1));
        l = e * unit(1 + Math.log(a / top) / 5);
      }
      fresh.push(e);
      loud.push(l);
      sum += e / Math.sqrt(h);
      weights += 1 / Math.sqrt(h);
    }
    const mean = (list, n) => list.slice(0, n).reduce((x, y) => x + y, 0) / Math.min(n, list.length);
    const low = mean(fresh, 3), down = (x, y) => y - x;
    return { overall: sum / weights, low, best: mean(fresh.sort(down), 4), loud: loud.sort(down).slice(0, 3).reduce((x, y) => x + y, 0) / 3 };
  }
  /** The bin of the strongest peak whose true frequency is f, not a neighbouring key's. 0 when there is none. */
  #peak(mag, f) {
    const center = f / this.binHz, reach = Math.max(1.2, center * 0.03);
    let b = 0;
    for (let i = Math.max(2, Math.round(center - reach)); i <= Math.round(center + reach); i++) {
      if (mag[i] >= mag[i - 1] && mag[i] >= mag[i + 1] && (!b || mag[i] > mag[b])) b = i;
    }
    if (!b) return 0;
    const l = Math.log(mag[b - 1] + 1e-9), c = Math.log(mag[b] + 1e-9), r = Math.log(mag[b + 1] + 1e-9), bend = l - 2 * c + r;
    const at = b + (bend < -1e-6 ? (0.5 * (l - r)) / bend : 0);
    return Math.abs(at - center) > Math.max(0.6, center * 0.026) ? 0 : b;
  }
}
