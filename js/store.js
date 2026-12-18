// Everything the app remembers, kept on this device: imported songs in IndexedDB, the rest in localStorage.
import { newProfile } from './core/scoring.js';

const read = (key, fallback) => {
  try { return { ...fallback, ...JSON.parse(localStorage.getItem(key) ?? '{}') }; } catch { return fallback; }
};
const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full or blocked */ } };

const DEFAULT_SETTINGS = {
  input: null, // null until chosen: 'midi' | 'mic' | 'touch'
  windows: 'standard', labels: 'all', fingers: true, chords: true, metronome: false, guide: false, echo: false,
  level: 'original', // skill level last chosen for added songs: 'beginner' | 'intermediate' | 'original'
  hintDelay: 0.9, noteSpeed: 1, volume: 0.8, sensitivity: 0.5, unlockAll: false,
  offsets: { midi: 0, mic: 0.03, touch: 0 }, // seconds of input delay to remove, per input
};

export const settings = read('keylight.settings', DEFAULT_SETTINGS);
settings.offsets = { ...DEFAULT_SETTINGS.offsets, ...settings.offsets };
export const profile = read('keylight.profile', newProfile());
export const saveSettings = (changes = {}) => write('keylight.settings', Object.assign(settings, changes));
export const saveProfile = () => write('keylight.profile', profile);

let db;
function open() {
  return (db ??= new Promise((resolve, reject) => {
    const r = indexedDB.open('keylight', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('songs', { keyPath: 'id' });
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => { db = undefined; reject(r.error); };
  }));
}
async function run(mode, fn) {
  const tx = (await open()).transaction('songs', mode), request = fn(tx.objectStore('songs'));
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}
export const loadSongs = async () => (await run('readonly', (s) => s.getAll())).sort((a, b) => b.createdAt - a.createdAt);
export const saveSong = (song) => { navigator.storage?.persist?.().catch(() => {}); return run('readwrite', (s) => s.put(song)); };
/** Saves many songs together: either all of them are stored or none. */
export const saveSongs = (songs) => { navigator.storage?.persist?.().catch(() => {}); return run('readwrite', (s) => songs.map((song) => s.put(song)).at(-1)); };
export const deleteSong = (id) => run('readwrite', (s) => s.delete(id));
