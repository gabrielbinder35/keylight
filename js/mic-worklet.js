// Forwards microphone audio, in 256-sample blocks stamped with the audio clock, to the detector worker.
class MicTap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.block = new Float32Array(256);
    this.fill = 0;
    this.out = null;
    this.port.onmessage = (e) => { this.out = e.data; };
  }
  process([input]) {
    const x = input[0];
    if (!x || !this.out) return true;
    for (let i = 0; i < x.length; i++) {
      this.block[this.fill++] = x[i];
      if (this.fill === this.block.length) {
        this.out.postMessage({ samples: this.block, end: currentTime + (i + 1) / sampleRate });
        this.fill = 0;
      }
    }
    return true;
  }
}
registerProcessor('mic-tap', MicTap);
