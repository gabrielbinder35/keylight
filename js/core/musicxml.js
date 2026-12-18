// MusicXML importer (score-partwise; plain .musicxml/.xml or zipped .mxl).
import { makeSong, measureBeats, ts } from './music.js';
import { deriveChords } from './chords.js';

// ---- A small XML reader, so the importer runs the same in the browser and in the tests ----

const ENTITIES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const decode = (s) => s.replace(/&(#x?[\da-f]+|\w+);/gi, (all, e) => {
  if (e[0] !== '#') return ENTITIES[e] ?? all;
  const code = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
});

class Node {
  constructor(name, attrs) { this.name = name; this.attrs = attrs; this.children = []; this.text = ''; }
  child(name) { return this.children.find((c) => c.name === name); }
  all(name) { return this.children.filter((c) => c.name === name); }
  has(name) { return !!this.child(name); }
  value(path) { return path.split('/').reduce((n, p) => n?.child(p), this)?.text.trim(); }
  num(path) { const v = parseFloat(this.value(path)); return Number.isFinite(v) ? v : null; }
}

export function parseXML(source) {
  const root = new Node('#document', {}), stack = [root];
  const token = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<!DOCTYPE(?:[^>[]|\[[\s\S]*?\])*>|<\/([^\s>]+)\s*>|<([^\s/>]+)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>|([^<]+)/g;
  for (const [, cdata, close, open, attrText, selfClose, text] of source.matchAll(token)) {
    if (cdata !== undefined) stack.at(-1).text += cdata;
    else if (text !== undefined) stack.at(-1).text += decode(text);
    else if (close !== undefined) { if (stack.length > 1) stack.pop(); }
    else if (open !== undefined) {
      const attrs = {};
      for (const m of attrText.matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[m[1]] = decode(m[2] ?? m[3]);
      const node = new Node(open, attrs);
      stack.at(-1).children.push(node);
      if (!selfClose) stack.push(node);
    }
  }
  return root.children[0] ?? null;
}

// ---- Zip (for .mxl) ----

const MAX_UNZIPPED = 64 * 1024 * 1024;

async function unzip(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), files = new Map();
  let end = bytes.length - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('bad zip');
  let p = v.getUint32(end + 16, true);
  for (let i = v.getUint16(end + 10, true); i > 0; i--) {
    const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), nameLen = v.getUint16(p + 28, true);
    const local = v.getUint32(p + 42, true), name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen));
    files.set(name, async () => {
      const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
      const raw = bytes.subarray(start, start + size);
      if (method === 0) return new TextDecoder().decode(raw);
      const reader = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
      const decoder = new TextDecoder();
      let out = '', total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return out + decoder.decode();
        total += value.length;
        if (total > MAX_UNZIPPED) throw new Error('too big');
        out += decoder.decode(value, { stream: true });
      }
    });
    p += 46 + nameLen + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return files;
}

async function rootText(bytes) {
  if (!(bytes[0] === 0x50 && bytes[1] === 0x4b)) {
    const utf16 = (bytes[0] === 0xff && bytes[1] === 0xfe) ? 'utf-16le' : (bytes[0] === 0xfe && bytes[1] === 0xff) ? 'utf-16be' : 'utf-8';
    return new TextDecoder(utf16).decode(bytes);
  }
  try {
    const files = await unzip(bytes), container = files.get('META-INF/container.xml');
    const path = container && parseXML(await container())?.child('rootfiles')?.child('rootfile')?.attrs['full-path'];
    const name = files.has(path) ? path : [...files.keys()].find((n) => /\.(musicxml|xml)$/i.test(n) && !n.startsWith('META-INF'));
    return await files.get(name)();
  } catch {
    throw new Error("The compressed MusicXML (.mxl) file couldn't be opened.");
  }
}

// ---- Score ----

const STEPS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const KINDS = {
  major: '', minor: 'm', augmented: 'aug', diminished: 'dim', dominant: '7', 'major-seventh': 'maj7', 'minor-seventh': 'm7',
  'diminished-seventh': 'dim7', 'half-diminished': 'm7b5', 'major-sixth': '6', 'minor-sixth': 'm6', 'dominant-ninth': '9',
  'major-ninth': 'maj9', 'minor-ninth': 'm9', 'suspended-second': 'sus2', 'suspended-fourth': 'sus4', power: '5',
  'dominant-11th': '7', 'dominant-13th': '7',
};
const accidental = (n) => (n > 0 ? '#'.repeat(n) : 'b'.repeat(-n));

function chordSymbol(h) {
  const root = h.value('root/root-step');
  if (!root) return null;
  const bass = h.value('bass/bass-step');
  return root + accidental(Math.round(h.num('root/root-alter') ?? 0)) + (KINDS[h.value('kind')] ?? '')
    + (bass ? '/' + bass + accidental(Math.round(h.num('bass/bass-alter') ?? 0)) : '');
}

const stavesOf = (part) => Math.max(1, ...part.all('measure').flatMap((m) => m.all('attributes')).map((a) => a.num('staves') ?? 1));

export async function importMusicXML(data, fallbackTitle) {
  const root = parseXML(await rootText(data instanceof Uint8Array ? data : new Uint8Array(data)));
  if (root?.name === 'score-timewise') throw new Error("This kind of MusicXML (timewise) isn't supported. Export it again as partwise.");
  if (root?.name !== 'score-partwise') throw new Error("This file isn't MusicXML.");
  const names = Object.fromEntries((root.child('part-list')?.all('score-part') ?? []).map((p) => [p.attrs.id, p.value('part-name') ?? '']));
  const all = root.all('part');
  const piano = all.find((p) => stavesOf(p) >= 2 || /piano|keyboard|klavier/i.test(names[p.attrs.id] ?? ''));
  const parts = piano ? [piano] : all;
  if (!parts.length) throw new Error('No playable notes were found in this score.');

  const order = playOrder(parts[0].all('measure'));
  const score = { notes: [], tempos: [], timeSigs: [], keys: [], chords: [], sections: [], pickup: 0, jumps: false };
  parts.forEach((part, i) => readPart(part, i, parts.length, order, score));
  if (!score.notes.length) throw new Error('No playable notes were found in this score.');
  const { jumps, ...rest } = score;
  const song = makeSong({
    ...rest, source: 'musicxml',
    title: root.value('work/work-title') || root.value('movement-title') || fallbackTitle,
    artist: root.child('identification')?.all('creator').find((c) => c.attrs.type === 'composer')?.text.trim() ?? '',
    importNotes: jumps ? "D.C., D.S. and Coda jumps aren't followed yet, so this plays straight through." : '',
  });
  if (!song.chords.length) song.chords = deriveChords(song);
  return song;
}

function readPart(part, partIndex, partCount, order, score) {
  const measures = part.all('measure'), staves = stavesOf(part), clefs = {}, openTies = new Map(), primary = partIndex === 0;
  let divisions = 1, sig = ts(4, 4), start = 0;
  const put = (list, entry) => {
    const same = list.findIndex((x) => Math.abs(x.beat - entry.beat) < 1e-6);
    if (same >= 0) list[same] = entry; else list.push(entry);
  };

  order.forEach((mi, orderIndex) => {
    const m = measures[mi];
    if (!m) return;
    let cursor = 0, furthest = 0, chordStart = 0;
    for (const el of m.children) {
      const at = start + cursor + (el.num('offset') ?? 0) / divisions;
      if (el.name === 'attributes') {
        divisions = el.num('divisions') || divisions;
        for (const c of el.all('clef')) clefs[c.attrs.number ?? '1'] = c.value('sign');
        const time = el.child('time'), key = el.child('key');
        if (time?.value('beats') && time.num('beat-type')) {
          sig = ts(time.value('beats').split('+').reduce((s, x) => s + (parseInt(x, 10) || 0), 0), time.num('beat-type'));
          if (primary) put(score.timeSigs, { beat: start + cursor, ...sig });
        }
        if (primary && key?.num('fifths') != null) put(score.keys, { beat: start + cursor, fifths: key.num('fifths'), minor: key.value('mode') === 'minor' });
      } else if (el.name === 'backup') cursor = Math.max(0, cursor - (el.num('duration') ?? 0) / divisions);
      else if (el.name === 'forward') cursor += (el.num('duration') ?? 0) / divisions;
      else if (el.name === 'sound' && primary) { if (+el.attrs.tempo > 0) put(score.tempos, { beat: at, bpm: +el.attrs.tempo }); }
      else if (el.name === 'direction' && primary) readDirection(el, at, score, put);
      else if (el.name === 'harmony' && primary) { const symbol = chordSymbol(el); if (symbol) score.chords.push({ beat: at, symbol }); }
      else if (el.name === 'note' && !el.has('grace') && !el.has('cue')) {
        const dur = (el.num('duration') ?? 0) / divisions, isChord = el.has('chord');
        const noteStart = start + (isChord ? chordStart : cursor);
        if (!isChord) chordStart = cursor;
        const p = el.child('pitch');
        if (p && dur > 0) {
          const pitch = ((p.num('octave') ?? 4) + 1) * 12 + (STEPS[p.value('step')] ?? 0) + Math.round(p.num('alter') ?? 0);
          const staff = el.num('staff') ?? 1;
          const hand = staves >= 2 ? (staff >= 2 ? 'L' : 'R') : clefs[1] === 'F' || (partCount > 1 && partIndex > 0) ? 'L' : 'R';
          const ties = [...el.all('tie'), ...(el.child('notations')?.all('tied') ?? [])].map((t) => t.attrs.type);
          const key = `${el.value('voice') ?? 1}|${pitch}`, prev = openTies.get(key);
          if (ties.includes('stop') && prev && Math.abs(prev.start + prev.dur - noteStart) < 0.05) prev.dur += dur;
          else {
            const finger = el.child('notations')?.child('technical')?.num('fingering');
            const vel = el.attrs.dynamics ? Math.max(1, Math.min(127, Math.round(el.attrs.dynamics * 0.9))) : 80;
            const note = { pitch, start: noteStart, dur, vel, hand, finger: finger >= 1 && finger <= 5 ? finger : null };
            score.notes.push(note);
            openTies.set(key, note);
          }
          if (!ties.includes('start')) openTies.delete(key);
        }
        if (!isChord) cursor += dur;
      }
      furthest = Math.max(furthest, cursor);
    }
    let length = measureBeats(sig);
    if (m.attrs.implicit === 'yes' && orderIndex === 0 && furthest > 0 && furthest < length - 1e-6) {
      length = furthest;
      if (primary) score.pickup = furthest;
    } else if (furthest > length + 1e-6) length = furthest; // tolerate over-full measures
    start += length;
  });
}

function readDirection(el, at, score, put) {
  const metronome = el.all('direction-type').map((d) => d.child('metronome')).find(Boolean);
  if (+el.child('sound')?.attrs.tempo > 0) put(score.tempos, { beat: at, bpm: +el.child('sound').attrs.tempo });
  else if (metronome?.num('per-minute') > 0) {
    const unit = { whole: 4, half: 2, quarter: 1, eighth: 0.5 }[metronome.value('beat-unit')] ?? 1;
    put(score.tempos, { beat: at, bpm: metronome.num('per-minute') * unit * (metronome.has('beat-unit-dot') ? 1.5 : 1) });
  }
  for (const d of el.all('direction-type')) {
    if (d.value('rehearsal')) score.sections.push({ beat: at, name: d.value('rehearsal') });
    if (/d\.\s?[cs]\.|coda/i.test(d.value('words') ?? '') || d.has('coda') || d.has('segno')) score.jumps = true;
  }
}

/** Expands simple repeats and first/second endings into the order measures are played. */
export function playOrder(measures) {
  const bars = measures.map(() => ({ forward: false, backward: false, times: 2, endings: [] }));
  let active = [];
  measures.forEach((m, i) => {
    let closing = false;
    for (const line of m.all('barline')) {
      const repeat = line.child('repeat'), ending = line.child('ending');
      if (repeat?.attrs.direction === 'forward') bars[i].forward = true;
      if (repeat?.attrs.direction === 'backward') { bars[i].backward = true; bars[i].times = parseInt(repeat.attrs.times ?? '2', 10) || 2; }
      if (ending?.attrs.type === 'start') active = (ending.attrs.number ?? '1').split(/[,\s]+/).map(Number).filter(Boolean);
      else if (ending) closing = true;
    }
    bars[i].endings = active;
    if (closing) active = [];
  });
  const order = [], done = new Set();
  let start = 0, pass = 1, jumpedFrom = null;
  for (let i = 0, safety = 0; i < bars.length && safety < bars.length * 8; safety++) {
    const b = bars[i];
    if (!b.endings.length && jumpedFrom !== null && i > jumpedFrom) { pass = 1; jumpedFrom = null; start = i; }
    if (b.forward && pass === 1) start = i;
    if (b.endings.length && !b.endings.includes(pass)) { i++; continue; }
    order.push(i);
    if (b.backward && !done.has(i)) {
      if (pass < b.times) { pass++; jumpedFrom = Math.max(jumpedFrom ?? i, i); i = start; continue; }
      done.add(i);
      pass = 1; jumpedFrom = null; start = i + 1;
    }
    i++;
  }
  return order;
}
