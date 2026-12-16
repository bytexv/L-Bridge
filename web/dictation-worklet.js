'use strict';
// Collect mono samples off the UI thread. The output stays silent.
class BridgeInput extends AudioWorkletProcessor {
  constructor() {
    super();
    this.samples = new Float32Array(2048);
    this.used = 0;
    this.port.onmessage = () => {
      this.flush();
      this.port.postMessage(null);
    };
  }
  flush() {
    if (!this.used) return;
    const block = this.samples.slice(0, this.used);
    this.port.postMessage(block, [block.buffer]);
    this.used = 0;
  }
  process(inputs) {
    const channel = inputs[0]?.[0];
    if (channel)
      for (const sample of channel) {
        this.samples[this.used++] = sample;
        if (this.used === this.samples.length) this.flush();
      }
    return true;
  }
}
registerProcessor('bridge-input', BridgeInput);
