// Microphone (arecord, or sox on macOS and Windows) -> recognizer worker -> words. No VS Code here.
const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { Worker } = require("worker_threads");

const join = words => words.map((w, i) => (i && !w.join ? " " : "") + w.text).join("");

// Only the recorder differs between systems. Each one writes raw 16 kHz mono 16-bit sound of the default
// microphone to its output. "places" are where it may be installed without being on PATH.
const SOX_OUTPUT = ["-t", "raw", "-b", "16", "-e", "signed-integer", "-r", "16000", "-c", "1", "-"];
const RECORDERS = {
  linux: { command: "arecord", args: ["-q", "-t", "raw", "-f", "S16_LE", "-r", "16000", "-c", "1"], places: [],
    hint: "نصبش کنید: sudo apt install alsa-utils" },
  darwin: { command: "sox", args: ["-q", "--buffer", "3200", "-d", ...SOX_OUTPUT],
    places: ["/opt/homebrew/bin/sox", "/usr/local/bin/sox"], hint: "نصبش کنید: brew install sox" },
  win32: { command: "sox", args: ["-q", "--buffer", "3200", "-t", "waveaudio", "default", ...SOX_OUTPUT],
    places: ["C:\\Program Files (x86)\\sox-14-4-2\\sox.exe", "C:\\Program Files\\sox-14-4-2\\sox.exe"],
    hint: "نصبش کنید (winget install ChrisBagwell.SoX) و VS Code رو دوباره باز کنید، یا مسیرش رو تو voiceType.recorderPath بذارید" },
};
const recorderOf = platform => RECORDERS[platform] || RECORDERS.linux;
const installHint = platform => recorderOf(platform).hint;
function recorder(platform, chosen, exists = fs.existsSync) {
  const { command, args, places } = recorderOf(platform);
  return { command: chosen || places.find(exists) || command, args };
}

// On Windows the program on PATH may only be a launcher (Chocolatey and Scoop make those): ending it alone leaves
// the real recorder running, with the microphone and the pipe, so the whole process tree is ended.
function endRecorder(child, platform = process.platform) {
  if (platform !== "win32" || !child.pid) return child.kill("SIGINT");
  spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true }).on("error", () => child.kill());
}

class Dictation {
  constructor() {
    this.loading = null;
    this.mic = null;
    this.handlers = {};
    this.stopped = [];  // one callback for each "stop" sent to the recognizer, in order
  }

  // the model is loaded once and kept for the next dictations
  load() {
    return this.loading ||= new Promise((resolve, reject) => {
      const file = name => fs.readFileSync(path.join(__dirname, name));
      const relaxed = file("tinyasr-relaxed.wasm");
      this.worker = new Worker(path.join(__dirname, "worker.js"));
      this.worker.on("error", err => { this.loading = null; reject(err); this.handlers.error?.(err.message); });
      this.worker.on("message", m => {
        if (m.type === "ready") {
          this.worker.postMessage({ type: "model", file: "fa.tzf", buf: zlib.gunzipSync(file("fa.tzf.gz")) });
        } else if (m.type === "loaded") resolve();
        else if (m.type === "events") this.events(m.ev);
        else if (m.type === "stopped") this.stopped.shift()?.();
        else if (m.type === "error") { this.loading = null; reject(new Error(m.text)); this.handlers.error?.(m.text); }
      });
      this.worker.postMessage({
        type: "init", wasm: WebAssembly.validate(relaxed) ? relaxed : file("tinyasr.wasm"),
        vad: zlib.gunzipSync(file("silero_vad.onnx.gz")), para: null, mt: null, threads: 1, helper: "",
      });
    });
  }

  events(events) {
    for (const e of events) {
      if (e.type === "commit" && e.words.length) this.handlers.words?.(join(e.words));
      else if (e.type === "partial") this.handlers.partial?.(join([...e.open, ...e.tail]));
    }
  }

  // handlers: words(text) final words, partial(text) still changing, level(0..1), error(message)
  async start(handlers, recorderPath) {
    this.handlers = handlers;
    const early = [];  // what is said while the model loads is kept, not lost
    let ready = false, rest = Buffer.alloc(0), complaint = "";
    const feed = x => this.worker.postMessage({ type: "audio", x }, [x.buffer]);
    const { command, args } = recorder(process.platform, recorderPath);
    const mic = this.mic = spawn(command, args, { windowsHide: true });
    mic.stdout.on("data", data => {
      const all = Buffer.concat([rest, data]), samples = all.length >> 1;
      rest = all.subarray(samples * 2);
      const x = new Float32Array(samples);
      let sum = 0;
      for (let i = 0; i < samples; i++) {
        x[i] = all.readInt16LE(i * 2) / 32768;
        sum += x[i] * x[i];
      }
      handlers.level?.(Math.min(1, Math.sqrt(Math.sqrt(sum / (samples || 1))) * 1.5));
      ready ? feed(x) : early.push(x);
    });
    mic.stderr.on("data", data => complaint += data);
    mic.on("error", err => handlers.error?.(err.code === "ENOENT"
      ? `برنامه‌ی ضبط «${command}» پیدا نشد. ${installHint(process.platform)}` : err.message));
    mic.on("close", () => { if (this.mic === mic) handlers.error?.(complaint.trim() || `${command} stopped`); });
    this.ready = this.load().then(() => {
      this.worker.postMessage({ type: "start", file: "fa.tzf", lang: "fa" });
      early.splice(0).forEach(feed);
      ready = true;
    });
    await this.ready;
  }

  // resolves once the last words have arrived
  async stop() {
    const mic = this.mic;
    this.mic = null;
    if (!mic) return;
    await new Promise(resolve => { mic.once("close", resolve); endRecorder(mic); });
    await this.ready.catch(() => {});
    if (!this.loading) return;
    await new Promise(resolve => {
      this.stopped.push(resolve);
      this.worker.postMessage({ type: "stop" });
    });
  }

  // ends the current utterance and starts the next one while the microphone keeps running; done() is called
  // once every word said before this has been delivered
  cut(done) {
    this.stopped.push(done);
    this.worker.postMessage({ type: "stop" });
    this.worker.postMessage({ type: "start", file: "fa.tzf", lang: "fa" });
  }

  dispose() {
    if (this.mic) endRecorder(this.mic);
    this.mic = null;
    this.worker?.terminate();
  }
}

module.exports = { Dictation, recorder, installHint, endRecorder };
