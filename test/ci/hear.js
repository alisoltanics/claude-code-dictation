// The recorder of this system must hear a spoken «سلام», using the extension's own code. A virtual sound card
// that is both the default speaker and the default microphone is needed.  node test/ci/hear.js <built extension>
const { execFile } = require("child_process");
const path = require("path");
const { Dictation, recorder } = require(path.resolve(process.argv[2], "dictation.js"));

const sample = path.join(__dirname, "salam.ogg");
const speaker = process.platform === "win32" ? ["-t", "waveaudio", "default"] : ["-d"];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const play = () => new Promise((resolve, reject) =>
  execFile("sox", [sample, ...speaker], { timeout: 30000 }, error => error ? reject(error) : resolve()));

(async () => {
  const words = [], dictation = new Dictation();
  let loudest = 0;
  await dictation.start({
    words: text => words.push(text), partial() {}, level: value => loudest = Math.max(loudest, value),
    error: message => { console.error("recorder:", message); process.exit(1); },
  });
  await sleep(1500);
  for (let i = 0; i < 3; i++) {
    await play();
    await sleep(1500);
  }
  await dictation.stop();
  dictation.dispose();
  const heard = words.join(" ");
  console.log(`recorder: ${recorder(process.platform, "").command} | loudest level ${loudest.toFixed(2)} | heard: ${heard}`);
  process.exit(heard.includes("سلام") ? 0 : 1);
})().catch(error => { console.error(error); process.exit(1); });
