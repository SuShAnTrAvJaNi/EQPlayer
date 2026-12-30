/* Plays the separated stems from ONE read head, so they can never drift from each other.
 * The <audio> element stays the transport clock: the page sends its time, play state and rate. */
class EqpStems extends AudioWorkletProcessor {
  constructor() {
    super();
    this.stems = null; this.pos = 0; this.playing = false; this.rate = 1; this.ramp = 0;
    this.port.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'load') { this.stems = m.stems; this.srcRate = m.sampleRate; this.scale = 1 / m.scale; this.pos = 0; this.playing = false; }
      else if (m.type === 'unload') { this.stems = null; this.playing = false; }
      else if (m.type === 'sync' && this.stems) {
        const want = m.time * this.srcRate, start = m.playing && !this.playing;
        this.rate = m.rate || 1;
        // the element's clock jitters by a few ms; only jump for a real gap (seek, stall), and fade in after it
        if (start || m.jump || Math.abs(want - this.pos) > 0.06 * this.srcRate) { this.pos = want; this.ramp = 0; }
        this.playing = m.playing;
      }
      if (m.type === 'query') this.port.postMessage({ type: 'pos', time: this.stems ? this.pos / this.srcRate : 0, playing: this.playing });
    };
  }
  process(inputs, outputs) {
    if (!this.stems || !this.playing) return true;
    const frames = outputs[0][0].length, step = this.srcRate / sampleRate * this.rate, len = this.stems[0].l.length;
    const fadeStep = 1 / (0.008 * sampleRate);
    for (let i = 0; i < frames; i++) {
      const i1 = Math.floor(this.pos), t = this.pos - i1;
      if (i1 >= len - 2 || i1 < 0) break;
      if (this.ramp < 1) this.ramp = Math.min(1, this.ramp + fadeStep);
      const i0 = i1 > 0 ? i1 - 1 : 0, i2 = i1 + 1, i3 = i1 + 2, g = this.scale * this.ramp;
      for (let s = 0; s < this.stems.length; s++) {
        const st = this.stems[s], out = outputs[s];
        for (let c = 0; c < 2; c++) {
          const d = c ? st.r : st.l, a = d[i0], b = d[i1], cc = d[i2], dd = d[i3];
          // 4-point Hermite interpolation (44.1 kHz stems into a 48 kHz context)
          out[c][i] = g * (b + 0.5 * t * (cc - a + t * (2 * a - 5 * b + 4 * cc - dd + t * (3 * (b - cc) + dd - a))));
        }
      }
      this.pos += step;
    }
    return true;
  }
}
registerProcessor('eqp-stems', EqpStems);
