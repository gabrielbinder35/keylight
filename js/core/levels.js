// Easier versions of a song, made by leaving notes out. Nothing is added, so the original is always the hardest.
import { tempoMap, measureStarts, timeSigAt, clickBeats, indexAtOrBefore, normalize, difficulty } from './music.js';

// `gap`: least time in seconds between two presses of one hand. `notes`: most keys one hand holds at once.
const RULES = {
  beginner: { R: { gap: 0.32, notes: 1 }, L: { gap: 0.95, notes: 1 }, lowest: 41 },
  intermediate: { R: { gap: 0.17, notes: 2 }, L: { gap: 0.4, notes: 1 }, lowest: 33 },
};
export const LEVELS = [['beginner', 'Beginner'], ['intermediate', 'Intermediate'], ['original', 'Original']];
const TOGETHER = 0.05; // seconds: presses closer than this are one chord

function thinHand(song, notes, hand, rule, map, starts) {
  const right = hand === 'R', groups = [];
  for (const n of notes) {
    const time = map.seconds(n.start), last = groups.at(-1);
    if (last && time - last.time <= TOGETHER) last.notes.push(n); else groups.push({ time, start: n.start, notes: [n] });
  }
  // The tune is the top of the right hand, the bass the bottom of the left.
  let held = null;
  const tune = groups.filter((g) => {
    g.notes.sort((a, b) => (right ? b.pitch - a.pitch : a.pitch - b.pitch));
    const top = g.notes[0];
    // Notes well below a tune note that is still sounding are accompaniment.
    if (right && held && held.start + held.dur > g.start + 0.1 && held.pitch - top.pitch >= 5) return false;
    held = top;
    return true;
  });
  tune.forEach((g, i) => {
    const bar = starts[indexAtOrBefore(starts, g.start + 0.03)] ?? 0, into = Math.max(0, g.start - bar), beat = clickBeats(timeSigAt(song, g.start));
    const on = (unit) => Math.abs(into / unit - Math.round(into / unit)) * unit < 0.06;
    const before = tune[i - 1]?.notes[0].pitch, after = tune[i + 1], pitch = g.notes[0].pitch;
    g.weight = (into < 0.06 ? 2 : 0) + (on(beat) ? 2 : on(beat / 2) ? 0.8 : 0)
      + Math.min(2, (after ? after.time - g.time : 1) * 2) + (before !== undefined && before !== pitch ? 0.7 : 0);
  });
  const kept = [];
  for (const g of [...tune].sort((a, b) => b.weight - a.weight || a.time - b.time)) {
    const i = indexAtOrBefore(kept, g.time, (k) => k.time), at = kept.length && kept[i].time <= g.time ? i + 1 : 0;
    if ((at > 0 && g.time - kept[at - 1].time < rule.gap) || (at < kept.length && kept[at].time - g.time < rule.gap)) continue;
    kept.splice(at, 0, g);
  }
  return kept.flatMap((g, i) => {
    const room = (kept[i + 1]?.start ?? Infinity) - g.start, main = g.notes[0], next = tune[tune.indexOf(g) + 1];
    const cut = next && next !== kept[i + 1]; // something after this note was left out, so let it ring on
    return g.notes.filter((n) => Math.abs(n.pitch - main.pitch) <= 9).slice(0, rule.notes)
      .map((n) => ({ ...n, start: g.start, dur: Math.max(0.1, Math.min(room, cut ? Math.max(n.dur, Math.min(room, 2)) : n.dur)) }));
  });
}

function simplify(song, level) {
  const rule = RULES[level], map = tempoMap(song), starts = measureStarts(song);
  const R = thinHand(song, song.notes.filter((n) => n.hand === 'R'), 'R', rule.R, map, starts);
  const L = thinHand(song, song.notes.filter((n) => n.hand === 'L'), 'L', rule.L, map, starts);
  for (const n of L) while (n.pitch < rule.lowest) n.pitch += 12;
  // Never ask both hands for one key.
  const taken = new Set(R.map((n) => `${n.pitch}|${Math.round(n.start * 12)}`));
  const copy = { ...song, id: `${song.id}~${level}`, of: song, level, notes: [...R, ...L.filter((n) => !taken.has(`${n.pitch}|${Math.round(n.start * 12)}`))] };
  for (const k of ['tempos', 'timeSigs', 'keys', 'chords', 'sections']) copy[k] = [...song[k]];
  return normalize(copy);
}

const made = new WeakMap();
/** The versions worth offering, easiest first, as { level: song }. The original is always there. */
export function versions(song) {
  if (made.has(song)) return made.get(song);
  const out = { original: song };
  let harder = song;
  for (const level of ['intermediate', 'beginner']) {
    const v = simplify(song, level);
    if (v.notes.length < 8 || v.notes.length > harder.notes.length * 0.85 || difficulty(v) >= difficulty(harder)) continue;
    out[level] = harder = v;
  }
  made.set(song, out);
  return out;
}

/** The version for a level, or the next harder one when the song has no such version. */
export function versionFor(song, level) {
  const all = versions(song), from = Math.max(0, LEVELS.findIndex(([l]) => l === level));
  return all[LEVELS.slice(level ? from : 2).map(([l]) => l).find((l) => all[l])];
}
