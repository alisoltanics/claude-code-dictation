// What differs between Linux, macOS and Windows. Run: node --test test/
const test = require("node:test");
const assert = require("node:assert");
const path = require("path");
const { spawn } = require("child_process");
const { once } = require("events");
const { recorder, installHint, endRecorder } = require("../extension/dictation");
const { claudeCommand } = require("../extension/correct");

const none = () => false;
const only = wanted => file => file === wanted;
const RAW = ["-t", "raw", "-b", "16", "-e", "signed-integer", "-r", "16000", "-c", "1", "-"];

test("Linux records with arecord", () => {
  assert.deepStrictEqual(recorder("linux", "", none),
    { command: "arecord", args: ["-q", "-t", "raw", "-f", "S16_LE", "-r", "16000", "-c", "1"] });
});

test("macOS records the default microphone with sox", () => {
  assert.deepStrictEqual(recorder("darwin", "", none), { command: "sox", args: ["-q", "--buffer", "3200", "-d", ...RAW] });
});

test("macOS finds a Homebrew sox that is not on PATH", () => {
  assert.strictEqual(recorder("darwin", "", only("/opt/homebrew/bin/sox")).command, "/opt/homebrew/bin/sox");
});

test("Windows records the default wave device with sox", () => {
  assert.deepStrictEqual(recorder("win32", "", none),
    { command: "sox", args: ["-q", "--buffer", "3200", "-t", "waveaudio", "default", ...RAW] });
});

test("Windows finds sox where the SoX setup program puts it, which is not on PATH", () => {
  const installed = "C:\\Program Files (x86)\\sox-14-4-2\\sox.exe";
  assert.strictEqual(recorder("win32", "", only(installed)).command, installed);
});

test("a chosen recorder path wins", () => {
  assert.strictEqual(recorder("win32", "D:\\tools\\sox.exe", () => true).command, "D:\\tools\\sox.exe");
});

test("a missing recorder says how to install it", () => {
  assert.match(installHint("linux"), /alsa-utils/);
  assert.match(installHint("darwin"), /brew install sox/);
  assert.match(installHint("win32"), /SoX/);
});

test("the claude CLI is found in the native install folder, as claude.exe on Windows", () => {
  const home = path.join("/home", "someone");
  const unix = path.join(home, ".local", "bin", "claude"), windows = path.join(home, ".local", "bin", "claude.exe");
  assert.strictEqual(claudeCommand("linux", home, only(unix)), unix);
  assert.strictEqual(claudeCommand("win32", home, only(windows)), windows);
  assert.strictEqual(claudeCommand("darwin", home, none), "claude");
});

// cmd stands for the launchers that Chocolatey and Scoop put on PATH: the recorder is its child
test("stopping also ends a recorder started through a launcher", { skip: process.platform !== "win32", timeout: 15000 }, async () => {
  const launcher = spawn("cmd", ["/c", "node", "-e", "setInterval(() => process.stdout.write('x'), 100)"]);
  await once(launcher.stdout, "data");
  endRecorder(launcher);
  await once(launcher, "close");  // never comes while the recorder still holds the pipe
});
