// Canvas drawing: the falling notes, the keyboard under them, and the blinking hint keyboard.
import { KeyboardLayout, hintRange, BLACK_HEIGHT } from './core/planner.js';
import { lowerBound, pcName, pitchName, pitchClass } from './core/music.js';
import { LABELS } from './core/scoring.js';

export const COLORS = {
  R: '#2edbc7', L: '#a873ff', perfect: '#ffcc4d', great: '#2edbc7', good: '#599eff', ok: '#c9cede', miss: '#ff5461',
  hint: '#ff9e33', wrong: '#ff5461', accent: '#599eff',
};
const FONT = 'ui-rounded, "SF Pro Rounded", system-ui, sans-serif';

function round(ctx, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/**
 * Draws a keyboard. `paint(pitch)` returns { color, strength } for lit keys, or null.
 * `label(pitch)` returns text for a key, or null.
 */
export function drawKeyboard(ctx, layout, x0, y0, height, paint, label) {
  for (const k of layout.whites) {
    const x = x0 + k.x, lit = paint(k.pitch);
    ctx.fillStyle = '#eef0f6';
    round(ctx, x + 0.5, y0, k.w - 1, height, Math.min(5, k.w * 0.15));
    ctx.fill();
    if (lit) { ctx.globalAlpha = lit.strength; ctx.fillStyle = lit.color; ctx.fill(); ctx.globalAlpha = 1; }
    const text = label?.(k.pitch);
    if (text && k.w > 9) {
      ctx.fillStyle = lit ? '#10131f' : '#70778f';
      ctx.font = `700 ${Math.min(13, k.w * 0.5)}px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.fillText(text, x + k.w / 2, y0 + height - 8);
    }
  }
  for (const k of layout.blacks) {
    const x = x0 + k.x, h = height * BLACK_HEIGHT, lit = paint(k.pitch);
    ctx.fillStyle = '#141828';
    round(ctx, x, y0 - 2, k.w, h + 2, Math.min(4, k.w * 0.2));
    ctx.fill();
    if (lit) { ctx.globalAlpha = lit.strength; ctx.fillStyle = lit.color; ctx.fill(); ctx.globalAlpha = 1; }
    else { ctx.fillStyle = 'rgba(255,255,255,.09)'; ctx.fillRect(x + k.w * 0.2, y0, k.w * 0.6, h * 0.86); }
  }
}

export class Stage {
  constructor(canvas, { session, grid, range, settings, flats }) {
    Object.assign(this, { canvas, session, grid, range, settings, flats });
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.longest = session.timed.reduce((m, t) => Math.max(m, t.end - t.time), 0);
    this.mine = new Set(session.playable.map((t) => t.id));
    this.bursts = [];
    this.popup = null;
    this.hint = { pitches: [], since: 0, alpha: 0 };
    this.resize();
  }
  resize() {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    const dpr = Math.min(2, window.devicePixelRatio || 1); // sharp enough, and half the work of 3x
    if (!w || !h) return;
    this.w = w; this.h = h;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.layout = new KeyboardLayout(this.range, w);
    this.keysHeight = Math.round(Math.max(84, Math.min(h * 0.3, this.layout.whiteWidth * 5.2, 190)));
    this.hitY = h - this.keysHeight;
    // The song should look equally fast on any screen: about three seconds of music are in view.
    this.pxPerSecond = (this.hitY / 3) * this.settings.noteSpeed;
  }
  burst(pitch, judgment, offset, time) {
    this.bursts.push({ pitch, color: COLORS[judgment], time, big: judgment === 'perfect' });
    if (this.bursts.length > 24) this.bursts.shift();
    const side = offset === null || judgment === 'perfect' || judgment === 'ok' ? '' : offset < 0 ? 'early' : 'late';
    this.popup = { text: LABELS[judgment], side, color: COLORS[judgment], time };
  }
  announce(text, time) { this.popup = { text, side: '', color: '#fff', time, big: true }; }

  draw(t, held, lit) {
    const { ctx, w, hitY, session, layout, settings } = this;
    if (!w) return;
    const s = session.songTime(t), pps = this.pxPerSecond, until = s + hitY / pps, y = (time) => hitY - (time - s) * pps;
    ctx.fillStyle = '#0a0d18';
    ctx.fillRect(0, 0, w, this.h);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w, hitY);
    ctx.clip();

    ctx.fillStyle = 'rgba(0,0,0,.28)';
    for (const k of layout.blacks) ctx.fillRect(k.x, 0, k.w, hitY);
    for (const k of layout.whites) {
      const pc = pitchClass(k.pitch);
      if (pc !== 0 && pc !== 5) continue;
      ctx.fillStyle = pc === 0 ? 'rgba(255,255,255,.08)' : 'rgba(255,255,255,.04)';
      ctx.fillRect(k.x - 0.5, 0, 1, hitY);
    }
    this.#lines(s, until, y);

    const waiting = session.waiting && session.config.mode === 'wait' ? new Set(session.step?.ids) : null;
    const pulse = 0.5 + 0.5 * Math.sin(t * 2 * Math.PI * 1.8);
    for (let i = lowerBound(session.timed, s - this.longest - 0.3, (n) => n.time); i < session.timed.length && session.timed[i].time <= until; i++) {
      const n = session.timed[i];
      if (y(n.time) > -2 && n.end > s - 0.3) this.#note(n, y, waiting?.has(n.id) ? pulse : null);
    }
    this.#burstsAt(t);
    ctx.restore();

    if (settings.chords) this.#chords(s, until, y);

    // The line to play on.
    const line = ctx.createLinearGradient(0, 0, w, 0);
    line.addColorStop(0, COLORS.L); line.addColorStop(0.5, COLORS.accent); line.addColorStop(1, COLORS.R);
    ctx.fillStyle = line;
    ctx.globalAlpha = 0.25; ctx.fillRect(0, hitY - 8, w, 8);
    ctx.globalAlpha = 1; ctx.fillRect(0, hitY - 3, w, 3);

    const hints = new Set(session.hints(t)), next = new Set(session.config.mode === 'wait' ? session.step?.pitches : []);
    const heard = waiting ? session.presses : new Map(); // chord notes already in, while the rest are waited for
    const paint = (p) => {
      if (heard.has(p)) return { color: COLORS.great, strength: 0.85 };
      if (hints.has(p)) return { color: COLORS.hint, strength: 0.35 + 0.65 * pulse };
      if (held.has(p)) return { color: held.get(p), strength: 0.9 };
      if (lit.has(p)) return { color: lit.get(p).color, strength: 0.75 };
      return next.has(p) ? { color: COLORS.accent, strength: 0.28 } : null;
    };
    const label = (p) => (settings.labels === 'all' ? pcName(p, this.flats) : settings.labels === 'c' && pitchClass(p) === 0 ? pitchName(p) : null);
    drawKeyboard(ctx, layout, 0, hitY, this.keysHeight, paint, label);
    this.#hint(t, [...hints], pulse);
    this.#popupAt(t);
  }

  #lines(s, until, y) {
    const { ctx, grid, w } = this;
    ctx.fillStyle = 'rgba(255,255,255,.055)';
    for (let i = lowerBound(grid.beats, s); i < grid.beats.length && grid.beats[i] <= until; i++) ctx.fillRect(0, y(grid.beats[i]), w, 1);
    ctx.font = `600 10px ${FONT}`;
    ctx.textAlign = 'left';
    for (let i = lowerBound(grid.measures, s, (m) => m.time); i < grid.measures.length && grid.measures[i].time <= until; i++) {
      const m = grid.measures[i];
      ctx.fillStyle = 'rgba(255,255,255,.16)';
      ctx.fillRect(0, y(m.time), w, 1);
      ctx.fillStyle = 'rgba(255,255,255,.4)';
      ctx.fillText(String(m.number), 6, y(m.time) - 4);
    }
  }

  #note(n, y, pulse) {
    const { ctx, session, settings } = this, k = this.layout.frame(n.pitch);
    if (!k) return;
    const inset = k.black ? 0.5 : 1.5, x = k.x + inset, w = k.w - 2 * inset, bottom = y(n.time), top = Math.min(y(n.end) + 1.5, bottom - 7);
    const playing = this.mine.has(n.id), listen = session.config.mode === 'listen', judgment = session.judged.get(n.id);
    round(ctx, x, top, w, bottom - top, Math.min(7, w * 0.3));
    if (!playing && !listen) {
      ctx.fillStyle = 'rgba(255,255,255,.14)';
      ctx.fill();
      return;
    }
    ctx.globalAlpha = judgment === 'miss' ? 0.35 : judgment ? 0.5 : k.black ? 0.88 : 1;
    ctx.fillStyle = judgment ? COLORS[judgment] : COLORS[n.note.hand];
    ctx.fill();
    ctx.globalAlpha = 1;
    if (pulse !== null) {
      ctx.strokeStyle = COLORS.hint;
      ctx.globalAlpha = 0.3; ctx.lineWidth = 7 + 4 * pulse; ctx.stroke();
      ctx.globalAlpha = 1; ctx.lineWidth = 2 + pulse; ctx.stroke();
    }
    ctx.fillStyle = 'rgba(8,11,22,.78)';
    ctx.textAlign = 'center';
    let base = bottom - 6;
    if (settings.labels === 'all' && w > 11 && bottom - top > 17) {
      ctx.font = `800 ${Math.min(12, w * 0.52)}px ${FONT}`;
      ctx.fillText(pcName(n.pitch, this.flats), x + w / 2, base);
      base -= 14;
    }
    if (settings.fingers && n.note.finger && w > 11 && base - top > 14) {
      const r = Math.min(8, w * 0.4);
      ctx.beginPath(); ctx.arc(x + w / 2, base - r + 1, r, 0, 2 * Math.PI); ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = `700 ${r * 1.4}px ${FONT}`;
      ctx.fillText(String(n.note.finger), x + w / 2, base - r + 1 + r * 0.5);
    }
  }

  #chords(s, until, y) {
    const { ctx, grid } = this;
    ctx.font = `800 12px ${FONT}`;
    ctx.textAlign = 'left';
    for (let i = lowerBound(grid.chords, s - 0.05, (c) => c.time); i < grid.chords.length && grid.chords[i].time <= until; i++) {
      const c = grid.chords[i], width = ctx.measureText(c.symbol).width + 14, top = y(c.time) - 26;
      ctx.fillStyle = 'rgba(60,92,170,.82)';
      round(ctx, 20, top, width, 20, 10);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.fillText(c.symbol, 27, top + 14);
    }
  }

  #burstsAt(t) {
    const { ctx, hitY } = this;
    this.bursts = this.bursts.filter((b) => t - b.time < 0.5);
    for (const b of this.bursts) {
      const k = Math.max(0, (t - b.time) / 0.5), f = this.layout.frame(b.pitch);
      if (!f) continue;
      const x = f.x + f.w / 2;
      ctx.globalAlpha = 1 - k;
      ctx.strokeStyle = ctx.fillStyle = b.color;
      ctx.lineWidth = 3 * (1 - k) + 0.5;
      ctx.beginPath(); ctx.arc(x, hitY - 3, 8 + 34 * k, 0, 2 * Math.PI); ctx.stroke();
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * 2 * Math.PI + b.pitch, d = 10 + 50 * k;
        ctx.beginPath(); ctx.arc(x + Math.cos(a) * d, hitY - 3 - Math.abs(Math.sin(a)) * d - 10 * k, 3 * (1 - k) + 0.5, 0, 2 * Math.PI); ctx.fill();
      }
      if (b.big) {
        const beam = ctx.createLinearGradient(0, hitY * 0.35, 0, hitY);
        beam.addColorStop(0, 'rgba(255,204,77,0)'); beam.addColorStop(1, 'rgba(255,204,77,.4)');
        ctx.fillStyle = beam;
        ctx.fillRect(x - 13, 0, 26, hitY);
      }
    }
    ctx.globalAlpha = 1;
  }

  /** A close-up of the keys you need, blinking. Wide songs make the real keyboard too small to read. */
  #hint(t, pitches, pulse) {
    const { ctx, w, hitY, hint } = this, show = pitches.length > 0 && this.settings.hintKeyboard !== false && this.session.config.mode === 'wait';
    if (show) {
      if (String(pitches) !== String(hint.pitches)) { hint.pitches = pitches; if (!hint.range || pitches.some((p) => p < hint.range[0] || p > hint.range[1])) hint.range = hintRange(pitches); }
    } else if (hint.alpha === 0) hint.range = null;
    hint.alpha = Math.max(0, Math.min(1, hint.alpha + (show ? 0.12 : -0.15)));
    if (!hint.alpha || !hint.range) return;
    const width = Math.min(w - 32, 440), height = Math.min(112, hitY * 0.34), x = (w - width) / 2, y = hitY - height - 46 + (1 - hint.alpha) * 14;
    ctx.globalAlpha = hint.alpha;
    ctx.fillStyle = 'rgba(22,27,46,.97)';
    round(ctx, x - 10, y - 28, width + 20, height + 38, 18);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,158,51,.65)'; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.fillStyle = COLORS.hint;
    ctx.font = `800 13px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText(`Play ${hint.pitches.map((p) => pitchName(p, this.flats)).join(' + ')}`, w / 2, y - 10);
    const alpha = hint.alpha;
    drawKeyboard(ctx, new KeyboardLayout(hint.range, width), x, y, height,
      (p) => (show && hint.pitches.includes(p) ? { color: COLORS.hint, strength: alpha * (0.25 + 0.75 * pulse) } : null),
      (p) => pcName(p, this.flats));
    ctx.globalAlpha = 1;
  }

  #popupAt(t) {
    const p = this.popup, { ctx, w, hitY } = this;
    const k = p ? (t - p.time) / (p.big ? 1.2 : 0.6) : 1;
    if (k >= 1 || k < 0) return;
    const size = (p.big ? 30 : 24) * (k < 0.12 ? 0.8 + k * 2.5 : 1.1 - k * 0.1);
    ctx.globalAlpha = Math.min(1, (1 - k) * 2.2);
    ctx.textAlign = 'center';
    ctx.fillStyle = p.color;
    ctx.font = `900 ${size}px ${FONT}`;
    ctx.fillText(p.text, w / 2, hitY * 0.3 - k * 14);
    if (p.side) { ctx.font = `700 12px ${FONT}`; ctx.fillStyle = '#c9cede'; ctx.fillText(p.side, w / 2, hitY * 0.3 + 18 - k * 14); }
    ctx.globalAlpha = 1;
  }
}
