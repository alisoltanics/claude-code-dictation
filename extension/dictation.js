// Microphone (arecord, or sox on macOS and Windows) -> recognizer worker -> words. No VS Code here.
const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { Worker } = require("worker_threads");
const { speechOf } = require("./speech");
const { Gate } = require("./gate");
const { fileOf } = require("./models");
const { STRINGS, fill } = require("./strings");

const join = words => words.map((w, i) => (i && !w.join ? " " : "") + w.text).join("");

// Only the recorder differs between systems. Each one writes raw 16 kHz mono 16-bit sound of the default
// microphone to its output. "places" are where it may be installed without being on PATH.
const SOX_OUTPUT = ["-t", "raw", "-b", "16", "-e", "signed-integer", "-r", "16000", "-c", "1", "-"];
const RECORDERS = {
  linux: { command: "arecord", args: ["-q", "-t", "raw", "-f", "S16_LE", "-r", "16000", "-c", "1"], places: [],
    hint: "installLinux" },
  darwin: { command: "sox", args: ["-q", "--buffer", "3200", "-d", ...SOX_OUTPUT],
    places: ["/opt/homebrew/bin/sox", "/usr/local/bin/sox"], hint: "installMac" },
  win32: { command: "sox", args: ["-q", "--buffer", "3200", "-t", "waveaudio", "default", ...SOX_OUTPUT],
    places: ["C:\\Program Files (x86)\\sox-14-4-2\\sox.exe", "C:\\Program Files\\sox-14-4-2\\sox.exe"],
    hint: "installWindows" },
};
const recorderOf = platform => RECORDERS[platform] || RECORDERS.linux;
const installHint = (platform, strings = STRINGS.en) => strings[recorderOf(platform).hint];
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
    this.modelDir = __dirname;  // where the downloaded speech models are
    this.gate = new Gate();
    this.starting = null;  // the recognizer, once it is being started
    this.models = new Map();  // model file -> promise of it being loaded
    this.waiting = new Map();  // model file -> what resolves that promise
    this.mic = null;
    this.session = null;  // the "start" message of the language being heard
    this.early = null;  // sound kept while the model of that language is not there yet
    this.handlers = {};
    this.stopped = [];  // one callback for each "stop" sent to the recognizer, in order
  }

  engine() {
    return this.starting ||= new Promise((resolve, reject) => {
      const file = name => fs.readFileSync(path.join(__dirname, name));
      const relaxed = file("tinyasr-relaxed.wasm");
      const worker = this.worker = new Worker(path.join(__dirname, "worker.js"));
      // after an error everything is started again by the next recording
      const fail = message => {
        if (this.worker !== worker) return;
        this.worker = this.starting = null;
        worker.terminate();
        const error = new Error(message);
        reject(error);
        this.waiting.forEach(model => model.reject(error));
        this.waiting.clear();
        this.models.clear();
        this.stopped.splice(0).forEach(done => done());
        this.handlers.error?.(message);
      };
      worker.on("error", err => fail(err.message));
      worker.on("message", m => {
        if (m.type === "ready") resolve();
        else if (m.type === "loaded") this.waiting.get(m.file)?.resolve();
        else if (m.type === "events") this.events(m.ev);
        else if (m.type === "stopped") this.stopped.shift()?.();
        else if (m.type === "error") fail(m.text);
      });
      worker.postMessage({
        type: "init", wasm: WebAssembly.validate(relaxed) ? relaxed : file("tinyasr.wasm"),
        vad: zlib.gunzipSync(file("silero_vad.onnx.gz")), para: null, mt: null, threads: 1, helper: "",
      });
    });
  }

  // a model is loaded once and kept for the next dictations
  load(model) {
    if (!this.models.has(model)) {
      this.models.set(model, this.engine().then(() => new Promise((resolve, reject) => {
        this.waiting.set(model, { resolve, reject });
        const buf = zlib.gunzipSync(fs.readFileSync(fileOf(this.modelDir, model)));
        this.worker.postMessage({ type: "model", file: model, buf });
      })).catch(err => {
        this.models.delete(model);  // tried again the next time
        throw err;
      }));
    }
    return this.models.get(model);
  }

  // sound for the recognizer; it is kept while there is no model to hear it yet
  feed(x) {
    if (!x.length) return;
    if (this.early) this.early.push(x);
    else this.worker.postMessage({ type: "audio", x }, [x.buffer]);
  }

  // starts the recognizer in the chosen language as soon as its model is there; nothing said meanwhile is lost
  listen(language) {
    const { model, code } = speechOf(language);
    const session = this.session = { type: "start", file: model, lang: code };
    this.early ||= [];
    return this.ready = this.load(session.file).then(() => {
      if (this.session !== session) return this.ready;  // another language was chosen meanwhile
      this.worker.postMessage(session);
      const kept = this.early;
      this.early = null;
      kept.forEach(x => this.feed(x));
    });
  }

  // changes the language while the microphone keeps running; done() is called once every word of the old one
  // has been delivered
  switch(language, done) {
    if (!this.worker) return done();
    this.stopped.push(done);
    this.worker.postMessage({ type: "stop" });
    this.listen(language).catch(err => this.handlers.error?.(err.message));
  }

  events(events) {
    for (const e of events) {
      if (e.type === "commit" && e.words.length) this.handlers.words?.(join(e.words));
      else if (e.type === "partial") this.handlers.partial?.(join([...e.open, ...e.tail]));
    }
  }

  // handlers: words(text) final words, partial(text) still changing, level(0..1), error(message)
  async start(handlers, { recorderPath, language, filter = "off", strings = STRINGS.en } = {}) {
    this.handlers = handlers;
    this.gate.reset();
    this.gate.mode = filter;
    this.early = [];  // what is said while the model loads is kept, not lost
    let rest = Buffer.alloc(0), complaint = "";
    const { command, args } = recorder(process.platform, recorderPath);
    const mic = this.mic = spawn(command, args, { windowsHide: true });
    mic.stdout.on("data", data => {
      const all = Buffer.concat([rest, data]), samples = all.length >> 1;
      rest = all.subarray(samples * 2);
      const heard = new Float32Array(samples);
      for (let i = 0; i < samples; i++) heard[i] = all.readInt16LE(i * 2) / 32768;
      const x = this.gate.push(heard);
      if (!x.length) return;
      // the meter shows what gets through the filter
      let sum = 0;
      for (const v of x) sum += v * v;
      handlers.level?.(Math.min(1, Math.sqrt(Math.sqrt(sum / x.length)) * 1.5));
      this.feed(x);
    });
    mic.stderr.on("data", data => complaint += data);
    mic.on("error", err => handlers.error?.(err.code === "ENOENT"
      ? `${fill(strings.recorderMissing, { command })} ${installHint(process.platform, strings)}` : err.message));
    mic.on("close", () => { if (this.mic === mic) handlers.error?.(complaint.trim() || `${command} stopped`); });
    await this.listen(language);
  }

  // resolves once the last words have arrived
  async stop() {
    const mic = this.mic;
    this.mic = null;
    if (!mic) return;
    await new Promise(resolve => { mic.once("close", resolve); endRecorder(mic); });
    this.feed(this.gate.flush());
    await this.ready.catch(() => {});
    if (!this.worker) return;
    await new Promise(resolve => {
      this.stopped.push(resolve);
      this.worker.postMessage({ type: "stop" });
    });
  }

  // ends the current utterance and starts the next one while the microphone keeps running; done() is called
  // once every word said before this has been delivered
  cut(done) {
    if (!this.worker) return done();
    this.stopped.push(done);
    this.worker.postMessage({ type: "stop" });
    if (!this.early) this.worker.postMessage(this.session);
  }

  dispose() {
    if (this.mic) endRecorder(this.mic);
    this.mic = null;
    this.worker?.terminate();
  }
}

module.exports = { Dictation, recorder, installHint, endRecorder };
