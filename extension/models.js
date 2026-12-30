// Speech models are downloaded when their language is first chosen, from the TinyASR commit named in
// models.json, and checked against the hash git has for the file in that commit. No VS Code here.
const crypto = require("crypto");
const fs = require("fs");
const https = require("https");
const path = require("path");
const table = require("./models.json");

const SOURCE = `https://raw.githubusercontent.com/dkaraush/tinyasr/${table.commit}/models/`;
const STALLED = 60000;  // give up after this long without a byte

const fileOf = (dir, model) => path.join(dir, `${model}.gz`);
const has = (dir, model) => fs.existsSync(fileOf(dir, model));
const gitHash = data => crypto.createHash("sha1").update(`blob ${data.length}\0`).update(data).digest("hex");

// https, not fetch: VS Code applies its proxy settings to it. Node gives each address of a server only 250 ms
// to answer before trying the next, which a slow network never makes.
const open = (url, signal) => new Promise((resolve, reject) =>
  https.get(url, { signal, autoSelectFamilyAttemptTimeout: 5000 }, resolve).on("error", reject));

async function download(dir, model, onPercent = () => {}, get = open) {
  if (has(dir, model)) return;
  const { sha, size } = table.models[model];
  const abort = new AbortController();
  let idle;
  const alive = () => {
    clearTimeout(idle);
    idle = setTimeout(() => abort.abort(new Error("the download stalled")), STALLED);
  };
  alive();
  try {
    const response = await get(`${SOURCE}${model}.gz`, abort.signal);
    if (response.statusCode !== 200) {
      response.resume();
      throw new Error(`the download failed with HTTP ${response.statusCode}`);
    }
    const parts = [];
    let got = 0;
    for await (const part of response) {
      alive();
      parts.push(part);
      got += part.length;
      onPercent(Math.min(100, Math.floor(got * 100 / size)));
    }
    const data = Buffer.concat(parts);
    if (gitHash(data) !== sha) throw new Error("the download does not match its checksum");
    fs.mkdirSync(dir, { recursive: true });
    const part = `${fileOf(dir, model)}.${process.pid}.part`;  // another window may be downloading it too
    fs.writeFileSync(part, data);
    fs.renameSync(part, fileOf(dir, model));
  } catch (err) {
    // a failed connection may have no message, only a code; a stall is the reason of the abort
    throw abort.signal.aborted ? abort.signal.reason : new Error(err.message || err.code);
  } finally {
    clearTimeout(idle);
  }
}

module.exports = { download, has, fileOf, gitHash };
