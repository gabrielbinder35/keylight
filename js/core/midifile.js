// Standard MIDI File reader (types 0 and 1), hand splitting, and live MIDI message decoding.
import { makeSong, normalize, estimateKey, measureBeats, timeSigAt, keyAt, tempoMap } from './music.js';
import { deriveChords } from './chords.js';

class Reader {
  constructor(bytes) { this.b = bytes; this.pos = 0; }
  u8() {
    if (this.pos >= this.b.length) throw new Error('The MIDI file is damaged or cut short.');
    return this.b[this.pos++];
  }
  u16() { return (this.u8() << 8) | this.u8(); }
  u32() { return this.u16() * 65536 + this.u16(); }
  varLen() {
    let v = 0;
    for (let i = 0; i < 4; i++) {
      const b = this.u8();
      v = (v << 7) | (b & 0x7f);
      if (!(b & 0x80)) break;
    }
    return v;
  }
  take(n) {
    if (this.pos + n > this.b.length) throw new Error('The MIDI file is damaged or cut short.');
    this.pos += n;
    return this.b.subarray(this.pos - n, this.pos);
  }
  tag() { return String.fromCharCode(...this.take(4)); }
}

const text = (bytes) => new TextDecoder().decode(bytes).replace(/[\x00-\x1f]/g, '').trim();

export function parseMidi(data) {
  let bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes.length > 20 && String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF') {
    for (let i = 4; i < Math.min(bytes.length - 4, 256); i++) {
      if (bytes[i] === 0x4d && bytes[i + 1] === 0x54 && bytes[i + 2] === 0x68 && bytes[i + 3] === 0x64) { bytes = bytes.subarray(i); break; }
    }
  }
  const r = new Reader(bytes);
  if (bytes.length < 14 || r.tag() !== 'MThd') throw new Error("This isn't a MIDI file.");
  const headerLen = r.u32();
  r.u16(); // format
  const trackCount = r.u16(), division = r.u16();
  if (headerLen > 6) r.take(headerLen - 6);
  if (division & 0x8000) throw new Error("This MIDI file uses SMPTE timing, which isn't supported.");
  const tpq = Math.max(1, division);
  const out = { tpq, tracks: [], notes: [], tempos: [], timeSigs: [], keys: [], markers: [], title: null };

  for (let i = 0; r.pos + 8 <= bytes.length && i < trackCount + 8; i++) {
    const tag = r.tag(), len = r.u32(), end = Math.min(r.pos + len, bytes.length);
    if (tag === 'MTrk') readTrack(r, end, out, i);
    r.pos = end;
  }
  for (const k of ['tempos', 'timeSigs', 'keys']) out[k].sort((a, b) => a.tick - b.tick);
  return out;
}

const FAMILIES = ['Piano', 'Bells', 'Organ', 'Guitar', 'Bass', 'Strings', 'Ensemble', 'Brass', 'Reed', 'Flute', 'Lead', 'Pad', 'Effects', 'World', 'Percussion', 'Sounds'];

function readTrack(r, end, out, index) {
  const notes = [], open = new Map(), programs = new Map();
  let tick = 0, running = 0, name = '';
  while (r.pos < end) {
    tick += r.varLen();
    let status = r.u8();
    if (status < 0x80) { r.pos--; status = running; } else if (status < 0xf0) running = status;
    if (status === 0xff) {
      const type = r.u8(), p = r.take(r.varLen());
      if (type === 0x03) { name = text(p); if (index === 0 && name) out.title ??= name; }
      else if (type === 0x06) out.markers.push({ tick, text: text(p) });
      else if (type === 0x51 && p.length === 3) { const us = (p[0] << 16) | (p[1] << 8) | p[2]; if (us) out.tempos.push({ tick, bpm: 6e7 / us }); }
      else if (type === 0x58 && p.length >= 2) out.timeSigs.push({ tick, n: Math.max(1, p[0]), d: 2 ** p[1] });
      else if (type === 0x59 && p.length === 2) out.keys.push({ tick, fifths: (p[0] << 24) >> 24, minor: p[1] === 1 });
      else if (type === 0x2f) break;
      continue;
    }
    if (status === 0xf0 || status === 0xf7) { r.take(r.varLen()); continue; }
    const kind = status & 0xf0, channel = status & 0x0f;
    if (kind === 0x80 || kind === 0x90) {
      const pitch = r.u8() & 0x7f, vel = r.u8() & 0x7f, key = channel * 128 + pitch;
      if (!open.has(key)) open.set(key, []);
      if (kind === 0x90 && vel > 0) open.get(key).push({ tick, vel });
      else {
        const on = open.get(key).shift();
        if (on && tick > on.tick) notes.push({ channel, pitch, vel: on.vel, start: on.tick, end: tick });
      }
    } else if (kind === 0xa0 || kind === 0xb0 || kind === 0xe0) r.take(2);
    else if (kind === 0xc0) { const p = r.u8(); if (!programs.has(channel)) programs.set(channel, p); }
    else if (kind === 0xd0) r.u8();
    else break; // corrupt: skip the rest of this track
  }
  for (const [key, stack] of open) {
    for (const on of stack) notes.push({ channel: key >> 7, pitch: key & 127, vel: on.vel, start: on.tick, end: Math.max(on.tick + out.tpq / 2, Math.min(tick, on.tick + out.tpq * 4)) });
  }
  // Channel 10 is percussion, whichever track it is in.
  const pitched = notes.filter((n) => n.channel !== 9), used = [...new Set(pitched.map((n) => n.channel))].sort((a, b) => a - b);
  // Some files put every instrument in one track, told apart only by channel: list each one separately.
  for (const channel of used.length ? used : [null]) {
    const mine = pitched.filter((n) => n.channel === channel), id = out.tracks.length;
    const program = programs.get(channel) ?? (used.length > 1 ? null : [...programs.values()][0] ?? null);
    const label = name || `Track ${index + 1}`;
    for (const n of mine) n.track = id;
    out.tracks.push({
      id, name: used.length > 1 ? `${label} · ${FAMILIES[(program ?? 0) >> 3]} ${channel + 1}` : label, count: mine.length, program,
      meanPitch: mine.reduce((sum, n) => sum + n.pitch, 0) / Math.max(1, mine.length),
    });
    out.notes.push(...mine);
  }
}

const LEFT = /\b(left|lh|l\.h|bass|links)\b/i, RIGHT = /\b(right|rh|r\.h|treble|melody|rechts)\b/i;

/** Map of track id to 'R', 'L' or 'auto' (split by pitch). Tracks left out are not played. */
export function defaultAssignment(midi) {
  const all = midi.tracks.filter((t) => t.count > 0), piano = all.filter((t) => (t.program ?? 0) < 8);
  const pool = piano.length ? piano : all;
  if (pool.length === 2) {
    let [hi, lo] = [...pool].sort((a, b) => b.meanPitch - a.meanPitch);
    if (RIGHT.test(lo.name) || LEFT.test(hi.name)) [hi, lo] = [lo, hi];
    return { [hi.id]: 'R', [lo.id]: 'L' };
  }
  return Object.fromEntries(pool.map((t) => [t.id, LEFT.test(t.name) ? 'L' : RIGHT.test(t.name) ? 'R' : 'auto']));
}

export function songFromMidi(midi, title, assignment = defaultAssignment(midi)) {
  const beats = (tick) => tick / midi.tpq, fixed = [], auto = [];
  for (const n of midi.notes) {
    const hand = assignment[n.track];
    if (!hand || hand === 'off') continue;
    const note = { pitch: n.pitch, start: beats(n.start), dur: beats(n.end - n.start), vel: n.vel, hand: hand === 'L' ? 'L' : 'R', finger: null };
    (hand === 'auto' ? auto : fixed).push(note);
  }
  const notes = dedupe([...fixed, ...splitHands(auto)]);
  if (!notes.length) throw new Error('No playable notes were found in the tracks you picked.');
  const song = makeSong({
    title, notes, source: 'midi',
    tempos: midi.tempos.length ? midi.tempos.map((t) => ({ beat: beats(t.tick), bpm: t.bpm })) : [{ beat: 0, bpm: 120 }],
    timeSigs: midi.timeSigs.map((t) => ({ beat: beats(t.tick), n: t.n, d: t.d })),
    keys: midi.keys.length ? midi.keys.map((k) => ({ beat: beats(k.tick), fifths: k.fifths, minor: k.minor })) : [estimateKey(notes)],
    sections: midi.markers.map((m) => ({ beat: beats(m.tick), name: m.text })),
  });
  trimSilence(song);
  song.chords = deriveChords(song);
  return song;
}

/** Two tracks doubling the same key at the same moment would ask for an impossible double press. */
function dedupe(notes) {
  const seen = new Map();
  for (const n of notes) {
    const key = `${n.pitch}|${Math.round(n.start * 48)}`, prev = seen.get(key);
    if (prev) prev.dur = Math.max(prev.dur, n.dur); else seen.set(key, n);
  }
  return [...seen.values()];
}

/** Splits one stream of notes between two hands, using reach and where each hand has been. */
export function splitHands(notes, maxSpan = 14) {
  const sorted = [...notes].sort((a, b) => a.start - b.start || a.pitch - b.pitch), out = [];
  let left = 48, right = 67;
  const mid = (g) => (g[0].pitch + g.at(-1).pitch) / 2;
  const mean = (g) => g.reduce((s, n) => s + n.pitch, 0) / g.length;
  for (let i = 0; i < sorted.length;) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1].start - sorted[i].start < 0.06) j++;
    const group = sorted.slice(i, j + 1).sort((a, b) => a.pitch - b.pitch);
    let best = { k: 0, cost: Infinity };
    for (let k = 0; k <= group.length; k++) {
      const l = group.slice(0, k), r = group.slice(k);
      let cost = 0;
      for (const [g, center] of [[l, left], [r, right]]) {
        if (g.length) cost += Math.max(0, g.at(-1).pitch - g[0].pitch - maxSpan) * 10 + Math.abs(mid(g) - center) * 0.6;
      }
      if (!l.length && r[0].pitch < 55) cost += (55 - r[0].pitch) * 0.8;
      if (!r.length && l.at(-1).pitch > 62) cost += (l.at(-1).pitch - 62) * 0.8;
      if (cost < best.cost) best = { k, cost };
    }
    const l = group.slice(0, best.k), r = group.slice(best.k);
    out.push(...l.map((n) => ({ ...n, hand: 'L' })), ...r.map((n) => ({ ...n, hand: 'R' })));
    if (l.length) left = left * 0.6 + mean(l) * 0.4;
    if (r.length) right = right * 0.6 + mean(r) * 0.4;
    if (right - left < 7) { const m = (left + right) / 2; left = m - 4; right = m + 4; }
    i = j + 1;
  }
  return out;
}

/** Shifts the song by whole measures so the first note is in the first one. */
export function trimSilence(song) {
  const measure = measureBeats(timeSigAt(song, 0));
  const shift = Math.floor((song.notes[0]?.start ?? 0) / measure + 1e-9) * measure;
  if (shift < measure) return song;
  const bpm = tempoMap(song).bpm(shift), sig = timeSigAt(song, shift), key = keyAt(song, shift);
  const later = (list) => list.filter((x) => x.beat > shift).map((x) => ({ ...x, beat: x.beat - shift }));
  for (const n of song.notes) n.start -= shift;
  song.tempos = [{ beat: 0, bpm }, ...later(song.tempos)];
  song.timeSigs = [{ ...sig, beat: 0 }, ...later(song.timeSigs)];
  song.keys = [{ ...key, beat: 0 }, ...later(song.keys)];
  song.chords = later(song.chords);
  song.sections = later(song.sections);
  return normalize(song);
}

/** Decodes a live MIDI message into { type: 'on'|'off'|'sustain', ... } or null. */
export function decodeMessage(data) {
  const kind = data[0] & 0xf0;
  if (kind === 0x90 && data[2] > 0) return { type: 'on', pitch: data[1], vel: data[2] };
  if (kind === 0x80 || kind === 0x90) return { type: 'off', pitch: data[1] };
  if (kind === 0xb0 && data[1] === 64) return { type: 'sustain', down: data[2] >= 64 };
  return null;
}
