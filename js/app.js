// Screens around the game: Journey, songs, song setup, results, progress and settings.
import { h, icon, stars, segmented, toggle, slider, toast, sheet, clockText } from './dom.js';
import { audio, now } from './audio.js';
import { input } from './input.js';
import { play } from './play.js';
import { settings, profile, saveSettings, saveProfile, loadSongs, saveSong, saveSongs, deleteSong } from './store.js';
import { TIERS, BUILT_IN } from './core/songs.js';
import { difficulty, difficultyLabel, durationSeconds, keyAt, keyName, measureStarts, measureBeats, timeSigAt, tsName } from './core/music.js';
import { applyResult, bestOf, songsPlayed, practiced, recordImport, gradeFor, totalStars, levelFor, levelTitle, xpForLevel, currentStreak, dayKey, ACHIEVEMENTS } from './core/scoring.js';
import { parseMidi, defaultAssignment, songFromMidi } from './core/midifile.js';
import { importMusicXML } from './core/musicxml.js';
import { readPack, groupSongs } from './core/pack.js';
import { LEVELS, versions, versionFor } from './core/levels.js';

const root = document.getElementById('app');
const isPhone = /iPhone|iPad|Android/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const installed = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
let imported = [];
let tab = 'journey';

const INPUTS = {
  midi: { name: 'MIDI keyboard', detail: 'Best timing. Connect by cable or Bluetooth.' },
  mic: { name: 'Microphone', detail: 'Any piano. Put the phone close to it.' },
  touch: { name: 'On-screen keys', detail: 'Tap the keys on this screen.' },
};

// ---- Frame ----

const TABS = [['journey', 'Journey'], ['songs', 'Songs'], ['progress', 'Progress'], ['settings', 'Settings']];
const SCREENS = { journey, songs: songsScreen, progress, settings: settingsScreen };

function show(...content) {
  document.querySelectorAll('.backdrop').forEach((b) => b.remove());
  root.replaceChildren(...content);
  scrollTo(0, 0);
}
function home(next = tab) {
  tab = next;
  input.stopMic();
  show(h('main.page', {}, SCREENS[tab]()),
    h('nav.tabs', { 'aria-label': 'Main' }, TABS.map(([id, label]) => h('button', { 'aria-current': id === tab ? 'page' : null, onclick: () => home(id) }, icon(id), h('span', {}, label)))));
}
const page = (title, back, ...content) => show(h('main.page.sub', {}, h('header.top', {}, h('button.icon', { 'aria-label': 'Back', onclick: back }, icon('back')), h('h1', {}, title)), ...content));

// ---- Journey ----

/** The version of a song that opens first. The Journey is already graded, so its songs have only one. */
const chosen = (song) => (BUILT_IN.includes(song) ? song : versionFor(song, settings.level));

function songRow(song, { locked = false, extra } = {}) {
  const version = chosen(song), best = bestOf(profile, song.id), level = difficulty(version);
  return h('button.song', { disabled: locked, onclick: () => setup(song) },
    h('span.disc', { class: locked ? 'locked' : `level-${Math.ceil(level / 2)}` }, locked ? icon('lock', 18) : String(level)),
    h('span.grow', {}, h('b', {}, song.title), h('small', {}, [song.artist, version.level ? `${levelName(version.level)} version` : difficultyLabel(level), clockText(durationSeconds(song))].filter(Boolean).join(' · '))),
    best?.stars ? stars(best.stars) : extra ?? (locked ? null : icon('chevron', 18)));
}

function goalMinutes() {
  return profile.lastDay === dayKey(new Date()) ? profile.secondsToday / 60 : 0;
}

function journey() {
  const total = totalStars(profile), level = levelFor(profile.xp), from = xpForLevel(level), to = xpForLevel(level + 1);
  const open = TIERS.filter((t) => settings.unlockAll || total >= t.stars).flatMap((t) => t.songs);
  const next = open.find((s) => !profile.bests[s.id]?.stars) ?? open.find((s) => profile.bests[s.id].stars < 3) ?? open[0];
  return [
    h('header.brand', {}, h('h1', {}, 'Keylight'), h('span.pill', {}, `★ ${total}`), h('span.pill', {}, `${currentStreak(profile)}-day streak`)),
    h('section.hero', {},
      h('small', {}, profile.bests[next.id] ? 'Keep going' : 'Up next'), h('h2', {}, next.title),
      h('button.primary.light', { onclick: () => setup(next) }, icon('play', 18), 'Play')),
    h('section.card.level', {},
      h('div.line', {}, h('b', {}, `Level ${level} · ${levelTitle(level)}`), h('small', {}, `${profile.xp - from} / ${to - from} XP`)),
      h('div.meter', {}, h('i', { style: { width: `${(100 * (profile.xp - from)) / (to - from)}%` } })),
      h('div.line', {}, h('small', {}, "Today's practice"), h('small', {}, `${Math.floor(goalMinutes())} of ${profile.goalMinutes} min`)),
      h('div.meter.gold', {}, h('i', { style: { width: `${Math.min(100, (100 * goalMinutes()) / profile.goalMinutes)}%` } }))),
    TIERS.map((t) => {
      const locked = !settings.unlockAll && total < t.stars;
      return h('section', {}, h('div.line.heading', {}, h('h2', {}, t.title), locked && h('small', {}, `Opens at ${t.stars} stars`)), h('div.list', {}, t.songs.map((s) => songRow(s, { locked }))));
    }),
  ];
}

// ---- Songs and importing ----

const openGroups = new Set();

/** One game or album: its songs are drawn when it is opened. */
function songGroup([name, songs]) {
  const list = h('div.list'), done = songs.filter((s) => bestOf(profile, s.id)?.stars).length;
  const draw = () => { if (!list.childElementCount) list.append(...songs.map((s) => songRow(s))); };
  if (openGroups.has(name)) draw();
  return h('details.group', { open: openGroups.has(name), ontoggle: (e) => { if (e.currentTarget.open) { openGroups.add(name); draw(); } else openGroups.delete(name); } },
    h('summary', {}, h('span.grow', {}, h('b', {}, name), h('small', {}, `${songs.length} ${songs.length === 1 ? 'song' : 'songs'}${done ? ` · ${done} played` : ''}`)), icon('chevron', 18)), list);
}

function songsScreen() {
  const single = imported.filter((s) => !s.group), groups = groupSongs(imported);
  const picker = h('input', { type: 'file', multiple: true, hidden: true, onchange: () => { importFiles([...picker.files]); picker.value = ''; } });
  return [
    h('header.brand', {}, h('h1', {}, 'Songs')), picker,
    h('button.drop', { onclick: () => picker.click() }, icon('plus', 26), h('span.grow', {}, h('b', {}, 'Add songs'), h('small', {}, 'MIDI (.mid), MusicXML (.musicxml, .mxl) or a Keylight song file'))),
    h('p.dim.tip', {}, 'To find one, search the web for the song name plus "piano MIDI". Solo piano versions work best.'),
    single.length ? h('section', {}, h('h2', {}, 'My songs'), h('div.list', {}, single.map((s) => songRow(s)))) : null,
    groups.length ? h('section', {}, h('h2', {}, 'Collections'), h('div.list', {}, groups.map(songGroup))) : null,
    h('section', {}, h('h2', {}, 'Included'), h('div.list', {}, BUILT_IN.map((s) => {
      const tier = TIERS.find((t) => t.songs.includes(s));
      return songRow(s, { locked: !settings.unlockAll && totalStars(profile) < tier.stars });
    }))),
  ];
}

const cleanTitle = (name) => name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim() || 'Untitled';

async function addSong(song) {
  await saveSong(song);
  imported.unshift(song);
  const got = recordImport(profile);
  saveProfile();
  toast(got.length ? `Added. ${got[0].icon} ${got[0].title} +${got[0].xp} XP` : `Added ${song.title}`);
}

/** Adds a whole song file at once. Songs from the same file added earlier are updated, and keep their scores. */
function addPack({ name, songs }) {
  const groups = groupSongs(songs), here = new Set(imported.map((s) => s.id)), again = songs.filter((s) => here.has(s.id)).length;
  const close = sheet(`Add ${songs.length} songs?`,
    h('p.dim', {}, name, again ? `. ${again} are already here and will be updated. Your scores stay.` : '. Your scores and other songs stay as they are.'),
    h('ul.contents', {}, groups.map(([g, list]) => h('li', {}, h('span.grow', {}, g), h('small', {}, String(list.length))))),
    h('button.primary', { onclick: async () => {
      try {
        await saveSongs(songs);
        imported = await loadSongs();
        if (!here.size) { recordImport(profile); saveProfile(); }
        close();
        home('songs');
        toast(`Added ${songs.length} songs`);
      } catch (e) { console.warn(e); toast('The songs could not be saved. The phone may be out of space.'); }
    } }, 'Add songs'));
}

async function importFiles(files) {
  for (const file of files) {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer()), title = cleanTitle(file.name);
      const head = String.fromCharCode(...bytes.subarray(0, 4));
      if (head[0] === '{') {
        let data;
        try { data = JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new Error('This song file is damaged.'); }
        if (data.profile) return restore(file);
        return addPack(readPack(data));
      }
      if (head === 'MThd' || head === 'RIFF') {
        const midi = parseMidi(bytes);
        if (files.length === 1) return chooseTracks(midi, title);
        await addSong(songFromMidi(midi, title));
      } else if (/\.(mp3|m4a|wav|pdf|png|jpe?g|heic)$/i.test(file.name)) {
        throw new Error("Audio and sheet music pictures can't be read yet. Use a MIDI or MusicXML file.");
      } else await addSong(await importMusicXML(bytes, title));
    } catch (e) {
      console.warn(e);
      toast(`${file.name}: ${e.message}`);
      return;
    }
  }
  if (files.length) { home('songs'); if (files.length === 1) setup(imported[0]); }
}

function chooseTracks(midi, fileTitle) {
  const tracks = midi.tracks.filter((t) => t.count), picks = { ...defaultAssignment(midi) };
  if (!tracks.length) { toast('That MIDI file has no notes a piano can play.'); return; }
  const name = h('input.text', { type: 'text', value: fileTitle, 'aria-label': 'Song title', maxLength: 80 });
  const add = async () => {
    try {
      const song = songFromMidi(midi, name.value.trim() || fileTitle, picks);
      await addSong(song);
      home('songs');
      setup(song);
    } catch (e) { toast(e.message); }
  };
  sheet('Add this song', name,
    h('p.dim', {}, tracks.length > 1 ? 'Pick which hand plays each track. "Split" shares one track between both hands.' : 'The notes are in one track, so Keylight splits them between your hands.'),
    h('div.tracks', {}, tracks.map((t) => h('div.track', {}, h('div.line', {}, h('b', {}, t.name), h('small', {}, `${t.count} notes`)),
      segmented(`Hand for ${t.name}`, [['R', 'Right'], ['L', 'Left'], ['auto', 'Split'], ['off', 'Off']], picks[t.id] ?? 'off', (v) => { picks[t.id] = v; })))),
    h('button.primary', { onclick: add }, 'Add song'));
}

// ---- Choosing how to play ----

const inputName = () => {
  if (!settings.input) return 'Choose how to play';
  return settings.input === 'midi' && input.midiDevices.length ? input.midiDevices[0] : INPUTS[settings.input].name;
};

function midiHelp() {
  const url = location.origin + location.pathname;
  sheet('Use a MIDI keyboard on iPhone',
    h('p', {}, "Safari can't read MIDI keyboards, but a free browser app can open this same page and read them."),
    h('ol.steps', {},
      h('li', {}, 'Connect the keyboard to the phone, by USB cable (with an adapter if needed) or Bluetooth.'),
      h('li', {}, h('a', { href: 'https://apps.apple.com/us/app/id6757226617', target: '_blank', rel: 'noopener' }, 'Get MIDIWeb Browser'), ' from the App Store.'),
      h('li', {}, 'Open this address in it, then choose MIDI keyboard.')),
    h('button.secondary', { onclick: async () => { try { await navigator.clipboard.writeText(url); toast('Address copied'); } catch { toast(url); } } }, 'Copy address'),
    h('p.dim', {}, 'Songs and stars are kept separately in each app. Settings can move them with a backup file. Until then, the microphone works here.'));
}

/** Lets the player pick an input; `then` runs once it is ready. */
function chooseInput(then) {
  const pick = async (kind) => {
    if (kind === 'midi' && !input.midiSupported) { close(); midiHelp(); return; }
    try {
      await audio.unlock();
      await input.prepare(kind);
      saveSettings({ input: kind });
      close();
      then?.();
      if (kind === 'midi' && !input.midiDevices.length) toast('Ready. Connect your keyboard and switch it on.');
    } catch (e) { toast(e.message); }
  };
  const close = sheet('How will you play?', h('div.list', {}, Object.entries(INPUTS).map(([k, v]) => h('button.song', { 'aria-pressed': String(settings.input === k), onclick: () => pick(k) },
    h('span.grow', {}, h('b', {}, v.name), h('small', {}, k === 'midi' && !input.midiSupported ? 'Needs a free helper app on iPhone. Tap for the steps.' : v.detail)), icon('chevron', 18)))));
}

// ---- Song setup ----

const lastOptions = new Map();
const levelName = (level) => LEVELS.find(([l]) => l === level)[1];

function setup(opened) {
  const original = opened.of ?? opened, song = opened.of ? opened : chosen(original), offered = BUILT_IN.includes(original) ? {} : versions(original);
  const hands = new Set(song.notes.map((n) => n.hand)), starts = measureStarts(song), first = song.pickup > 0 ? 0 : 1;
  const o = lastOptions.get(original.id) ?? { mode: 'wait', hands: 'both', tempo: 1, bars: null, speedUp: false };
  lastOptions.set(original.id, o);
  if (o.bars) o.bars = o.bars.map((b) => Math.min(b, starts.length - 1));
  const best = profile.bests[song.id], sig = timeSigAt(song, song.pickup), mine = imported.includes(original);
  const modeHelp = { wait: 'The music stops on each note until you play it.', perform: 'The music keeps going. Timing counts.', listen: 'Hear it first, with the notes falling.' };
  const help = h('p.dim', {}, modeHelp[o.mode]);
  const bars = h('div');
  const drawBars = () => {
    const option = (value, label) => h('option', { value }, label);
    const select = (label, i) => {
      const el = h('select', { 'aria-label': label, onchange: () => { o.bars[i] = +el.value; if (o.bars[0] > o.bars[1]) o.bars[1 - i] = o.bars[i]; drawBars(); } }, starts.map((_, m) => option(m, String(m + first))));
      el.value = o.bars[i];
      return el;
    };
    bars.replaceChildren(...(o.bars ? [h('div.row', {}, h('span.grow', {}, 'Bars'), select('From bar', 0), 'to', select('To bar', 1)),
      toggle('Speed up when clean', 'Adds 5% after each good pass, up to full speed', o.speedUp, (v) => { o.speedUp = v; })] : []));
  };
  drawBars();
  const playWith = h('b', {}, inputName());
  page(song.title, () => home(),
    h('p.dim.meta', {}, [song.artist, `${Math.round(song.tempos[0].bpm)} bpm`, tsName(sig), keyName(keyAt(song, 0)), clockText(durationSeconds(song))].filter(Boolean).join(' · ')),
    best && h('div.line.card', {}, stars(best.stars), h('span', {}, `${Math.round(best.accuracy * 100)}% best`), h('span', {}, `${best.plays} ${best.plays === 1 ? 'play' : 'plays'}`)),
    Object.keys(offered).length > 1 && [segmented('Skill level', LEVELS.filter(([l]) => offered[l]), song.level ?? 'original', (level) => { saveSettings({ level }); setup(original); }),
      h('p.dim', {}, song.level ? `${song.notes.length.toLocaleString()} of the ${original.notes.length.toLocaleString()} notes. The tune and bass stay, and the rest is left out.` : `All ${song.notes.length.toLocaleString()} notes, as arranged.`)],
    segmented('Mode', [['wait', 'Wait for me'], ['perform', 'Play along'], ['listen', 'Listen']], o.mode, (v) => { o.mode = v; help.textContent = modeHelp[v]; }), help,
    hands.size > 1 && segmented('Hands', [['L', 'Left'], ['both', 'Both hands'], ['R', 'Right']], o.hands, (v) => { o.hands = v; }),
    h('div.card', {},
      slider('Speed', { min: 25, max: 150, step: 5, value: Math.round(o.tempo * 100), format: (v) => `${v}%` }, (v) => { o.tempo = v / 100; }),
      toggle('Metronome', null, settings.metronome, (v) => saveSettings({ metronome: v })),
      toggle('Repeat a section', null, !!o.bars, (v) => { o.bars = v ? [0, Math.min(3, starts.length - 1)] : null; drawBars(); }), bars),
    h('button.row.card', { onclick: () => chooseInput(() => { playWith.textContent = inputName(); }) }, h('span.grow', {}, 'Playing with'), playWith, icon('chevron', 18)),
    song.importNotes && h('p.dim', {}, song.importNotes),
    mine && h('button.danger', { onclick: () => confirmDelete(original) }, icon('trash', 18), 'Delete song'),
    h('div.dock', {}, h('button.primary', { onclick: () => begin(song, o) }, icon('play', 18), 'Start')));
}

function confirmDelete(song) {
  sheet('Delete this song?', h('p', {}, `${song.title} and its best score will be removed from this device.`),
    h('button.danger', { onclick: async () => {
      await deleteSong(song.id);
      imported = imported.filter((s) => s !== song);
      for (const id of Object.keys(profile.bests)) if (id.split('~')[0] === song.id) delete profile.bests[id];
      saveProfile();
      home('songs');
    } }, 'Delete'));
}

function loopBeats(song, bars) {
  const starts = measureStarts(song), last = starts[bars[1]];
  return [starts[bars[0]], starts[bars[1] + 1] ?? last + measureBeats(timeSigAt(song, last))];
}

async function begin(song, o) {
  if (o.mode !== 'listen' && !settings.input) return chooseInput(() => begin(song, o));
  const kind = settings.input ?? 'touch';
  try {
    if (!audio.ctx) toast('Tuning the piano…');
    await audio.unlock();
    if (o.mode !== 'listen') await input.prepare(kind);
  } catch (e) { toast(e.message); return; }
  document.querySelector('.toast')?.remove();
  const options = { mode: o.mode, hands: o.mode === 'listen' ? 'both' : o.hands, tempo: o.tempo, loop: o.bars && loopBeats(song, o.bars), loopSpeedUp: o.speedUp ? 0.05 : 0, input: kind };
  play(root, song, options, {
    onrestart: () => begin(song, o),
    onexit: ({ reason, seconds, result, level }) => {
      input.stopMic();
      if (o.mode === 'listen') { setup(song); return; }
      if (reason === 'finished') { const gain = applyResult(profile, result, level); saveProfile(); results(song, o, result, gain); return; }
      if (seconds > 5) { practiced(profile, seconds); saveProfile(); }
      setup(song);
    },
  });
}

// ---- Results ----

function timingChart(result) {
  const bins = new Array(21).fill(0);
  for (const ms of result.offsetsMs) bins[Math.max(0, Math.min(20, Math.round(ms / 15) + 10))]++;
  const max = Math.max(...bins), mean = Math.round(result.meanMs);
  return h('section.card', {}, h('h3', {}, 'Timing'),
    h('div.histogram', { role: 'img', 'aria-label': `Average ${Math.abs(mean)} milliseconds ${mean < 0 ? 'early' : 'late'}` }, bins.map((b, i) => h('i', { class: Math.abs(i - 10) < 3 ? 'near' : '', style: { height: `${(100 * b) / max}%` } }))),
    h('div.line', {}, h('small', {}, 'Early'), h('small', {}, Math.abs(mean) < 10 ? 'Right on the beat' : `${Math.abs(mean)} ms ${mean < 0 ? 'early' : 'late'} on average`), h('small', {}, 'Late')));
}

function results(song, o, r, gain) {
  const first = song.pickup > 0 ? 0 : 1, grade = gradeFor(r);
  const starRow = h('div.big-stars', { role: 'img', 'aria-label': `${r.stars} of 5 stars` }, Array.from({ length: 5 }, (_, i) => h(i < r.stars ? 'i.on' : 'i', { style: { 'animation-delay': `${0.25 + i * 0.14}s` } }, '★')));
  const tile = (label, value, color) => h('div.tile', {}, h('b', { style: { color } }, String(value)), h('small', {}, label));
  show(h('main.page.sub.results', {},
    h('p.dim', {}, song.level ? `${song.title} · ${levelName(song.level)}` : song.title), h('div.grade', { class: r.accuracy >= 0.88 ? 'gold' : '' }, grade), starRow,
    h('p', {}, h('b', {}, `${Math.round(r.accuracy * 100)}%`), ` accuracy · ${r.score.toLocaleString()} points`, gain.newBest && h('span.pill.gold', {}, 'New best')),
    h('div.tiles', {}, tile('Perfect', r.perfect, '#ffcc4d'), tile('Great', r.great, '#2edbc7'), tile('Good', r.good, '#599eff'), tile(r.mode === 'wait' ? 'Waited' : 'Missed', r.mode === 'wait' ? r.ok : r.misses, '#ff5461'), tile('Wrong', r.wrong, '#ff5461'), tile('Best combo', r.maxCombo, '#fff')),
    h('section.card', {}, h('div.line', {}, h('h3', {}, `+${gain.xp} XP`), gain.leveledUp && h('span.pill.gold', {}, `Level ${gain.level}!`)), gain.gains.map(([label, xp]) => h('div.line', {}, h('span', {}, label), h('small', {}, `+${xp}`)))),
    r.offsetsMs.length >= 8 && r.mode === 'perform' && timingChart(r),
    r.trouble.length > 0 && h('section.card', {}, h('h3', {}, 'Worth another look'), r.trouble.map((bar) => h('button.row', { onclick: () => {
      const m = bar - first, last = measureStarts(song).length - 1;
      const practice = { ...o, mode: 'wait', tempo: Math.min(o.tempo, 0.75), bars: [Math.max(0, m - 1), Math.min(last, m + 1)], speedUp: true };
      lastOptions.set((song.of ?? song).id, practice);
      begin(song, practice);
    } }, h('span.grow', {}, `Bar ${bar}`), h('small', {}, 'Practise it'), icon('chevron', 18)))),
    h('div.dock.two', {}, h('button.secondary', { onclick: () => home() }, 'Done'), h('button.primary', { onclick: () => begin(song, o) }, 'Play again'))));
}

// ---- Progress ----

function progress() {
  const tile = (label, value) => h('div.tile', {}, h('b', {}, String(value)), h('small', {}, label));
  return [
    h('header.brand', {}, h('h1', {}, 'Progress')),
    h('div.tiles', {}, tile('Stars', totalStars(profile)), tile('Day streak', currentStreak(profile)), tile('Longest streak', profile.longestStreak), tile('Minutes played', Math.round(profile.seconds / 60)), tile('Notes hit', profile.notesHit.toLocaleString()), tile('Songs finished', songsPlayed(profile))),
    h('section', {}, h('h2', {}, 'Achievements'), h('div.list', {}, ACHIEVEMENTS.map((a) => h('div.song', { class: profile.achievements[a.id] ? '' : 'off' }, h('span.disc', {}, a.icon), h('span.grow', {}, h('b', {}, a.title), h('small', {}, a.detail)), h('small', {}, `${a.xp} XP`))))),
  ];
}

// ---- Settings ----

function settingsScreen() {
  const set = (key) => (v) => saveSettings({ [key]: v });
  const offsetLabel = (v) => `${v > 0 ? '+' : ''}${v} ms`;
  const picker = h('input', { type: 'file', hidden: true, onchange: () => restore(picker.files[0]) });
  const kind = settings.input ?? 'touch';
  return [
    h('header.brand', {}, h('h1', {}, 'Settings')), picker,
    !installed && isPhone && h('section.card', {}, h('h3', {}, 'Put Keylight on your home screen'), h('p.dim', {}, 'In Safari, tap Share, then Add to Home Screen. It opens full screen and works offline.')),
    h('section.card', {}, h('h3', {}, 'Playing'),
      h('button.row', { onclick: () => chooseInput(() => home('settings')) }, h('span.grow', {}, 'Playing with'), h('b', {}, inputName()), icon('chevron', 18)),
      toggle('Sound from MIDI keys', 'Turn on if your keyboard has no speakers', settings.echo, set('echo')),
      settings.input === 'mic' && slider('Mic sensitivity', { min: 0, max: 100, step: 5, value: settings.sensitivity * 100, format: (v) => `${v}%` }, (v) => saveSettings({ sensitivity: v / 100 })),
      h('div.stack', {}, 'Timing', segmented('Timing', [['relaxed', 'Relaxed'], ['standard', 'Standard'], ['strict', 'Strict']], settings.windows, set('windows'))),
      slider('Show hint after', { min: 0, max: 5, step: 0.1, value: settings.hintDelay, format: (v) => `${(+v).toFixed(1)} s` }, set('hintDelay'))),
    h('section.card', {}, h('h3', {}, 'Timing check'),
      h('p.dim', {}, 'If good hits keep showing early or late, measure the delay here.'),
      slider('Delay removed', { min: -100, max: 250, step: 1, value: Math.round(settings.offsets[kind] * 1000), format: offsetLabel }, (v) => { settings.offsets[kind] = v / 1000; saveSettings(); }),
      h('button.secondary', { onclick: () => (settings.input ? calibrate() : chooseInput(calibrate)) }, 'Play along to measure')),
    h('section.card', {}, h('h3', {}, 'Display and sound'),
      h('div.stack', {}, 'Note names', segmented('Note names', [['all', 'All'], ['c', 'Only C'], ['none', 'None']], settings.labels, set('labels'))),
      toggle('Finger numbers', null, settings.fingers, set('fingers')), toggle('Chord names', null, settings.chords, set('chords')),
      toggle('Guide notes', 'Softly plays your part in Play along', settings.guide, set('guide')),
      slider('Falling speed', { min: 50, max: 200, step: 10, value: settings.noteSpeed * 100, format: (v) => `${v}%` }, (v) => saveSettings({ noteSpeed: v / 100 })),
      slider('Volume', { min: 0, max: 100, step: 5, value: settings.volume * 100, format: (v) => `${v}%` }, (v) => { saveSettings({ volume: v / 100 }); audio.setVolume(v / 100); })),
    h('section.card', {}, h('h3', {}, 'Progress'),
      slider('Daily goal', { min: 5, max: 60, step: 5, value: profile.goalMinutes, format: (v) => `${v} min` }, (v) => { profile.goalMinutes = v; saveProfile(); }),
      toggle('Unlock every song', null, settings.unlockAll, set('unlockAll')),
      h('div.two', {}, h('button.secondary', { onclick: backup }, 'Save backup'), h('button.secondary', { onclick: () => picker.click() }, 'Load backup'))),
    h('p.dim.tip', {}, 'Songs, scores and microphone audio stay on this device.'),
  ];
}

async function calibrate() {
  try { await audio.unlock(); await input.prepare(settings.input); } catch (e) { toast(e.message); return; }
  const kind = settings.input, delays = [], beat = 0.6, count = h('b.count', {}, '0 of 12');
  const pad = h('button.pad', { onpointerdown: () => kind === 'touch' && tapped(now()) }, kind === 'touch' ? 'Tap here on every click' : 'Play middle C on every click');
  let next = now() + 1, stopped = false;
  const begun = next;
  const tapped = (t) => {
    if (stopped) return;
    const nearest = begun + Math.round((t - begun) / beat) * beat;
    if (t < begun + 3.5 * beat) return; // settle in first
    delays.push(t - nearest);
    count.textContent = `${delays.length} of 12`;
    if (delays.length === 12) done();
  };
  const stopListening = input.listen((e) => e.type === 'on' && e.source === kind && kind !== 'touch' && tapped(e.time + settings.offsets[kind]));
  const timer = setInterval(() => { audio.sync(); while (next < now() + 0.15) { audio.click(false, next, 0.8); next += beat; } }, 40);
  const stop = () => { stopped = true; clearInterval(timer); stopListening(); audio.flush(); input.stopMic(); };
  const done = () => {
    stop();
    const ms = Math.round(delays.sort((a, b) => a - b)[6] * 1000), spread = delays[9] - delays[2];
    if (spread > 0.12 || ms < -100 || ms > 250) { toast('Those were too uneven to measure. Try once more.'); home('settings'); return; }
    settings.offsets[kind] = ms / 1000;
    saveSettings();
    home('settings');
    toast(`Timing set: ${ms} ms removed`);
  };
  audio.offset = null;
  page('Timing check', () => { stop(); home('settings'); }, h('p.dim', {}, 'Keep going with the clicks until the count is full.'), pad, count);
  if (kind === 'mic') input.expect([60]);
}

async function backup() {
  const data = JSON.stringify({ app: 'keylight', version: 1, profile, settings, songs: imported });
  const file = new File([data], `keylight-backup-${dayKey(new Date())}.json`, { type: 'application/json' });
  if (isPhone && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); } catch (e) { if (e.name !== 'AbortError') toast('The backup could not be saved.'); }
    return;
  }
  const url = URL.createObjectURL(file);
  h('a', { href: url, download: file.name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

async function restore(file) {
  if (!file) return;
  let data;
  try {
    data = JSON.parse(await file.text());
    if (data.app !== 'keylight' || !Array.isArray(data.songs) || typeof data.profile?.xp !== 'number' || typeof data.profile.bests !== 'object') throw new Error();
  } catch { toast("That isn't a Keylight backup."); return; }
  sheet('Load this backup?', h('p', {}, `It has ${data.songs.length} added ${data.songs.length === 1 ? 'song' : 'songs'} and ${totalStars(data.profile)} stars. Your scores on this device will be replaced. Songs already here are kept.`),
    h('button.primary', { onclick: async () => {
      try {
        for (const s of data.songs) await saveSong(s);
        imported = await loadSongs();
        Object.assign(profile, data.profile);
        saveProfile();
        home('settings');
        toast('Backup loaded');
      } catch { toast('The backup could not be loaded.'); }
    } }, 'Load backup'));
}

// ---- Start ----

audio.setVolume(settings.volume);
// Phones silence audio after calls and app switches: any tap brings it back.
document.addEventListener('pointerdown', () => { if (audio.ctx && audio.ctx.state !== 'running') audio.ctx.resume().catch(() => {}); });
if (settings.input === 'midi' && input.midiSupported) input.startMidi().catch(() => {});
input.addEventListener('change', () => { if (input.midiDevices.length) toast(`${input.midiDevices[0]} connected`); });
home();
loadSongs().then((songs) => { imported = songs; if (tab === 'songs' && root.querySelector('.tabs')) home(); }).catch(() => toast('Added songs could not be read. Private browsing can cause this.'));

if ('serviceWorker' in navigator && !['localhost', '127.0.0.1'].includes(location.hostname)) navigator.serviceWorker.register('./sw.js').catch(() => {});
