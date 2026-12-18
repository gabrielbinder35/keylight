// Pitches are MIDI note numbers (60 = middle C). Song time is in quarter-note beats.

export const LOWEST = 21, HIGHEST = 108;
const SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLATS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const LETTERS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const WHITE_IN_OCTAVE = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6];

export const pitchClass = (m) => ((m % 12) + 12) % 12;
export const octave = (m) => Math.floor(m / 12) - 1;
export const isBlack = (m) => [1, 3, 6, 8, 10].includes(pitchClass(m));
export const pcName = (pc, flats = false) => (flats ? FLATS : SHARPS)[pitchClass(pc)];
export const pitchName = (m, flats = false) => pcName(m, flats) + octave(m);
export const frequency = (m) => 440 * 2 ** ((m - 69) / 12);
export const whiteIndex = (m) => (octave(m) + 1) * 7 + WHITE_IN_OCTAVE[pitchClass(m)];

/** Parses "C4", "F#5", "Bb3", "Fx4". Returns null for anything else. */
export function parsePitch(text) {
  const m = /^([A-Ga-g])([#b♯♭nx]*)(-?\d+)$/.exec(text.trim());
  if (!m) return null;
  let alter = 0;
  for (const c of m[2]) alter += { '#': 1, '♯': 1, b: -1, '♭': -1, x: 2 }[c] ?? 0;
  const midi = (Number(m[3]) + 1) * 12 + LETTERS[m[1].toUpperCase()] + alter;
  return midi >= 0 && midi <= 127 ? midi : null;
}

/** Last index whose key is <= x (0 when none is). */
export function indexAtOrBefore(arr, x, key = (v) => v) {
  let lo = 0, hi = arr.length - 1, ans = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (key(arr[mid]) <= x) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

/** First index whose key is >= x. */
export function lowerBound(arr, x, key = (v) => v) {
  let lo = 0, hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (key(arr[mid]) < x) lo = mid + 1; else hi = mid;
  }
  return lo;
}

// ---- Time signatures ({ n, d }) ----

export const ts = (n, d) => ({ n: Math.max(1, n), d: Math.max(1, d) });
export const measureBeats = (t) => (t.n * 4) / t.d;
/** The metronome's beat: the dotted quarter in compound meters such as 6/8. */
export const clickBeats = (t) => (t.d === 8 && t.n % 3 === 0 && t.n > 3 ? 1.5 : 4 / t.d);
export const clicksPerMeasure = (t) => Math.max(1, Math.round(measureBeats(t) / clickBeats(t)));
export const tsName = (t) => `${t.n}/${t.d}`;
export function parseTS(text) {
  const m = /^\s*(\d+)\s*\/\s*(\d+)\s*$/.exec(text ?? '');
  return m && +m[1] > 0 && +m[2] > 0 ? ts(+m[1], +m[2]) : null;
}

// ---- Tempo ----

export class TempoMap {
  constructor(changes) {
    const sorted = changes.filter((c) => c.bpm > 0).sort((a, b) => a.beat - b.beat);
    if (!sorted.length || sorted[0].beat > 0) sorted.unshift({ beat: 0, bpm: sorted[0]?.bpm ?? 120 });
    this.segs = [];
    for (const c of sorted) {
      const prev = this.segs.at(-1);
      const seconds = prev ? prev.seconds + (c.beat - prev.beat) * prev.spb : 0;
      if (prev && Math.abs(c.beat - prev.beat) < 1e-9) this.segs.pop();
      this.segs.push({ beat: c.beat, seconds, spb: 60 / c.bpm });
    }
  }
  seconds(beat) {
    const s = this.segs[indexAtOrBefore(this.segs, beat, (g) => g.beat)];
    return s.seconds + (beat - s.beat) * s.spb;
  }
  beat(seconds) {
    const s = this.segs[indexAtOrBefore(this.segs, seconds, (g) => g.seconds)];
    return s.beat + (seconds - s.seconds) / s.spb;
  }
  bpm(beat) { return 60 / this.segs[indexAtOrBefore(this.segs, beat, (g) => g.beat)].spb; }
}

// ---- Songs ----
// Plain objects, so they can be stored as JSON:
// { id, title, artist, notes: [{ id, pitch, start, dur, vel, hand: 'L'|'R', finger }], tempos: [{ beat, bpm }],
//   timeSigs: [{ beat, n, d }], keys: [{ beat, fifths, minor }], chords: [{ beat, symbol }], sections, pickup,
//   source, importNotes }

export function newId() {
  return globalThis.crypto?.randomUUID?.() ?? `s-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function makeSong(s) {
  return normalize({
    id: s.id ?? newId(), title: s.title || 'Untitled', artist: s.artist ?? '', notes: s.notes ?? [],
    tempos: s.tempos?.length ? s.tempos : [{ beat: 0, bpm: 100 }],
    timeSigs: s.timeSigs?.length ? s.timeSigs : [{ beat: 0, n: 4, d: 4 }],
    keys: s.keys?.length ? s.keys : [{ beat: 0, fifths: 0, minor: false }],
    chords: s.chords ?? [], sections: s.sections ?? [], pickup: s.pickup ?? 0,
    source: s.source ?? 'import', importNotes: s.importNotes ?? '', createdAt: s.createdAt ?? Date.now(),
  });
}

export function normalize(song) {
  song.notes = song.notes
    .filter((n) => n.dur > 1e-6 && n.pitch >= 0 && n.pitch <= 127)
    .sort((a, b) => a.start - b.start || a.pitch - b.pitch)
    .map((n, id) => ({ ...n, id }));
  for (const k of ['tempos', 'timeSigs', 'keys', 'chords', 'sections']) song[k].sort((a, b) => a.beat - b.beat);
  return song;
}

const lastAt = (arr, beat) => {
  for (let i = arr.length - 1; i >= 0; i--) if (arr[i].beat <= beat + 1e-9) return arr[i];
  return null;
};
export const tempoMap = (song) => new TempoMap(song.tempos);
export const timeSigAt = (song, beat) => lastAt(song.timeSigs, beat) ?? ts(4, 4);
export const keyAt = (song, beat) => lastAt(song.keys, beat) ?? { beat: 0, fifths: 0, minor: false };
export const prefersFlats = (song) => (song.keys[0]?.fifths ?? 0) < 0;
export const lengthBeats = (song) => song.notes.reduce((m, n) => Math.max(m, n.start + n.dur), 0);
export const durationSeconds = (song) => tempoMap(song).seconds(lengthBeats(song));
export function pitchRange(notes) {
  if (!notes.length) return null;
  let lo = 127, hi = 0;
  for (const n of notes) { lo = Math.min(lo, n.pitch); hi = Math.max(hi, n.pitch); }
  return [lo, hi];
}

/** Start beat of every measure, pickup included. */
export function measureStarts(song) {
  const starts = song.pickup > 1e-9 ? [0] : [];
  const end = Math.max(lengthBeats(song), song.pickup + 1);
  for (let beat = song.pickup; beat < end - 1e-9 && starts.length < 100000; beat += measureBeats(timeSigAt(song, beat))) starts.push(beat);
  return starts;
}

const MAJORS = ['Cb', 'Gb', 'Db', 'Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F#', 'C#'];
const MINORS = ['Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F#', 'C#', 'G#', 'D#', 'A#'];
export function keyName(k) {
  const i = Math.max(0, Math.min(14, k.fifths + 7));
  return k.minor ? `${MINORS[i]} minor` : `${MAJORS[i]} major`;
}

export const majorScale = (fifths) => [0, 2, 4, 5, 7, 9, 11].map((x) => pitchClass(fifths * 7 + x));

/** 1 (first lesson) to 10 (concert repertoire). */
export function difficulty(song) {
  const nps = song.notes.length / Math.max(1, durationSeconds(song));
  let maxChord = 1;
  for (let i = 0; i < song.notes.length;) {
    let j = i;
    while (j + 1 < song.notes.length && Math.abs(song.notes[j + 1].start - song.notes[i].start) < 0.02) j++;
    maxChord = Math.max(maxChord, j - i + 1);
    i = j + 1;
  }
  const r = pitchRange(song.notes);
  const scale = new Set(majorScale(song.keys[0]?.fifths ?? 0));
  const outside = song.notes.filter((n) => !scale.has(pitchClass(n.pitch))).length / Math.max(1, song.notes.length);
  let score = 1 + Math.min(4.5, nps * 0.6) + (Math.min(maxChord, 6) - 1) * 0.35;
  score += Math.min(1.5, (r ? r[1] - r[0] : 0) / 30) + (new Set(song.notes.map((n) => n.hand)).size > 1 ? 0.6 : 0);
  score += Math.min(0.8, outside * 3);
  return Math.max(1, Math.min(10, Math.round(score)));
}
export const difficultyLabel = (l) => (l <= 2 ? 'Beginner' : l <= 4 ? 'Easy' : l <= 6 ? 'Intermediate' : l <= 8 ? 'Advanced' : 'Expert');

/** Krumhansl-Schmuckler key estimate. */
export function estimateKey(notes) {
  const chroma = new Array(12).fill(0);
  for (const n of notes) chroma[pitchClass(n.pitch)] += n.dur;
  const profiles = [
    [[6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88], false],
    [[6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17], true],
  ];
  const mean = (a) => a.reduce((x, y) => x + y, 0) / 12;
  let best = { s: -Infinity, tonic: 0, minor: false };
  for (let tonic = 0; tonic < 12; tonic++) {
    for (const [profile, minor] of profiles) {
      const p = profile.map((_, i) => profile[pitchClass(i - tonic)]);
      const ma = mean(chroma), mb = mean(p);
      let num = 0, da = 0, db = 0;
      for (let i = 0; i < 12; i++) { num += (chroma[i] - ma) * (p[i] - mb); da += (chroma[i] - ma) ** 2; db += (p[i] - mb) ** 2; }
      const s = da > 0 ? num / Math.sqrt(da * db) : 0;
      if (s > best.s) best = { s, tonic, minor };
    }
  }
  const major = pitchClass(best.minor ? best.tonic + 3 : best.tonic);
  return { beat: 0, fifths: { 0: 0, 7: 1, 2: 2, 9: 3, 4: 4, 11: 5, 6: 6, 5: -1, 10: -2, 3: -3, 8: -4, 1: -5 }[major], minor: best.minor };
}
