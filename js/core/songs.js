// The starter Journey: original exercises and public-domain pieces in simplified arrangements.
import { buildFromText } from './notation.js';
import { deriveChords } from './chords.js';

const SPECS = [
  {
    n: 1,
    title: 'First Steps',
    artist: 'Keylight Exercise',
    tempo: 72,
    right: 'C4:1:f1 D4:1:f2 E4:1:f3 F4:1:f4 | G4:2:f5 G4:2:f5 | G4:1:f5 F4:1:f4 E4:1:f3 D4:1:f2 | C4:2:f1 C4:2:f1 | C4:1:f1 E4:1:f3 G4:1:f5 E4:1:f3 | D4:1:f2 F4:1:f4 E4:1:f3 D4:1:f2 | C4:4:f1',
  },
  {
    n: 2,
    title: 'Left Hand Hello',
    artist: 'Keylight Exercise',
    tempo: 72,
    left: 'C3:1:f5 D3:1:f4 E3:1:f3 F3:1:f2 | G3:2:f1 G3:2:f1 | G3:1:f1 F3:1:f2 E3:1:f3 D3:1:f4 | C3:2:f5 C3:2:f5 | C3:1:f5 E3:1:f3 G3:1:f1 E3:1:f3 | C3:4:f5',
  },
  {
    n: 3,
    title: 'Mary Had a Little Lamb',
    artist: 'Traditional',
    tempo: 92,
    right: 'E4:1:f3 D4:1:f2 C4:1:f1 D4:1:f2 | E4:1 E4:1 E4:2 | D4:1 D4:1 D4:2 | E4:1 G4:1:f5 G4:2 | E4:1 D4:1 C4:1 D4:1 | E4:1 E4:1 E4:1 E4:1 | D4:1 D4:1 E4:1 D4:1 | C4:4:f1',
    left: 'C3:4 | C3:4 | G2:4 | C3:4 | C3:4 | C3:4 | G2:4 | C3:4',
    chords: 'C | C | G | C | C | C | G | C',
  },
  {
    n: 4,
    title: 'Twinkle, Twinkle, Little Star',
    artist: 'Traditional',
    tempo: 96,
    right: 'C4:1:f1 C4:1 G4:1:f5 G4:1 | A4:1 A4:1 G4:2 | F4:1:f4 F4:1 E4:1:f3 E4:1 | D4:1:f2 D4:1 C4:2:f1 | G4:1:f5 G4:1 F4:1 F4:1 | E4:1 E4:1 D4:2 | G4:1 G4:1 F4:1 F4:1 | E4:1 E4:1 D4:2 | C4:1 C4:1 G4:1 G4:1 | A4:1 A4:1 G4:2 | F4:1 F4:1 E4:1 E4:1 | D4:1 D4:1 C4:2',
    left: 'C3:4 | F3:2 C3:2 | F3:2 C3:2 | G2:2 C3:2 | C3:2 F3:2 | C3:2 G2:2 | C3:2 F3:2 | C3:2 G2:2 | C3:4 | F3:2 C3:2 | F3:2 C3:2 | G2:2 C3:2',
    chords: 'C | F:0 C:2 | F:0 C:2 | G:0 C:2 | C:0 F:2 | C:0 G:2 | C:0 F:2 | C:0 G:2 | C | F:0 C:2 | F:0 C:2 | G:0 C:2',
  },
  {
    n: 5,
    title: 'Chord Builder',
    artist: 'Keylight Exercise',
    tempo: 80,
    right: 'C4+E4+G4:2:f135 C4+E4+G4:2 | C4+F4+A4:2:f135 C4+F4+A4:2 | B3+D4+G4:2:f125 B3+D4+G4:2 | C4+E4+G4:4:f135 | C4+E4+G4:1 C4+F4+A4:1 B3+D4+G4:1 C4+E4+G4:1 | C4+F4+A4:1 C4+E4+G4:1 B3+D4+G4:2 | C4+E4+G4:4',
    left: 'C3:4 | F2:4 | G2:4 | C3:4 | C3:1 F2:1 G2:1 C3:1 | F2:1 C3:1 G2:2 | C3:4',
    chords: 'C | F | G | C | C:0 F:1 G:2 C:3 | F:0 C:1 G:2 | C',
  },
  {
    n: 6,
    title: 'Ode to Joy',
    artist: 'Ludwig van Beethoven (arr.)',
    tempo: 100,
    right: 'E4:1:f3 E4:1 F4:1:f4 G4:1:f5 | G4:1 F4:1 E4:1 D4:1:f2 | C4:1:f1 C4:1 D4:1 E4:1 | E4:1.5 D4:0.5 D4:2 | E4:1 E4:1 F4:1 G4:1 | G4:1 F4:1 E4:1 D4:1 | C4:1 C4:1 D4:1 E4:1 | D4:1.5 C4:0.5 C4:2 | D4:1 D4:1 E4:1 C4:1 | D4:1 E4:0.5 F4:0.5 E4:1 C4:1 | D4:1 E4:0.5 F4:0.5 E4:1 D4:1 | C4:1 D4:1 G3:2 | E4:1 E4:1 F4:1 G4:1 | G4:1 F4:1 E4:1 D4:1 | C4:1 C4:1 D4:1 E4:1 | D4:1.5 C4:0.5 C4:2',
    left: 'C3:4 | G2:4 | C3:4 | G2:4 | C3:4 | G2:4 | C3:4 | G2:2 C3:2 | G2:4 | G2:2 C3:2 | G2:2 C3:2 | C3:2 G2:2 | C3:4 | G2:4 | C3:4 | G2:2 C3:2',
    chords: 'C | G | C | G | C | G | C | G:0 C:2 | G | G:0 C:2 | G:0 C:2 | C:0 G:2 | C | G | C | G:0 C:2',
  },
  {
    n: 7,
    title: 'Jingle Bells',
    artist: 'James Lord Pierpont (arr.)',
    tempo: 120,
    right: 'E4:1 E4:1 E4:2 | E4:1 E4:1 E4:2 | E4:1 G4:1 C4:1.5 D4:0.5 | E4:4 | F4:1 F4:1 F4:1.5 F4:0.5 | F4:1 E4:1 E4:1 E4:0.5 E4:0.5 | E4:1 D4:1 D4:1 E4:1 | D4:2 G4:2 | E4:1 E4:1 E4:2 | E4:1 E4:1 E4:2 | E4:1 G4:1 C4:1.5 D4:0.5 | E4:4 | F4:1 F4:1 F4:1 F4:1 | F4:1 E4:1 E4:1 E4:0.5 E4:0.5 | G4:1 G4:1 F4:1 D4:1 | C4:4',
    left: 'C3:4 | C3:4 | C3:4 | C3:4 | F2:4 | C3:4 | G2:4 | G2:4 | C3:4 | C3:4 | C3:4 | C3:4 | F2:4 | C3:4 | G2:4 | C3:4',
    chords: 'C | C | C | C | F | C | G | G | C | C | C | C | F | C | G | C',
  },
  {
    n: 8,
    title: 'Canon in D (Theme)',
    artist: 'Johann Pachelbel (arr.)',
    tempo: 66,
    fifths: 2,
    right: 'F#5:2 E5:2 | D5:2 C#5:2 | B4:2 A4:2 | B4:2 C#5:2 | F#5:2 E5:2 | D5:2 C#5:2 | B4:2 A4:2 | B4:2 C#5:2 | D5:4',
    left: 'D3:2 A2:2 | B2:2 F#2:2 | G2:2 D2:2 | G2:2 A2:2 | D3:2 A2:2 | B2:2 F#2:2 | G2:2 D2:2 | G2:2 A2:2 | D2:4',
    chords: 'D:0 A:2 | Bm:0 F#m:2 | G:0 D:2 | G:0 A:2 | D:0 A:2 | Bm:0 F#m:2 | G:0 D:2 | G:0 A:2 | D',
  },
  {
    n: 9,
    title: 'Minuet in G',
    artist: 'Christian Petzold (arr.)',
    tempo: 104,
    timeSig: { n: 3, d: 4 },
    fifths: 1,
    right: 'D5:1:f5 G4:0.5:f1 A4:0.5 B4:0.5 C5:0.5 | D5:1 G4:1 G4:1 | E5:1 C5:0.5 D5:0.5 E5:0.5 F#5:0.5 | G5:1 G4:1 G4:1 | C5:1 D5:0.5 C5:0.5 B4:0.5 A4:0.5 | B4:1 C5:0.5 B4:0.5 A4:0.5 G4:0.5 | F#4:1 G4:0.5 A4:0.5 B4:0.5 G4:0.5 | A4:3 | D5:1 G4:0.5 A4:0.5 B4:0.5 C5:0.5 | D5:1 G4:1 G4:1 | E5:1 C5:0.5 D5:0.5 E5:0.5 F#5:0.5 | G5:1 G4:1 G4:1 | C5:1 D5:0.5 C5:0.5 B4:0.5 A4:0.5 | B4:1 C5:0.5 B4:0.5 A4:0.5 G4:0.5 | A4:1 B4:0.5 A4:0.5 G4:0.5 F#4:0.5 | G4:3',
    left: 'G3+B3:2 A3:1 | B3:3 | C4:3 | B3:3 | A3:3 | G3:3 | D3:3 | D3:1 F#3:1 D3:1 | G3+B3:2 A3:1 | B3:3 | C4:3 | B3:3 | A3:3 | G3:3 | D3:3 | G2:3',
    chords: 'G | G | C | G | Am | G | D | D | G | G | C | G | Am | G | D | G',
  },
  {
    n: 10,
    title: 'Für Elise (Opening)',
    artist: 'Ludwig van Beethoven',
    tempo: 92,
    timeSig: { n: 3, d: 8 },
    pickup: true,
    right: 'E5:0.25:f5 D#5:0.25:f4 | E5:0.25 D#5:0.25 E5:0.25 B4:0.25:f1 D5:0.25:f3 C5:0.25:f2 | A4:0.5:f1 r:0.25 C4:0.25:f1 E4:0.25:f2 A4:0.25:f3 | B4:0.5:f4 r:0.25 E4:0.25:f2 G#4:0.25:f3 B4:0.25:f4 | C5:0.5:f5 r:0.25 E4:0.25:f1 E5:0.25:f5 D#5:0.25:f4 | E5:0.25 D#5:0.25 E5:0.25 B4:0.25 D5:0.25 C5:0.25 | A4:0.5 r:0.25 C4:0.25 E4:0.25 A4:0.25 | B4:0.5 r:0.25 E4:0.25 C5:0.25 B4:0.25 | A4:1.5',
    left: 'r:0.5 | r:1.5 | A2:0.25:f5 E3:0.25:f2 A3:0.25:f1 r:0.75 | E2:0.25:f5 E3:0.25:f1 G#3:0.25 r:0.75 | A2:0.25 E3:0.25 A3:0.25 r:0.75 | r:1.5 | A2:0.25 E3:0.25 A3:0.25 r:0.75 | E2:0.25 E3:0.25 G#3:0.25 r:0.75 | A2:0.25 E3:0.25 A3:0.25 r:0.75',
    chords: ' | | Am | E | Am | | Am | E | Am',
  },
  {
    n: 11,
    title: 'Prelude in C (Opening)',
    artist: 'J. S. Bach (arr.)',
    tempo: 66,
    right: 'C4:0.25 E4:0.25 G4:0.25 C5:0.25 E5:0.25 G4:0.25 C5:0.25 E5:0.25 C4:0.25 E4:0.25 G4:0.25 C5:0.25 E5:0.25 G4:0.25 C5:0.25 E5:0.25 | C4:0.25 D4:0.25 A4:0.25 D5:0.25 F5:0.25 A4:0.25 D5:0.25 F5:0.25 C4:0.25 D4:0.25 A4:0.25 D5:0.25 F5:0.25 A4:0.25 D5:0.25 F5:0.25 | B3:0.25 D4:0.25 G4:0.25 D5:0.25 F5:0.25 G4:0.25 D5:0.25 F5:0.25 B3:0.25 D4:0.25 G4:0.25 D5:0.25 F5:0.25 G4:0.25 D5:0.25 F5:0.25 | C4:0.25 E4:0.25 G4:0.25 C5:0.25 E5:0.25 G4:0.25 C5:0.25 E5:0.25 C4:0.25 E4:0.25 G4:0.25 C5:0.25 E5:0.25 G4:0.25 C5:0.25 E5:0.25 | C4+E4+G4+C5:4',
    left: 'C3:4 | C3:4 | B2:4 | C3:4 | C2+C3:4',
    chords: 'C | Dm7/C | G7/B | C | C',
  },
];

const BUILT = new Map(SPECS.map(({ n, ...spec }) => {
  const built = buildFromText({ ...spec, id: `builtin-${n}`, source: 'builtIn' });
  if (!built.song.chords.length) built.song.chords = deriveChords(built.song);
  return [n, built];
}));

export const TIERS = [
  { title: 'First Keys', stars: 0, songs: [1, 2, 3] },
  { title: 'Two Hands', stars: 4, songs: [4, 5, 6] },
  { title: 'Getting Musical', stars: 12, songs: [7, 8, 9] },
  { title: 'The Classics', stars: 22, songs: [10, 11] },
].map((t) => ({ ...t, songs: t.songs.map((n) => BUILT.get(n).song) }));

export const BUILT_IN = TIERS.flatMap((t) => t.songs);
/** Counting or parsing problems in any arrangement (the tests check there are none). */
export const builtInIssues = () => [...BUILT.values()].flatMap((b) => b.issues.map((i) => ({ title: b.song.title, ...i })));
