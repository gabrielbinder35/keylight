// Keylight's compact text notation, used by the built-in songs and by the sheet music reader.
// A voice is tokens separated by spaces: PITCHES:DURATION[:fFINGERS][~]
//   C4:1   C4+E4+G4:2:f135   r:0.5   F4:1~ (tied into the next F4)   "|" separates measures
import { LOWEST, HIGHEST, parsePitch, pitchName, makeSong, measureBeats, tsName, ts } from './music.js';
import { isChordSymbol } from './chords.js';

export function parseDuration(s) {
  const t = s.trim();
  const m = /^([whqesx])([.t]*)$/.exec(t);
  if (m) {
    const base = { w: 4, h: 2, q: 1, e: 0.5, s: 0.25, x: 0.125 }[m[1]];
    let value = base, dot = base / 2;
    for (const c of m[2]) { if (c === '.') { value += dot; dot /= 2; } else value *= 2 / 3; }
    return value;
  }
  const f = /^(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)$/.exec(t);
  if (f) return +f[2] ? f[1] / f[2] : null;
  return /^\d*\.?\d+$/.test(t) ? Number(t) : null;
}

/** Returns { pitches, dur, fingers, tied } or { error }. An empty pitch list is a rest. */
export function parseToken(raw) {
  let text = raw.trim();
  const tied = text.endsWith('~');
  if (tied) text = text.slice(0, -1);
  const [names, durText, fingerText] = text.split(':');
  if (durText === undefined) return { error: `"${raw}": expected PITCH:DURATION` };
  const dur = parseDuration(durText);
  if (!(dur > 0 && dur <= 64)) return { error: `"${raw}": bad duration` };
  if (fingerText !== undefined && !/^f/i.test(fingerText)) return { error: `"${raw}": unknown field` };
  const fingers = [...(fingerText ?? '').slice(1)].map(Number).filter((f) => f >= 1 && f <= 5);
  if (/^r(est)?$/i.test(names)) return { pitches: [], dur, fingers: [], tied: false };
  const pitches = names.split('+').map(parsePitch);
  if (pitches.includes(null)) return { error: `"${raw}": unknown pitch` };
  return { pitches, dur, fingers, tied };
}

const fmt = (x) => String(Math.round(x * 1000) / 1000);

/**
 * Builds a song from measures { number, timeSig, fifths, tempo, right: [voice], left: [voice], chords, section }
 * and lists every voice that does not add up.
 */
export function buildSong({ id, title, artist = '', measures, timeSig = ts(4, 4), fifths = 0, tempo, pickup = false, source = 'builtIn', importNotes }) {
  const notes = [], issues = [], chords = [], sections = [];
  const tempos = [{ beat: 0, bpm: tempo }], timeSigs = [{ beat: 0, ...timeSig }], keys = [{ beat: 0, fifths, minor: false }];
  const open = new Map(); // notes whose tie is still open
  let current = timeSig, beat = 0, pickupBeats = 0;
  if (!measures.length) issues.push({ measure: 0, message: 'no measures' });

  measures.forEach((m, mi) => {
    const set = (list, entry, same) => {
      if (mi === 0) list[0] = { ...entry, beat: 0 };
      else if (!same(list.at(-1))) list.push({ ...entry, beat });
    };
    if (m.timeSig) {
      current = m.timeSig;
      set(timeSigs, { n: current.n, d: current.d }, (l) => l.n === current.n && l.d === current.d);
    }
    if (m.fifths != null) set(keys, { fifths: m.fifths, minor: false }, (l) => l.fifths === m.fifths);
    if (m.tempo > 0) set(tempos, { bpm: m.tempo }, (l) => Math.abs(l.bpm - m.tempo) < 0.01);
    if (m.section) sections.push({ beat, name: m.section });

    const full = measureBeats(current), isPickup = pickup && mi === 0;
    let longest = 0;
    for (const [hand, voices] of [['R', m.right ?? []], ['L', m.left ?? []]]) {
      voices.forEach((voice, vi) => {
        const where = { measure: m.number, hand, voice: vi };
        let offset = 0, count = 0;
        for (const raw of voice.split(/[\s,]+/).filter(Boolean)) {
          const t = parseToken(raw);
          if (t.error) { issues.push({ ...where, message: t.error }); continue; }
          count++;
          t.pitches.forEach((p, pi) => {
            if (p < LOWEST || p > HIGHEST) { issues.push({ ...where, message: `${pitchName(p)} is off the keyboard` }); return; }
            const key = `${hand}|${vi}|${p}`, prev = open.get(key), start = beat + offset;
            if (prev && Math.abs(prev.start + prev.dur - start) < 0.02) prev.dur += t.dur;
            else {
              const note = { pitch: p, start, dur: t.dur, vel: 80, hand, finger: t.fingers[pi] ?? null };
              notes.push(note);
              open.set(key, note);
            }
            if (!t.tied) open.delete(key);
          });
          offset += t.dur;
        }
        longest = Math.max(longest, offset);
        if (count && !isPickup && Math.abs(offset - full) > 0.02) {
          issues.push({ ...where, message: `adds up to ${fmt(offset)} beats but ${tsName(current)} needs ${fmt(full)}` });
        }
      });
    }
    let length = full;
    if (isPickup) {
      length = longest > 0 ? Math.min(longest, full) : full;
      pickupBeats = length < full - 0.01 ? length : 0;
    }
    for (const item of (m.chords ?? '').split(/\s+/).filter(Boolean)) {
      const [symbol, off] = item.split(':');
      if (isChordSymbol(symbol)) chords.push({ beat: beat + (off ? parseDuration(off) ?? 0 : 0), symbol });
    }
    beat += length;
  });
  const song = makeSong({ id, title, artist, notes, tempos, timeSigs, keys, chords, sections, source, pickup: pickupBeats, importNotes });
  return { song, issues, problemMeasures: [...new Set(issues.map((i) => i.measure))].sort((a, b) => a - b) };
}

export const describeIssue = (i) => `m.${i.measure}${i.hand ? ` ${i.hand}H` : ''}: ${i.message}`;

/** Authoring shortcut: whole-piece strings with "|" bar lines. */
export function buildFromText({ right = '', left = '', chords = '', pickup = false, ...rest }) {
  const split = (s) => s.split('|').map((x) => x.trim()).filter(Boolean);
  const rh = split(right), lh = split(left), ch = chords.split('|').map((x) => x.trim());
  const measures = Array.from({ length: Math.max(rh.length, lh.length) }, (_, i) => ({
    number: pickup ? i : i + 1, right: rh[i] ? [rh[i]] : [], left: lh[i] ? [lh[i]] : [], chords: ch[i] ?? '',
  }));
  return buildSong({ ...rest, measures, pickup });
}
