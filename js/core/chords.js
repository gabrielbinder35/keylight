// Names chords from sounding pitches and recognises written chord symbols.
import { pitchClass, pcName, measureStarts, timeSigAt, measureBeats, prefersFlats } from './music.js';

const TEMPLATES = [
  ['', [0, 4, 7], 1], ['m', [0, 3, 7], 0.98], ['7', [0, 4, 7, 10], 0.9], ['maj7', [0, 4, 7, 11], 0.88],
  ['m7', [0, 3, 7, 10], 0.89], ['dim', [0, 3, 6], 0.85], ['aug', [0, 4, 8], 0.8], ['sus4', [0, 5, 7], 0.84],
  ['sus2', [0, 2, 7], 0.83], ['m7b5', [0, 3, 6, 10], 0.82], ['dim7', [0, 3, 6, 9], 0.81], ['6', [0, 4, 7, 9], 0.78],
  ['m6', [0, 3, 7, 9], 0.77], ['add9', [0, 2, 4, 7], 0.76], ['9', [0, 2, 4, 7, 10], 0.74], ['maj9', [0, 2, 4, 7, 11], 0.72],
  ['m9', [0, 2, 3, 7, 10], 0.72], ['7sus4', [0, 5, 7, 10], 0.75], ['5', [0, 7], 0.7],
];

export function nameChroma(chroma, bass = null, flats = false) {
  const total = chroma.reduce((a, b) => a + b, 0);
  if (total <= 0 || chroma.filter((c) => c > total * 0.04).length < 2) return null;
  let best = null;
  for (let root = 0; root < 12; root++) {
    for (const [suffix, intervals, priority] of TEMPLATES) {
      const tones = intervals.map((i) => (root + i) % 12);
      let covered = 0, missing = 0;
      tones.forEach((t, k) => {
        covered += chroma[t];
        if (chroma[t] <= total * 0.02) missing += k === 0 ? 0.35 : k === 1 ? 0.25 : 0.12;
      });
      let score = ((covered - 1.3 * (total - covered)) / total - missing) * priority;
      if (bass === root) score += 0.08;
      if (!best || score > best.score) best = { root, suffix, score, slash: bass !== null && bass !== root && tones.includes(bass) ? bass : null };
    }
  }
  if (best.score <= 0.2) return null;
  return pcName(best.root, flats) + best.suffix + (best.slash !== null ? '/' + pcName(best.slash, flats) : '');
}

export function nameChord(pitches, flats = false) {
  if (!pitches.length) return null;
  const chroma = new Array(12).fill(0);
  for (const p of pitches) chroma[pitchClass(p)]++;
  return nameChroma(chroma, pitchClass(Math.min(...pitches)), flats);
}

export const isChordSymbol = (s) => /^[A-G]/i.test(s.trim());

/** Chord symbols for songs that carry none. */
export function deriveChords(song) {
  const out = [], flats = prefersFlats(song), starts = measureStarts(song);
  const longest = song.notes.reduce((m, n) => Math.max(m, n.dur), 0);
  let first = 0;
  starts.forEach((ms, i) => {
    const me = starts[i + 1] ?? ms + measureBeats(timeSigAt(song, ms));
    const step = Math.max(1, (me - ms) / 2);
    while (first < song.notes.length && song.notes[first].start < ms - longest) first++;
    for (let b = ms; b < me - 1e-6;) {
      const e = Math.min(me, b + step), chroma = new Array(12).fill(0);
      let low = 200;
      for (let k = first; k < song.notes.length && song.notes[k].start < e; k++) {
        const n = song.notes[k];
        if (n.start + n.dur <= b) continue;
        chroma[pitchClass(n.pitch)] += (Math.min(n.start + n.dur, e) - Math.max(n.start, b)) * (n.hand === 'L' ? 1.5 : 1);
        low = Math.min(low, n.pitch);
      }
      const symbol = nameChroma(chroma, low < 200 ? pitchClass(low) : null, flats);
      if (symbol && out.at(-1)?.symbol !== symbol) out.push({ beat: b, symbol });
      b = e;
    }
  });
  return out;
}
