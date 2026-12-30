// The near-voice filter and the download of speech models. Run: node --test test/*.test.js
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { Readable } = require("stream");
const { Gate } = require("../extension/gate");
const { gitHash, download, has } = require("../extension/models");
const table = require("../extension/models.json");

const FRAME = 320;  // 20 ms
const tone = (seconds, amplitude) => Float32Array.from({ length: seconds * 16000 }, (_, i) => amplitude * Math.sin(i / 3));
const join = parts => {
  const all = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  parts.reduce((at, p) => (all.set(p, at), at + p.length), 0);
  return all;
};
// feeds the sound in uneven pieces, as a recorder does
function run(gate, sound) {
  const out = [];
  for (let at = 0; at < sound.length; at += 1000) out.push(gate.push(sound.slice(at, at + 1000)));
  out.push(gate.flush());
  return join(out);
}
const loudest = x => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
const second = (x, from, to) => x.subarray(from * 16000, to * 16000);

test("off leaves the sound as it is, without delay", () => {
  const gate = new Gate(), x = tone(1, 0.001);
  assert.strictEqual(gate.push(x), x);
  assert.strictEqual(gate.flush().length, 0);
});

test("after the near voice, a much quieter one is muted", () => {
  const out = run(new Gate("medium"), join([tone(2, 0.5), tone(2, 0.02)]));  // 28 dB quieter
  assert.strictEqual(out.length, 4 * 16000);
  assert.ok(loudest(second(out, 0, 2)) > 0.49);
  assert.ok(loudest(second(out, 2.6, 4)) < 0.002);
});

test("a far voice stays muted through a long stretch after the near one", () => {
  const out = run(new Gate("medium"), join([tone(2, 0.5), tone(20, 0.05)]));  // 20 dB quieter
  assert.ok(loudest(second(out, 18, 22)) < 0.002);
});

test("a voice that is only a little quieter still gets through", () => {
  const out = run(new Gate("medium"), join([tone(2, 0.5), tone(2, 0.2)]));  // 8 dB
  assert.ok(loudest(second(out, 2.6, 4)) > 0.19);
});

test("strict mutes what medium still lets through", () => {
  const sound = join([tone(2, 0.5), tone(2, 0.09)]);  // 15 dB
  assert.ok(loudest(second(run(new Gate("medium"), sound), 2.6, 4)) > 0.08);
  assert.ok(loudest(second(run(new Gate("strict"), sound), 2.6, 4)) < 0.01);
});

test("before anything loud was heard, quiet speech gets through", () => {
  assert.ok(loudest(run(new Gate("strict"), tone(2, 0.02))) > 0.019);
});

test("a click does not count as the near voice", () => {
  const out = run(new Gate("medium"), join([tone(1, 0.02), tone(1, 1).slice(0, FRAME), tone(2, 0.02)]));
  assert.ok(loudest(second(out, 2, 3)) > 0.019);
});

test("the start of a word is kept: a little before a loud part stays open", () => {
  const out = run(new Gate("medium"), join([tone(2, 0.5), tone(1, 0.001), tone(1, 0.5)]));
  assert.ok(loudest(second(out, 2.9, 3)) > 0.0009);  // just before the loud part
  assert.ok(loudest(second(out, 2.4, 2.6)) < 0.0001);  // the middle of the pause
});

test("models are pinned: every one has the hash and size of the commit build.py uses", () => {
  const build = fs.readFileSync(path.join(__dirname, "..", "build.py"), "utf8");
  assert.ok(build.includes(table.commit), "build.py and models.json name different commits");
  for (const [file, { sha, size }] of Object.entries(table.models)) {
    assert.match(sha, /^[0-9a-f]{40}$/, file);
    assert.ok(size > 1e6, file);
  }
  for (const language of table.languages) assert.ok(table.models[language.model], language.code);
});

test("the hash is the one git gives a file", () => {
  assert.strictEqual(gitHash(Buffer.from("hello\n")), "ce013625030ba8dba906f756967f9e9ca394464a");
});

const answering = (data, statusCode = 200) => async () => Object.assign(Readable.from([data]), { statusCode });
const withModel = async (data, run) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "models-"));
  table.models["test.tzf"] = { sha: gitHash(data), size: data.length };
  try { await run(dir); } finally {
    delete table.models["test.tzf"];
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

test("a model is downloaded once, checked and reported as it comes", () => withModel(crypto.randomBytes(5000), async dir => {
  const data = crypto.randomBytes(5000), percents = [];
  table.models["test.tzf"] = { sha: gitHash(data), size: data.length };
  assert.ok(!has(dir, "test.tzf"));
  await download(path.join(dir, "new"), "test.tzf", p => percents.push(p), answering(data));
  assert.ok(has(path.join(dir, "new"), "test.tzf"));
  assert.strictEqual(percents.at(-1), 100);
  await download(path.join(dir, "new"), "test.tzf", undefined, async () => assert.fail("downloaded again"));
}));

test("a download that does not match leaves nothing behind", () => withModel(Buffer.from("the model"), async dir => {
  await assert.rejects(download(dir, "test.tzf", undefined, answering(Buffer.from("something else"))), /checksum/);
  await assert.rejects(download(dir, "test.tzf", undefined, answering(Buffer.from("no"), 404)), /404/);
  assert.deepStrictEqual(fs.readdirSync(dir), []);
}));
