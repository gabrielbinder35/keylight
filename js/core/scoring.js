// Judgments, score, stars, XP, streaks and achievements.

export const POINTS = { perfect: 1, great: 0.8, good: 0.5, ok: 0.3, miss: 0 };
export const LABELS = { perfect: 'Perfect', great: 'Great', good: 'Good', ok: 'OK', miss: 'Miss' };

/** Half-widths of the timing windows, in real seconds whatever the practice tempo. */
export const WINDOWS = {
  relaxed: { perfect: 0.05, great: 0.1, good: 0.18 },
  standard: { perfect: 0.035, great: 0.075, good: 0.13 },
  strict: { perfect: 0.022, great: 0.05, good: 0.09 },
};
export function judgeOffset(w, offset) {
  const a = Math.abs(offset);
  return a <= w.perfect ? 'perfect' : a <= w.great ? 'great' : a <= w.good ? 'good' : 'ok';
}

export class ScoreKeeper {
  /** When the music waits, a right note played late still earns most of its points and keeps the combo. */
  constructor({ waits = false } = {}) {
    this.waits = waits;
    this.points = waits ? { ...POINTS, ok: 0.75 } : POINTS;
    this.records = []; this.wrongNotes = [];
    this.combo = 0; this.maxCombo = 0; this.score = 0;
  }
  get multiplier() { return this.combo < 10 ? 1 : this.combo < 25 ? 2 : this.combo < 50 ? 3 : 4; }
  record(r) {
    this.records.push(r);
    if (r.judgment === 'miss' || (r.judgment === 'ok' && !this.waits)) this.combo = 0;
    else this.maxCombo = Math.max(this.maxCombo, ++this.combo);
    this.score += Math.round(this.points[r.judgment] * 100) * this.multiplier;
  }
  recordWrong(pitch, measure) { this.wrongNotes.push({ pitch, measure }); this.combo = 0; }
  count(j) { return this.records.filter((r) => r.judgment === j).length; }
  /** Wrong notes cost half a note each, so mashing keys never pays. */
  get accuracy() {
    const denom = this.records.length + 0.5 * this.wrongNotes.length;
    return denom ? this.records.reduce((s, r) => s + this.points[r.judgment], 0) / denom : 0;
  }
  get fullCombo() { return this.records.length > 0 && !this.wrongNotes.length && !this.count('miss') && !this.count('ok'); }
}

export function starsFor(accuracy, fullCombo, tempo, mode) {
  let s = accuracy >= 0.98 ? (fullCombo ? 5 : 4) : accuracy >= 0.93 ? 4 : accuracy >= 0.85 ? 3 : accuracy >= 0.72 ? 2 : accuracy >= 0.55 ? 1 : 0;
  if (tempo < 0.999) s = Math.min(s, 3); // stars above 3 need the real tempo
  return mode === 'wait' ? Math.min(s, 4) : s;
}
export function gradeFor(r) {
  if (r.fullCombo && r.accuracy >= 0.97) return 'S+';
  return r.accuracy >= 0.95 ? 'S' : r.accuracy >= 0.88 ? 'A' : r.accuracy >= 0.78 ? 'B' : r.accuracy >= 0.65 ? 'C' : 'D';
}

// ---- Progression ----

export const newProfile = () => ({
  xp: 0, bests: {}, achievements: {}, streak: 0, longestStreak: 0, lastDay: null, seconds: 0, secondsToday: 0,
  notesHit: 0, sessions: 0, goalMinutes: 10, imported: 0,
});
export const xpForLevel = (l) => (l > 1 ? Math.round(120 * (l - 1) ** 1.55) : 0);
export function levelFor(xp) { let l = 1; while (xpForLevel(l + 1) <= xp && l < 200) l++; return l; }
export const levelTitle = (l) => (l < 3 ? 'Newcomer' : l < 6 ? 'Apprentice' : l < 10 ? 'Player' : l < 15 ? 'Performer' : l < 22 ? 'Virtuoso' : l < 30 ? 'Maestro' : 'Legend');
/** Best results by song. Easier versions are saved as "id~level"; a song counts once, with its most stars. */
function bestBySong(p) {
  const out = new Map();
  for (const [id, b] of Object.entries(p.bests)) {
    const song = id.split('~')[0];
    if (b.stars >= (out.get(song)?.stars ?? -1)) out.set(song, b);
  }
  return out;
}
export const bestOf = (p, id) => bestBySong({ bests: Object.fromEntries(['', '~beginner', '~intermediate'].map((l) => id + l).filter((k) => p.bests[k]).map((k) => [k, p.bests[k]])) }).get(id);
export const songsPlayed = (p) => bestBySong(p).size;
export const totalStars = (p) => [...bestBySong(p).values()].reduce((s, b) => s + b.stars, 0);

export const ACHIEVEMENTS = [
  ['first-song', 'First Notes', 'Finish your first song', '🎵', 50],
  ['three-stars', 'Rising Star', 'Earn 3 stars on a song', '⭐', 75],
  ['five-stars', 'Flawless', 'Earn 5 stars on a song', '✨', 200],
  ['full-combo', 'Unbroken', 'Full combo a song', '🔗', 150],
  ['combo-100', 'Centurion', 'Reach a 100-note combo', '🔥', 120],
  ['tight-timing', 'Metronome', 'Average under 15 ms off the beat (50+ notes)', '🎯', 150],
  ['streak-3', 'Habit Forming', 'Practice 3 days in a row', '📅', 60],
  ['streak-7', 'Week Warrior', 'Practice 7 days in a row', '🗓️', 150],
  ['streak-30', 'Devoted', 'Practice 30 days in a row', '👑', 500],
  ['hour', 'Hour of Power', 'Practice for 60 minutes in total', '⏰', 100],
  ['ten-hours', 'Ten Hours In', 'Practice for 10 hours in total', '⌛', 400],
  ['import-1', 'Collector', 'Import your first song', '📥', 40],
  ['import-10', 'Curator', 'Import 10 songs', '📚', 150],
  ['both-hands', 'Ambidextrous', '3 stars with both hands', '👐', 120],
  ['full-speed', 'Up to Speed', 'Clear a song at full tempo', '🐇', 80],
  ['stars-25', 'Constellation', 'Collect 25 stars', '🌟', 150],
  ['stars-100', 'Galaxy', 'Collect 100 stars', '🌌', 400],
  ['notes-1000', 'Thousand Keys', 'Hit 1,000 notes', '🎹', 100],
  ['notes-10000', 'Ten Thousand', 'Hit 10,000 notes', '🎼', 300],
  ['mic-mode', 'Open Mic', 'Finish a song using the microphone', '🎙️', 50],
].map(([id, title, detail, icon, xp]) => ({ id, title, detail, icon, xp }));

export const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** The streak as of today: it lapses once a whole day has been missed. */
export function currentStreak(p, now = new Date()) {
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  return p.lastDay === dayKey(now) || p.lastDay === dayKey(yesterday) ? p.streak : 0;
}

/** Applies a finished performance to the profile (in place) and reports what changed. */
export function applyResult(p, r, level, now = new Date()) {
  const oldLevel = levelFor(p.xp);
  const best = (p.bests[r.songId] ??= { stars: 0, accuracy: 0, score: 0, combo: 0, plays: 0, fullCombo: false, last: 0 });
  const oldStars = best.stars, newBest = r.score > best.score, gains = [];
  const hits = r.perfect + r.great + r.good + r.ok;
  gains.push(['Notes played', Math.max(5, Math.round(hits * (0.6 + level * 0.15) * (0.5 + r.accuracy)))]);
  if (r.stars > oldStars) gains.push(['New stars', (r.stars - oldStars) * 40 * Math.max(1, Math.floor(level / 2))]);
  if (r.fullCombo) gains.push(['Full combo', 50]);
  if (r.mode === 'perform' && r.tempo >= 0.999) gains.push(['Full tempo', 20]);
  if (practiced(p, r.seconds, now)) gains.push(['Daily streak', Math.min(100, 10 * p.streak)]);

  best.plays++;
  best.stars = Math.max(best.stars, r.stars);
  best.accuracy = Math.max(best.accuracy, r.accuracy);
  best.score = Math.max(best.score, r.score);
  best.combo = Math.max(best.combo, r.maxCombo);
  best.fullCombo ||= r.fullCombo;
  best.last = now.getTime();
  p.notesHit += hits;
  p.sessions++;

  const unlocked = unlock(p, {
    'first-song': r.totalNotes > 0, 'three-stars': r.stars >= 3, 'five-stars': r.stars >= 5,
    'full-combo': r.fullCombo && r.totalNotes >= 20, 'combo-100': r.maxCombo >= 100,
    'tight-timing': r.offsetsMs.length >= 50 && Math.abs(r.meanMs) < 15 && r.spreadMs < 35,
    'streak-3': p.streak >= 3, 'streak-7': p.streak >= 7, 'streak-30': p.streak >= 30,
    hour: p.seconds >= 3600, 'ten-hours': p.seconds >= 36000,
    'both-hands': r.hands === 'both' && r.stars >= 3,
    'full-speed': r.tempo >= 0.999 && r.accuracy >= 0.7 && r.mode === 'perform',
    'stars-25': totalStars(p) >= 25, 'stars-100': totalStars(p) >= 100,
    'notes-1000': p.notesHit >= 1000, 'notes-10000': p.notesHit >= 10000, 'mic-mode': r.input === 'mic',
  }, now);
  for (const a of unlocked) gains.push([`${a.icon} ${a.title}`, a.xp]);
  const xp = gains.reduce((s, g) => s + g[1], 0);
  p.xp += xp;
  const newLevel = levelFor(p.xp);
  return { xp, gains, leveledUp: newLevel > oldLevel, level: newLevel, unlocked, newBest, starsGained: Math.max(0, r.stars - oldStars), streak: p.streak };
}

/** Counts practice time, also for runs left early. Returns true when this was the day's first practice. */
export function practiced(p, seconds, now = new Date()) {
  const today = dayKey(now), firstToday = p.lastDay !== today;
  if (firstToday) {
    p.streak = currentStreak(p, now) + 1;
    p.lastDay = today;
    p.secondsToday = 0;
    p.longestStreak = Math.max(p.longestStreak, p.streak);
  }
  p.seconds += seconds;
  p.secondsToday += seconds;
  return firstToday;
}

export function recordImport(p, now = new Date()) {
  p.imported++;
  const got = unlock(p, { 'import-1': p.imported >= 1, 'import-10': p.imported >= 10 }, now);
  for (const a of got) p.xp += a.xp;
  return got;
}

function unlock(p, conditions, now) {
  return ACHIEVEMENTS.filter((a) => {
    if (!conditions[a.id] || p.achievements[a.id]) return false;
    p.achievements[a.id] = now.getTime();
    return true;
  });
}
