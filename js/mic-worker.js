// Runs the note detector off the main thread, so listening never makes the animation stutter.
import { NoteDetector } from './core/detector.js';

let detector, sampleRate, blocks = 0;

function onAudio({ data: { samples, end } }) {
  const total = detector.total + samples.length;
  for (const d of detector.process(samples)) postMessage({ type: 'note', pitch: d.pitch, time: end - (total - d.onset) / sampleRate });
  if (++blocks % 12 === 0) postMessage({ type: 'level', rms: detector.rms });
}

onmessage = ({ data }) => {
  if (data.type === 'start') {
    sampleRate = data.sampleRate;
    detector = new NoteDetector(sampleRate, { sensitivity: data.sensitivity });
    data.port.onmessage = onAudio;
  } else if (data.type === 'expect') detector?.setExpected(data.pitches, data.sounding);
};
