// Everything that can play a note: MIDI keyboards, the microphone and the on-screen keys.
// Listeners receive ({ type: 'on' | 'off', pitch, vel, time, source }) with `time` on the app's clock.
import { decodeMessage } from './core/midifile.js';
import { audio, now } from './audio.js';
import { settings } from './store.js';

class Input extends EventTarget {
  constructor() {
    super();
    this.listeners = new Set();
    this.midi = null;
    this.mic = null;
    this.level = 0;
    this.pedal = false;
    this.pedalled = new Set();
  }
  listen(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(source, type, pitch, vel = 80, time = now()) {
    for (const fn of this.listeners) fn({ source, type, pitch, vel, time: time - settings.offsets[source] });
  }
  #changed() { this.dispatchEvent(new Event('change')); }

  // ---- MIDI ----

  get midiSupported() { return typeof navigator.requestMIDIAccess === 'function'; }
  get midiDevices() {
    return this.midi ? [...this.midi.inputs.values()].filter((i) => i.state !== 'disconnected').map((i) => i.name || 'MIDI keyboard') : [];
  }
  async startMidi() {
    if (!this.midiSupported) throw new Error("This browser can't read MIDI keyboards.");
    if (this.midi) return;
    this.midi = await navigator.requestMIDIAccess();
    const attach = () => { for (const port of this.midi.inputs.values()) port.onmidimessage = (e) => this.#onMidi(e); };
    attach();
    this.midi.onstatechange = () => { attach(); this.#changed(); };
    this.#changed();
  }
  #onMidi(e) {
    const m = e.data && decodeMessage(e.data);
    if (!m) return;
    // Use the keyboard's own timestamp when it is on our clock: it is steadier than when we got the message.
    const t = now(), stamp = e.timeStamp / 1000, time = stamp <= t && t - stamp < 0.25 ? stamp : t;
    if (m.type === 'sustain') {
      this.pedal = m.down;
      if (!m.down) { for (const p of this.pedalled) audio.keyUp(p); this.pedalled.clear(); }
      return;
    }
    if (m.type === 'on') {
      if (settings.echo) audio.keyDown(m.pitch, m.vel);
      this.pedalled.delete(m.pitch);
    } else if (this.pedal) this.pedalled.add(m.pitch);
    else audio.keyUp(m.pitch);
    this.emit('midi', m.type, m.pitch, m.vel, time);
  }

  // ---- Microphone ----

  async startMic() {
    if (this.mic) return;
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('The microphone needs a secure (https) page.');
    try { if (navigator.audioSession) navigator.audioSession.type = 'play-and-record'; } catch { /* older Safari */ }
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      const { ctx } = audio;
      await ctx.audioWorklet.addModule(new URL('./mic-worklet.js', import.meta.url));
      const worker = new Worker(new URL('./mic-worker.js', import.meta.url), { type: 'module' });
      const source = ctx.createMediaStreamSource(stream), tap = new AudioWorkletNode(ctx, 'mic-tap', { numberOfOutputs: 1 });
      const { port1, port2 } = new MessageChannel();
      tap.port.postMessage(port1, [port1]);
      worker.postMessage({ type: 'start', port: port2, sampleRate: ctx.sampleRate, sensitivity: settings.sensitivity }, [port2]);
      worker.onmessage = ({ data }) => {
        if (data.type === 'level') this.level = data.rms;
        else this.emit('mic', 'on', data.pitch, 80, audio.fromAudioClock(data.time));
      };
      source.connect(tap).connect(ctx.destination); // the tap outputs silence; some browsers only run connected nodes
      this.mic = { stream, worker, source, tap, key: '' };
      stream.getTracks()[0].onended = () => { this.stopMic(); this.#changed(); };
    } catch (e) {
      stream?.getTracks().forEach((t) => t.stop());
      this.#playbackOnly();
      throw e.name === 'NotAllowedError' ? new Error('Microphone access is off. Allow it for this page, then try again.') : e;
    }
  }
  expect(pitches, sounding = []) {
    const key = `${pitches}|${sounding}`;
    if (!this.mic || this.mic.key === key) return;
    this.mic.key = key;
    this.mic.worker.postMessage({ type: 'expect', pitches, sounding });
  }
  stopMic() {
    if (!this.mic) return;
    const { stream, worker, source, tap } = this.mic;
    this.mic = null;
    this.level = 0;
    stream.getTracks().forEach((t) => t.stop());
    source.disconnect();
    tap.disconnect();
    worker.terminate();
    this.#playbackOnly();
  }
  #playbackOnly() { try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* older Safari */ } }

  // ---- On-screen keys ----

  touchDown(pitch, vel = 85) { audio.keyDown(pitch, vel); this.emit('touch', 'on', pitch, vel); }
  touchUp(pitch) { audio.keyUp(pitch); this.emit('touch', 'off', pitch); }

  /** Gets the chosen input ready. Call from a tap, because the browser may ask for permission. */
  async prepare(kind) {
    if (kind === 'mic') await this.startMic(); else this.stopMic();
    if (kind === 'midi') await this.startMidi();
  }
}

export const input = new Input();
