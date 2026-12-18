// Decides what the app should sound, slightly ahead of the clock, and lays out bar lines and keys.
import {
  measureStarts, timeSigAt, measureBeats, clickBeats, clicksPerMeasure, lowerBound, isBlack, whiteIndex, pitchClass,
  LOWEST, HIGHEST,
} from './music.js';

export function makeClicks(song, map, from, to) {
  const starts = measureStarts(song), out = [];
  const firstBar = song.pickup > 1e-9 ? song.pickup : 0, sig = timeSigAt(song, firstBar);
  // Count backwards from the first full bar: this covers both a pickup and the count-in.
  for (let k = 1; k <= 64; k++) {
    const beat = firstBar - k * clickBeats(sig), time = map.seconds(beat);
    if (time < from) break;
    out.unshift({ time, beat, accent: k % clicksPerMeasure(sig) === 0 });
  }
  starts.forEach((ms, i) => {
    if (ms < firstBar - 1e-9) return;
    const t = timeSigAt(song, ms), end = starts[i + 1] ?? ms + measureBeats(t);
    for (let b = ms, j = 0; b < end - 1e-6; b += clickBeats(t), j++) {
      const time = map.seconds(b);
      if (time >= from && time <= to) out.push({ time, beat: b, accent: j === 0 });
    }
  });
  return out;
}

export class Planner {
  constructor(session, { metronome = false, countInClicks = true, guide = false, lookahead = 0.1 } = {}) {
    this.session = session;
    this.options = { metronome, countInClicks, guide, lookahead };
    const start = session.songTime(0);
    this.clicks = makeClicks(session.song, session.map, Math.min(start, session.firstNoteTime) - 0.01, session.endTime);
    this.reset(start);
  }
  /** Re-positions after a loop restart. The accompaniment cursor lives in the session. */
  reset(song) {
    this.clickCursor = lowerBound(this.clicks, song - 1e-6, (c) => c.time);
    this.guideCursor = lowerBound(this.session.playable, song - 1e-6, (t) => t.time);
    this.recent = [];
  }
  /** Sounds starting before now + lookahead; each is returned exactly once. */
  plan(now) {
    const s = this.session, o = this.options, { loop, mode } = s.config;
    if (s.paused || s.finished) return [];
    const songNow = s.songTime(now), out = [];
    let horizon = songNow + o.lookahead * s.tempo;
    if (mode === 'wait' && s.step) horizon = Math.min(horizon, s.step.time - 1e-6);
    if (loop) horizon = Math.min(horizon, s.map.seconds(loop[1]) - 1e-6);
    const add = (kind, t) => {
      const start = Math.max(now, s.realTime(t.time));
      out.push({ kind, pitch: t.pitch, vel: t.note.vel, start, end: start + Math.max(0.05, (t.end - t.time) / s.tempo), time: t.time });
    };
    for (const t of s.takeAutoplay(horizon)) add('accompany', t);
    for (; this.guideCursor < s.playable.length && s.playable[this.guideCursor].time < horizon; this.guideCursor++) {
      const t = s.playable[this.guideCursor];
      if (o.guide && mode === 'perform' && t.time >= songNow - 0.02) add('guide', t);
    }
    const leadEnd = loop ? s.map.seconds(loop[0]) : s.firstNoteTime;
    for (; this.clickCursor < this.clicks.length && this.clicks[this.clickCursor].time < horizon; this.clickCursor++) {
      const c = this.clicks[this.clickCursor];
      if (c.time < songNow - 0.02) continue; // never play a stale click late
      if (!o.metronome && !(o.countInClicks && c.time < leadEnd - 1e-6)) continue;
      const start = Math.max(now, s.realTime(c.time));
      out.push({ kind: 'click', accent: c.accent, start, end: start + 0.05, time: c.time });
    }
    this.recent = this.recent.filter((x) => x.end >= now - 0.5).concat(out.filter((x) => x.kind !== 'click'));
    return out;
  }
  /** Pitches the app itself is sounding, so the microphone can be sceptical of them. */
  sounding(real, tail = 0.35) {
    return [...new Set(this.recent.filter((x) => x.start <= real + 0.02 && x.end + tail >= real).map((x) => x.pitch))];
  }
}

/** Bar lines, beat lines and chord symbols in song seconds. */
export function gridFor(song, map) {
  const starts = measureStarts(song), first = song.pickup > 1e-9 ? 0 : 1, beats = [];
  starts.forEach((ms, i) => {
    const t = timeSigAt(song, ms), end = starts[i + 1] ?? ms + measureBeats(t);
    for (let x = ms + clickBeats(t); x < end - 1e-6; x += clickBeats(t)) beats.push(map.seconds(x));
  });
  return {
    beats,
    measures: starts.map((b, i) => ({ time: map.seconds(b), beat: b, number: i + first })),
    chords: song.chords.map((c) => ({ time: map.seconds(c.beat), symbol: c.symbol })),
  };
}

// Real keyboards nudge black keys off the exact boundary between their neighbours.
const BLACK_NUDGE = { 1: -0.12, 3: 0.12, 6: -0.16, 8: 0, 10: 0.16 };
export const BLACK_HEIGHT = 0.62;

export class KeyboardLayout {
  constructor([lo, hi], width) {
    lo = Math.max(LOWEST, lo);
    hi = Math.min(HIGHEST, hi);
    this.lo = isBlack(lo) ? lo - 1 : lo;
    this.hi = isBlack(hi) ? hi + 1 : hi;
    this.width = width;
    this.whiteWidth = width / (whiteIndex(this.hi) - whiteIndex(this.lo) + 1);
    this.blackWidth = this.whiteWidth * 0.6;
    this.keys = [];
    for (let p = this.lo; p <= this.hi; p++) this.keys.push(this.#frame(p));
    this.whites = this.keys.filter((k) => !k.black);
    this.blacks = this.keys.filter((k) => k.black);
  }
  #frame(pitch) {
    const wi = whiteIndex(pitch) - whiteIndex(this.lo);
    if (!isBlack(pitch)) return { pitch, x: wi * this.whiteWidth, w: this.whiteWidth, black: false };
    const x = (wi + 1) * this.whiteWidth - this.blackWidth / 2 + BLACK_NUDGE[pitchClass(pitch)] * this.blackWidth;
    return { pitch, x, w: this.blackWidth, black: true };
  }
  frame(p) { return this.keys[p - this.lo] ?? null; }
  /** The key at x, where yFraction runs from 0 at the top of the keys to 1 at the bottom. */
  pitchAt(x, yFraction) {
    if (x < 0 || x >= this.width) return null;
    const black = yFraction < BLACK_HEIGHT && this.blacks.find((k) => x >= k.x && x < k.x + k.w);
    return (black || this.whites[Math.floor(x / this.whiteWidth)])?.pitch ?? null;
  }
}

const down = (p) => p - (isBlack(p - 1) ? 2 : 1), up = (p) => p + (isBlack(p + 1) ? 2 : 1);

/** A comfortable keyboard range around a song's notes. */
export function fitRange(range, minWhite = 15, padding = 2) {
  if (!range) return [48, 72];
  let lo = Math.max(LOWEST, range[0] - padding), hi = Math.min(HIGHEST, range[1] + padding);
  if (isBlack(lo)) lo--;
  if (isBlack(hi)) hi++;
  for (let flip = false; whiteIndex(hi) - whiteIndex(lo) + 1 < minWhite; flip = !flip) {
    if ((flip || lo <= LOWEST) && hi < HIGHEST) hi = up(hi);
    else if (lo > LOWEST) lo = down(lo);
    else break;
  }
  // Starting on a C or an F reads more naturally, when it costs at most two keys.
  for (let i = 0; i < 2 && ![0, 5].includes(pitchClass(lo)) && lo > LOWEST; i++) lo = down(lo);
  return [lo, hi];
}

/** A small window around some keys, for the hint keyboard. */
export function hintRange(pitches) {
  const lo = Math.floor(Math.min(...pitches) / 12) * 12;
  let hi = Math.max(lo + 11, Math.max(...pitches) + 2);
  if (isBlack(hi)) hi++;
  return [Math.max(LOWEST, lo), Math.min(HIGHEST, hi)];
}
