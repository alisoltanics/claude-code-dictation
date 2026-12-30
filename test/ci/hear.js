// The recorder of this system must hear a spoken «سلام», using the extension's own code. A virtual sound card
// that is both the default speaker and the default microphone is needed.  node test/ci/hear.js <built extension>
const { execFile } = require("child_process");
const path = require("path");
const { Dictation, recorder } = require(path.resolve(process.argv[2], "dictation.js"));

const { download } = require(path.resolve(process.argv[2], "models.js"));

const sample = path.join(__dirname, "salam.ogg");
const speaker = process.platform === "win32" ? ["-t", "waveaudio", "default"] : ["-d"];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const play = () => new Promise((resolve, reject) =>
  execFile("sox", [sample, ...speaker], { timeout: 30000 }, error => error ? reject(error) : resolve()));

// says where it is, and gives up by itself if it hangs there
let stage = "starting the recorder and loading the model";
const step = next => console.log(`${new Date().toISOString().slice(11, 19)} ${stage = next}`);
step(stage);
setTimeout(() => { console.error(`gave up while: ${stage} | loudest level ${loudest.toFixed(2)}`); process.exit(1); }, 120000);
let loudest = 0;

(async () => {
  await download(path.resolve(process.argv[2]), "fa.tzf");
  const words = [], dictation = new Dictation();
  await dictation.start({
    words: text => words.push(text), partial() {}, level: value => loudest = Math.max(loudest, value),
    error: message => { console.error("recorder:", message); process.exit(1); },
  }, { language: "fa" });
  step("recording");
  await sleep(1500);
  for (let i = 0; i < 3; i++) {
    step(`playing the sample, ${i + 1} of 3`);
    await play();
    await sleep(1500);
  }
  step("stopping");
  await dictation.stop();
  dictation.dispose();
  const heard = words.join(" ");
  console.log(`recorder: ${recorder(process.platform, "").command} | loudest level ${loudest.toFixed(2)} | heard: ${heard}`);
  process.exit(heard.includes("سلام") ? 0 : 1);
})().catch(error => { console.error(error); process.exit(1); });
