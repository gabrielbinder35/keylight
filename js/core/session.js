// The deterministic heart of a play-through. It knows nothing about audio, MIDI or the screen: give it
// clock times (seconds) and key presses, read back song time, judgments and hints.
//
// Song time is seconds of the song at full tempo. It advances at `tempo` per real second and, in wait
// mode, freezes on a step until that step's notes have been played.
import { tempoMap, measureStarts, indexAtOrBefore, lowerBound } from './music.js';
import { ScoreKeeper, WINDOWS, judgeOffset, starsFor } from './scoring.js';

export const defaultConfig = () => ({
  mode: 'wait', // 'wait' (music waits for you), 'perform' (music keeps going), 'listen' (the app plays)
  hands: 'both', // 'both' | 'R' | 'L'
  tempo: 1,
  windows: WINDOWS.standard,
  loop: null, // [startBeat, endBeat]
  loopSpeedUp: 0, // added to the tempo after each clean pass, up to full speed
  countIn: 4, // beats
  hintDelay: 0.9, // seconds of waiting before the hint keyboard appears
  accompany: true, // play the hand you are not practising
  partialChords: false, // forgive chords the microphone only partly hears: all but one note, or any part three times
  input: 'midi', // 'midi' | 'mic' | 'touch'
  chordTolerance: 0.035, // notes closer together than this are one step
});

const MILESTONES = [25, 50, 100, 200, 500];
const EARLIEST = 0.4; // wait mode: a press more than this many seconds early does not count

export class Session {
  constructor(song, config = {}) {
    this.song = song;
    this.config = { ...defaultConfig(), ...config };
    const c = this.config, map = (this.map = tempoMap(song)), starts = measureStarts(song);
    this.measureTimes = starts.map((b) => map.seconds(b));
    this.timed = song.notes.map((note) => ({
      note, id: note.id, pitch: note.pitch, time: map.seconds(note.start), end: map.seconds(note.start + note.dur),
      measure: indexAtOrBefore(starts, note.start + 1e-9),
    }));
    const mine = (t) => c.mode !== 'listen' && (c.hands === 'both' || c.hands === t.note.hand);
    this.playable = this.timed.filter(mine).sort((a, b) => a.time - b.time || a.pitch - b.pitch);
    this.autoplay = this.timed.filter((t) => !mine(t) && (c.mode === 'listen' || c.accompany));
    this.byId = new Map(this.playable.map((t) => [t.id, t]));

    this.steps = [];
    for (let i = 0; i < this.playable.length;) {
      let j = i;
      while (j + 1 < this.playable.length && this.playable[j + 1].time - this.playable[i].time <= c.chordTolerance) j++;
      const group = this.playable.slice(i, j + 1);
      this.steps.push({
        index: this.steps.length, time: group[0].time, ids: group.map((t) => t.id),
        pitches: [...new Set(group.map((t) => t.pitch))].sort((a, b) => a - b),
      });
      i = j + 1;
    }
    this.firstNoteTime = this.timed.length ? Math.min(...this.timed.slice(0, 1).map((t) => t.time)) : 0;
    this.endTime = this.timed.reduce((m, t) => Math.max(m, t.end), 0) + 0.6;

    this.keeper = new ScoreKeeper({ waits: c.mode === 'wait' });
    this.paused = true;
    this.loopPass = 1;
    this.judged = new Map();
    this.presses = new Map(); // pitch -> real time pressed, for the current step
    this.strikes = new Map(); // pitch -> { count, last }, for the current step
    this.recentMisses = [];
    this.events = [];
    this.wrongDuringWait = false;
    this.lastMilestone = 0;
    // Clock anchor: song = anchorSong + (real - anchorReal) * tempo, unless frozen.
    const from = c.loop ? map.seconds(c.loop[0]) : this.firstNoteTime;
    this.anchorSong = this.pauseSong = from - (map.seconds(c.countIn) - map.seconds(0));
    this.anchorReal = 0;
    this.#resetFrom(c.loop ? from - 0.001 : -Infinity);
  }

  // ---- Clock ----

  get tempo() { return this.config.tempo; }
  get waiting() { return this.frozen !== null && !this.paused; }
  get step() { return this.steps[this.stepCursor] ?? null; }
  songTime(real) {
    if (this.paused) return this.pauseSong;
    return this.frozen ?? this.anchorSong + (real - this.anchorReal) * this.tempo;
  }
  /** When a song time will be reached if nothing freezes in between. */
  realTime(song) { return this.anchorReal + (song - (this.frozen ?? this.anchorSong)) / this.tempo; }
  progress(real) {
    const span = this.endTime - this.firstNoteTime;
    return span > 0 ? Math.max(0, Math.min(1, (this.songTime(real) - this.firstNoteTime) / span)) : 0;
  }
  start(real) {
    if (!this.paused) return;
    this.paused = false;
    this.anchorReal = real;
    this.anchorSong = this.frozen ?? this.pauseSong;
    if (this.frozen !== null) this.waitSince = real;
  }
  pause(real) {
    if (this.paused) return;
    this.pauseSong = this.songTime(real);
    this.paused = true;
  }
  setTempo(tempo, real) {
    const s = this.songTime(real);
    this.config.tempo = Math.max(0.2, Math.min(2, tempo));
    if (this.frozen === null && !this.paused) { this.anchorSong = s; this.anchorReal = real; }
  }

  // ---- Input ----

  noteOn(pitch, real) {
    if (this.paused || this.finished || this.config.mode === 'listen') return;
    const s = this.songTime(real);
    if (this.config.mode === 'wait') this.#waitPress(pitch, real, s); else this.#performPress(pitch, s);
  }
  noteOff(pitch, real) {
    // Only matters before a wait-mode chord is due: its notes have to be held together.
    if (this.config.mode !== 'wait' || this.frozen !== null || !(this.step?.pitches.length > 1)) return;
    if (real - this.presses.get(pitch) > 0.25) this.presses.delete(pitch);
  }
  #performPress(pitch, s) {
    const window = this.config.windows.good * this.tempo;
    let best = null;
    for (let k = this.#from(s - window); k < this.playable.length && this.playable[k].time <= s + window; k++) {
      const t = this.playable[k];
      if (t.pitch === pitch && !this.judged.has(t.id) && (!best || Math.abs(t.time - s) < Math.abs(best.time - s))) best = t;
    }
    if (best) {
      const offset = (s - best.time) / this.tempo, j = judgeOffset(this.config.windows, offset);
      this.#judge(best, j === 'ok' ? 'good' : j, offset);
    } else if (!this.#recentlyJudged(pitch, s)) this.#wrong(pitch, s);
  }
  #waitPress(pitch, real, s) {
    const step = this.step;
    if (!step) return;
    if (step.pitches.includes(pitch)) {
      if (this.frozen === null && step.time - s > EARLIEST * this.tempo) return;
      if (!this.presses.has(pitch)) this.presses.set(pitch, real);
      const strike = this.strikes.get(pitch) ?? { count: 0, last: -Infinity };
      if (real - strike.last > 0.2) this.strikes.set(pitch, { count: strike.count + 1, last: real });
      const need = step.pitches.length, have = step.pitches.filter((p) => this.presses.has(p)).length;
      const forgiven = this.config.partialChords && ((need >= 3 && have >= need - 1) || (need > 1 && this.strikes.get(pitch).count >= 3));
      if (have === need || forgiven) this.#completeStep(step, real);
    } else if (!this.#recentlyJudged(pitch, s) && this.#wrong(pitch, s)) this.wrongDuringWait = true;
  }
  #wrong(pitch, s) {
    if (this.config.input === 'mic') return false; // the microphone only listens for expected notes
    this.keeper.recordWrong(pitch, this.measureAt(s));
    this.events.push({ type: 'wrong', pitch });
    return true;
  }
  /** Moves past the step the music is waiting on. Its unplayed notes count as missed. */
  skip(real) {
    if (this.config.mode === 'wait' && this.waiting && this.step) this.#completeStep(this.step, real, true);
  }
  #completeStep(step, real, skipped = false) {
    const due = this.frozen !== null ? this.waitSince : this.realTime(step.time);
    for (const id of step.ids) {
      const t = this.byId.get(id);
      if (skipped && !this.presses.has(t.pitch)) { this.#judge(t, 'miss', null); continue; }
      const offset = (this.presses.get(t.pitch) ?? real) - due;
      this.#judge(t, judgeOffset(this.config.windows, offset), offset);
    }
    this.events.push({ type: 'step', index: step.index });
    this.presses.clear();
    this.strikes.clear();
    this.wrongDuringWait = false;
    this.stepCursor++;
    if (this.frozen !== null) {
      this.anchorSong = step.time;
      this.anchorReal = real;
      this.frozen = this.waitSince = null;
    }
  }

  // ---- Advance ----

  /** Call every frame. Sweeps misses, holds wait-mode steps, restarts loops, notices the end. */
  advance(real) {
    if (this.paused || this.finished) return;
    const c = this.config, loopEnd = c.loop ? this.map.seconds(c.loop[1]) : Infinity;
    let s = this.songTime(real);
    if (c.mode === 'wait' && this.frozen === null && this.step && s >= this.step.time && this.step.time < loopEnd - 1e-6) {
      const arrival = this.realTime(this.step.time);
      this.frozen = this.anchorSong = s = this.step.time;
      this.waitSince = this.anchorReal = arrival;
      this.events.push({ type: 'waiting', index: this.step.index });
    }
    if (c.mode === 'perform') {
      const passed = s >= loopEnd ? loopEnd - 1e-6 : s - c.windows.good * this.tempo;
      for (; this.missCursor < this.playable.length && this.playable[this.missCursor].time < passed; this.missCursor++) {
        const t = this.playable[this.missCursor];
        if (this.judged.has(t.id)) continue;
        this.#judge(t, 'miss', null);
        this.recentMisses.push({ pitch: t.pitch, until: real + 0.7 });
      }
    }
    this.recentMisses = this.recentMisses.filter((m) => m.until >= real);
    if (s >= loopEnd) this.#restartLoop(real);
    else if (!c.loop && s >= this.endTime) { this.finished = true; this.events.push({ type: 'finished' }); }
  }
  #restartLoop(real) {
    const c = this.config, [from, to] = c.loop;
    const inLoop = this.playable.filter((t) => t.note.start >= from - 1e-9 && t.note.start < to - 1e-9);
    const accuracy = inLoop.length ? inLoop.reduce((a, t) => a + (this.keeper.points[this.judged.get(t.id)] ?? 0), 0) / inLoop.length : 0;
    if (c.loopSpeedUp > 0 && accuracy >= 0.9 && c.tempo < 1) c.tempo = Math.min(1, c.tempo + c.loopSpeedUp);
    this.loopPass++;
    const start = this.map.seconds(from), lead = Math.min(this.map.seconds(from + 1) - start, 1);
    this.anchorSong = start - lead;
    this.anchorReal = real;
    this.#resetFrom(start - 0.001);
    this.events.push({ type: 'loop', pass: this.loopPass, tempo: c.tempo, accuracy });
  }
  #resetFrom(s) {
    for (const t of this.playable) if (t.time >= s) this.judged.delete(t.id);
    this.missCursor = this.#from(s);
    this.stepCursor = lowerBound(this.steps, s, (x) => x.time);
    this.autoCursor = lowerBound(this.autoplay, s, (x) => x.time);
    this.presses.clear();
    this.strikes.clear();
    this.frozen = this.waitSince = null;
    this.finished = false;
  }
  #judge(t, judgment, offset) {
    if (this.judged.has(t.id)) return;
    this.judged.set(t.id, judgment);
    this.keeper.record({ id: t.id, pitch: t.pitch, hand: t.note.hand, measure: t.measure, judgment, offset });
    this.events.push({ type: 'judged', id: t.id, pitch: t.pitch, judgment, offset });
    const { combo } = this.keeper;
    if (MILESTONES.includes(combo) && combo !== this.lastMilestone) {
      this.lastMilestone = combo;
      this.events.push({ type: 'milestone', combo });
    }
    if (!combo) this.lastMilestone = 0;
  }

  // ---- Queries ----

  drainEvents() { const e = this.events; this.events = []; return e; }
  measureAt(s) { return indexAtOrBefore(this.measureTimes, s + 1e-9); }

  /** Keys to blink right now. */
  hints(real) {
    if (this.config.mode === 'perform') return [...new Set(this.recentMisses.map((m) => m.pitch))];
    if (this.config.mode !== 'wait' || !this.step || this.frozen === null) return [];
    if (!this.wrongDuringWait && real - this.waitSince < this.config.hintDelay) return [];
    return this.step.pitches.filter((p) => !this.presses.has(p));
  }
  /** Pitches worth listening for around now: tells the microphone what to check. */
  expected(real) {
    if (this.config.mode === 'listen') return [];
    if (this.config.mode === 'wait') return this.step?.pitches ?? [];
    const s = this.songTime(real), w = this.config.windows.good * this.tempo, out = new Set();
    for (let k = lowerBound(this.steps, s - w, (x) => x.time); k < this.steps.length; k++) {
      if (this.steps[k].time > s + w + 0.25 * this.tempo) break;
      for (const p of this.steps[k].pitches) out.add(p);
    }
    return [...out];
  }
  /** Accompaniment starting before song time `to`, each note once, never past a held step. */
  takeAutoplay(to) {
    if (this.config.mode === 'wait' && this.step) to = Math.min(to, this.step.time - 1e-6);
    const from = this.autoCursor;
    while (this.autoCursor < this.autoplay.length && this.autoplay[this.autoCursor].time < to) this.autoCursor++;
    return this.autoplay.slice(from, this.autoCursor);
  }

  #from(s) { return lowerBound(this.playable, s, (t) => t.time); }
  #recentlyJudged(pitch, s) {
    const w = this.config.windows.good * this.tempo * 2;
    for (let k = this.#from(s - w); k < this.playable.length && this.playable[k].time <= s + w; k++) {
      if (this.playable[k].pitch === pitch && this.judged.has(this.playable[k].id)) return true;
    }
    return false;
  }

  result(seconds) {
    const k = this.keeper, c = this.config, accuracy = k.accuracy;
    const offsetsMs = k.records.filter((r) => r.offset !== null).map((r) => r.offset * 1000), n = offsetsMs.length;
    const meanMs = n ? offsetsMs.reduce((a, b) => a + b, 0) / n : 0;
    const spreadMs = n > 1 ? Math.sqrt(offsetsMs.reduce((a, b) => a + (b - meanMs) ** 2, 0) / (n - 1)) : 0;
    const mistakes = new Map(), first = this.song.pickup > 0 ? 0 : 1;
    const bad = k.records.filter((r) => r.judgment === 'miss' || r.judgment === 'ok');
    for (const r of [...bad, ...k.wrongNotes]) mistakes.set(r.measure, (mistakes.get(r.measure) ?? 0) + 1);
    return {
      songId: this.song.id, mode: c.mode, hands: c.hands, tempo: c.tempo, input: c.input, accuracy, score: k.score,
      maxCombo: k.maxCombo, totalNotes: this.playable.length, perfect: k.count('perfect'), great: k.count('great'),
      good: k.count('good'), ok: k.count('ok'), misses: k.count('miss'), wrong: k.wrongNotes.length,
      meanMs, spreadMs, offsetsMs, fullCombo: k.fullCombo, stars: starsFor(accuracy, k.fullCombo, c.tempo, c.mode), seconds,
      trouble: [...mistakes].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([m]) => m + first),
    };
  }
}
