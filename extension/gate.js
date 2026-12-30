// The near-voice filter: mutes what is much quieter than the voice closest to the microphone, so that people
// further away are not written down. It works by loudness only: someone talking at the same moment as you is
// not separated from you. No VS Code here.
const FRAME = 320;  // 20 ms of 16 kHz sound
const RANGE = { medium: 18, strict: 12 };  // how many dB below the near voice still counts
const BEFORE = 8, AFTER = 15;  // frames kept open around a loud one, so the ends of words stay
const DECAY = 0.002;  // dB per frame (6 dB a minute): a near voice that went quieter is heard again

class Gate {
  constructor(mode = "off") {
    this.mode = mode;
    this.voice = -Infinity;  // level of the near voice in dB; kept from one recording to the next
    this.reset();
  }

  // drops the sound still held back
  reset() {
    this.rest = new Float32Array(0);
    this.frames = [];  // held back until it is known whether a loud part follows
    this.recent = [];
    this.hang = 0;
  }

  // takes sound of any length and returns what is ready, which is a little behind
  push(x) {
    const range = RANGE[this.mode];
    if (!range) {
      if (!this.frames.length && !this.rest.length) return x;
      return concat([this.flush(), x]);  // switched off meanwhile: what was held back goes first
    }
    const all = concat([this.rest, x]), out = [];
    let at = 0;
    for (; at + FRAME <= all.length; at += FRAME) {
      const data = all.slice(at, at + FRAME);
      let sum = 0;
      for (const v of data) sum += v * v;
      const db = 10 * Math.log10(sum / FRAME + 1e-12);
      // the third loudest of the last 200 ms: a click or a knock is too short to count as a voice
      this.recent = [...this.recent.slice(-9), db];
      this.voice = Math.max(this.voice - DECAY, this.recent.length > 2 ? [...this.recent].sort((a, b) => b - a)[2] : -Infinity);
      if (db > this.voice - range) {
        this.hang = AFTER;
        this.frames.forEach(frame => frame.open = true);
        this.frames.push({ data, open: true });
      } else this.frames.push({ data, open: this.hang-- > 0 });
      if (this.frames.length > BEFORE) out.push(shut(this.frames.shift()));
    }
    this.rest = all.slice(at);
    return concat(out);
  }

  // everything still held back, at the end of a recording
  flush() {
    const out = concat([...this.frames.map(shut), this.rest]);
    this.reset();
    return out;
  }
}

// silence, not only quieter: the recognizer makes words out of very quiet speech too
const shut = ({ data, open }) => open ? data : data.fill(0);
function concat(parts) {
  const all = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  parts.reduce((at, p) => (all.set(p, at), at + p.length), 0);
  return all;
}

module.exports = { Gate };
