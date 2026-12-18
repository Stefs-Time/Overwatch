// Microphone capture worklet: forwards 16 kHz mono frames with their loudness to the voice engine.
class CaptureProcessor extends AudioWorkletProcessor {
  constructor() { super(); this.buffer = new Float32Array(1024); this.length = 0; }
  process(inputs) {
    const channel = inputs[0]?.[0];
    if (!channel) return true;
    for (let i = 0; i < channel.length; i++) {
      this.buffer[this.length++] = channel[i];
      if (this.length === this.buffer.length) {
        let sum = 0;
        for (let j = 0; j < this.buffer.length; j++) sum += this.buffer[j] * this.buffer[j];
        this.port.postMessage({ samples: this.buffer.slice(0), rms: Math.sqrt(sum / this.buffer.length) });
        this.length = 0;
      }
    }
    return true;
  }
}
registerProcessor('capture-processor', CaptureProcessor);
