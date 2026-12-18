// Song packs: many songs in one file, grouped by game or album. A pack never touches scores or settings.
import { makeSong } from './music.js';

const round = (x) => Math.round(x * 1e4) / 1e4;

/** Notes are stored as [pitch, start, length, loudness, right hand?, finger?] to keep the file small. */
export function makePack(name, songs) {
  return {
    app: 'keylight', pack: 1, name,
    songs: songs.map((s) => ({ ...s, notes: s.notes.map((n) => [n.pitch, round(n.start), round(n.dur), n.vel ?? 80, n.hand === 'L' ? 0 : 1, ...(n.finger ? [n.finger] : [])]) })),
  };
}

/** Reads a pack and returns { name, songs }. Throws when the file is something else or holds damaged songs. */
export function readPack(data) {
  if (data?.app !== 'keylight' || data.pack !== 1 || !Array.isArray(data.songs)) throw new Error("This isn't a Keylight song file.");
  const now = Date.now();
  const songs = data.songs.map((s, i) => {
    const ok = typeof s?.id === 'string' && typeof s.title === 'string' && Array.isArray(s.notes) && s.notes.length
      && s.notes.every((n) => Array.isArray(n) && n.slice(0, 4).length === 4 && n.every(Number.isFinite));
    if (!ok) throw new Error('This song file is damaged.');
    const notes = s.notes.map(([pitch, start, dur, vel, right, finger]) => ({ pitch, start, dur, vel, hand: right ? 'R' : 'L', finger: finger ?? null }));
    // Newest songs are listed first, so this keeps the pack's own order.
    return { ...makeSong({ ...s, notes, source: 'pack', createdAt: now - i }), group: String(s.group ?? data.name ?? 'Songs') };
  });
  if (!songs.length) throw new Error('This song file is empty.');
  return { name: String(data.name ?? 'Songs'), songs };
}

/** Songs in order of first appearance: [[group name, songs], ...]. Songs without a group are left out. */
export function groupSongs(songs) {
  const groups = new Map();
  for (const s of songs) if (s.group) groups.set(s.group, [...(groups.get(s.group) ?? []), s]);
  return [...groups];
}
