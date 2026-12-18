// The play screen: ties the session, planner, sound, input and drawing together.
import { h, icon, slider, toggle } from './dom.js';
import { audio, now } from './audio.js';
import { input } from './input.js';
import { settings, saveSettings } from './store.js';
import { Stage, COLORS } from './draw.js';
import { Session } from './core/session.js';
import { Planner, gridFor, fitRange } from './core/planner.js';
import { WINDOWS } from './core/scoring.js';
import { pitchRange, prefersFlats, difficulty } from './core/music.js';

const SKIP_AFTER = 5; // seconds of waiting before the way out appears

/**
 * Runs one play-through inside `root`. Calls `onexit({ reason, seconds, result })` once, where reason is
 * 'finished' or 'quit'; `onrestart` when the player asks to start over.
 */
export function play(root, song, options, { onexit, onrestart }) {
  const session = new Session(song, {
    mode: options.mode, hands: options.hands, tempo: options.tempo, loop: options.loop, loopSpeedUp: options.loopSpeedUp ?? 0,
    input: options.input, windows: WINDOWS[options.input === 'mic' ? 'relaxed' : settings.windows],
    hintDelay: settings.hintDelay, partialChords: options.input === 'mic',
  });
  const planner = new Planner(session, { metronome: settings.metronome, guide: settings.guide });
  const canvas = h('canvas.stage', { role: 'img', 'aria-label': 'Falling notes above a piano keyboard' });
  const score = h('b', {}, '0'), combo = h('span.combo'), bar = h('i'), tempoText = h('span.tempo');
  const skip = h('button.skip', { hidden: true, onclick: () => { skip.hidden = true; session.skip(now()); tick(); } }, 'Skip this one');
  const el = h('main.play', {},
    h('header.hud', {}, h('button.icon', { 'aria-label': 'Pause', onclick: () => pause() }, icon('pause')), h('div.score', {}, score, combo), tempoText),
    h('div.bar', {}, bar), canvas, skip);
  root.replaceChildren(el);

  const stage = new Stage(canvas, {
    session, grid: gridFor(song, session.map), settings, flats: prefersFlats(song),
    range: fitRange(pitchRange(session.config.hands === 'both' || options.mode === 'listen' ? song.notes : session.playable.map((t) => t.note)) ?? pitchRange(song.notes), 15, 1),
  });
  const held = new Map(), lit = new Map(), touches = new Map();
  let raf = 0, timer = 0, done = false, seconds = 0, last = null, menu = null, lock = null, lastWarning = 0;

  const showTempo = () => { tempoText.textContent = `${Math.round(session.tempo * 100)}%`; };
  showTempo();

  function tick() {
    if (done || session.paused) return;
    audio.sync();
    const t = now();
    if (last !== null) seconds += Math.min(1, t - last);
    last = t;
    for (const s of planner.plan(t)) {
      if (s.kind === 'click') { audio.click(s.accent, s.start); continue; }
      audio.note(s.pitch, s.vel, s.start, s.end, s.kind === 'guide' ? 0.22 : options.mode === 'listen' ? 0.7 : 0.45);
      const hand = session.timed.find((n) => n.pitch === s.pitch && n.time === s.time)?.note.hand;
      const color = options.mode === 'listen' ? COLORS[hand] : '#8b93ad';
      if (s.kind !== 'guide') setTimeout(() => !done && lit.set(s.pitch, { color, until: s.end }), Math.max(0, (s.start - now()) * 1000));
    }
    session.advance(t);
    for (const e of session.drainEvents()) handle(e, t);
    if (input.mic) input.expect(session.expected(t), planner.sounding(t));
  }

  function handle(e, t) {
    if (e.type === 'judged') stage.burst(e.pitch, e.judgment, e.offset, t);
    else if (e.type === 'milestone') stage.announce(`${e.combo} combo!`, t);
    else if (e.type === 'loop') {
      planner.reset(session.songTime(t));
      showTempo();
      stage.announce(e.accuracy >= 0.9 ? 'Clean! Again' : 'Again', t);
    } else if (e.type === 'finished') finish('finished');
    if (e.type === 'judged' || e.type === 'wrong') {
      score.textContent = session.keeper.score.toLocaleString();
      const { combo: c, multiplier: m } = session.keeper;
      combo.textContent = c >= 5 ? `${c} combo${m > 1 ? ` ×${m}` : ''}` : '';
    }
  }

  function frame() {
    if (done) return;
    tick();
    if (done) return;
    const t = now();
    for (const [p, v] of lit) if (v.until < t) lit.delete(p);
    stage.draw(t, held, lit);
    skip.hidden = !(session.waiting && options.mode === 'wait' && t - session.waitSince > SKIP_AFTER);
    bar.style.transform = `scaleX(${session.progress(t)})`;
    if (audio.ctx?.state !== 'running' && !session.paused && t - lastWarning > 2) { lastWarning = t; audio.ctx?.resume?.().catch(() => {}); }
    raf = requestAnimationFrame(frame);
  }

  const stopListening = input.listen((e) => {
    if (session.paused || done) return;
    if (e.type === 'off') { held.delete(e.pitch); session.noteOff(e.pitch, e.time); return; }
    const before = session.keeper.wrongNotes.length;
    session.noteOn(e.pitch, e.time);
    const wrong = session.keeper.wrongNotes.length > before;
    held.set(e.pitch, wrong ? COLORS.wrong : COLORS.great);
    if (e.source === 'mic') setTimeout(() => held.delete(e.pitch), 250); // the microphone never reports a release
    tick(); // react now rather than on the next frame
  });

  // ---- On-screen keys (several fingers, with slides) ----

  const keyAt = (e) => {
    const r = canvas.getBoundingClientRect(), y = (e.clientY - r.top - stage.hitY) / stage.keysHeight;
    return y < -0.05 ? null : stage.layout.pitchAt(e.clientX - r.left, Math.max(0, y));
  };
  const press = (id, pitch) => {
    const old = touches.get(id);
    if (old === pitch) return;
    touches.delete(id);
    if (old != null && ![...touches.values()].includes(old)) input.touchUp(old);
    if (pitch != null) { touches.set(id, pitch); input.touchDown(pitch); }
  };
  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (session.paused || options.mode === 'listen' || options.input === 'mic') return;
    const p = keyAt(e);
    if (p !== null) { canvas.setPointerCapture(e.pointerId); press(e.pointerId, p); }
  });
  canvas.addEventListener('pointermove', (e) => touches.has(e.pointerId) && press(e.pointerId, keyAt(e)));
  for (const type of ['pointerup', 'pointercancel']) canvas.addEventListener(type, (e) => press(e.pointerId, null));
  canvas.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });

  // ---- Pause, resume, leave ----

  function pause() {
    if (session.paused || done) return;
    session.pause(now());
    for (const id of [...touches.keys()]) press(id, null);
    audio.flush();
    held.clear(); lit.clear();
    last = null;
    const resumeButton = h('button.primary', { onclick: resume }, icon('play'), 'Resume');
    menu = h('div.pause', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Paused' },
      h('h2', {}, 'Paused'), h('p.dim', {}, song.title),
      h('div.card', {},
        slider('Speed', { min: 25, max: 150, step: 5, value: Math.round(session.tempo * 100), format: (v) => `${v}%` }, (v) => { session.setTempo(v / 100, now()); showTempo(); }),
        toggle('Metronome', null, settings.metronome, (v) => { saveSettings({ metronome: v }); planner.options.metronome = v; })),
      resumeButton,
      h('div.two', {}, h('button.secondary', { onclick: () => { finish('restart'); } }, 'Start over'), h('button.secondary', { onclick: () => finish('quit') }, 'Leave')));
    el.append(menu);
    resumeButton.focus();
  }
  async function resume() {
    await audio.unlock();
    menu?.remove();
    menu = null;
    audio.offset = null;
    audio.sync();
    // Back up a little so there is time to find the keys again.
    if (options.mode !== 'wait') session.pauseSong -= 1.5 * session.tempo;
    session.start(now());
    keepAwake();
  }
  const keepAwake = async () => { try { lock = await navigator.wakeLock?.request('screen'); } catch { /* not allowed right now */ } };
  const onHide = () => { if (document.hidden) pause(); };
  const onKey = (e) => { if (e.key === 'Escape') { if (session.paused) resume(); else pause(); } };
  const observer = new ResizeObserver(() => stage.resize());

  function finish(reason) {
    if (done) return;
    done = true;
    cancelAnimationFrame(raf);
    clearInterval(timer);
    stopListening();
    observer.disconnect();
    document.removeEventListener('visibilitychange', onHide);
    document.removeEventListener('keydown', onKey);
    lock?.release?.().catch(() => {});
    if (reason !== 'finished') audio.flush();
    for (const p of touches.values()) audio.keyUp(p);
    input.expect([]);
    if (reason === 'restart') onrestart(); else onexit({ reason, seconds, result: session.result(seconds), level: difficulty(song) });
  }

  document.addEventListener('visibilitychange', onHide);
  document.addEventListener('keydown', onKey);
  observer.observe(canvas);
  audio.offset = null;
  audio.sync();
  session.start(now() + 0.15);
  timer = setInterval(tick, 25); // keeps sound on time even if drawing falls behind
  raf = requestAnimationFrame(frame);
  keepAwake();
  return { session, pause, finish };
}
