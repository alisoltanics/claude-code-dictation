// Speech languages, spoken phrases and the texts of the interface. Run: node --test test/*.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { SPEECH, speechOf, phrasesOf, phraseAtEnd } = require("../extension/speech");
const { STRINGS, stringsOf, fill } = require("../extension/strings");
const { systemPrompt } = require("../extension/correct");
const manifest = require("../extension/package.json");

const settings = manifest.contributes.configuration.properties;
const match = (language, name, ownSentence, heard) =>
  phraseAtEnd(phrasesOf("default", language, name), ownSentence, speechOf(language).heardAs)?.test(heard);

test("English is the default for speech and for the interface", () => {
  assert.strictEqual(settings["voiceType.speechLanguage"].default, "en");
  assert.strictEqual(settings["voiceType.displayLanguage"].default, "en");
  assert.strictEqual(speechOf(undefined), SPEECH.en);
  assert.strictEqual(stringsOf("xx"), STRINGS.en);
});

test("the settings offer exactly the languages that exist", () => {
  assert.deepStrictEqual(settings["voiceType.speechLanguage"].enum, Object.keys(SPEECH));
  assert.deepStrictEqual(settings["voiceType.displayLanguage"].enum, Object.keys(STRINGS));
});

test("every language has every text, with the same placeholders", () => {
  const holes = text => (text.match(/\{\w+\}/g) || []).sort();
  for (const [language, strings] of Object.entries(STRINGS)) {
    assert.deepStrictEqual(Object.keys(strings).sort(), Object.keys(STRINGS.en).sort(), language);
    for (const key of Object.keys(strings)) assert.deepStrictEqual(holes(strings[key]), holes(STRINGS.en[key]), `${language}.${key}`);
  }
});

test("placeholders are filled, and unknown ones are left", () => {
  assert.strictEqual(fill("Sending in {seconds}s {other}", { seconds: 3 }), "Sending in 3s {other}");
});

test("the default phrases follow the speech language", () => {
  assert.strictEqual(settings["voiceType.sendPhrase"].default, "default");
  assert.strictEqual(settings["voiceType.writePhrase"].default, "default");
  assert.strictEqual(phrasesOf("default", "en", "send"), "submit");
  assert.strictEqual(phrasesOf("default", "en", "write"), "send");
  assert.strictEqual(phrasesOf("default", "fa", "send"), "ارسال کن, ارسال");
  assert.strictEqual(phrasesOf("go", "en", "send"), "go");
  assert.strictEqual(phrasesOf("", "en", "send"), "");  // empty turns it off
});

test("English: submit must stand on its own, send only has to be last", () => {
  assert.ok(match("en", "send", true, "Fix the form. Submit."));
  assert.ok(!match("en", "send", true, "the button should submit"));
  assert.ok(match("en", "write", false, "fix the form send"));
});

test("English does not take the Persian model's spellings of send", () => {
  assert.ok(!match("en", "write", false, "that is what I said"));
  assert.ok(!match("en", "write", false, "keep it in the sand"));
});

test("Persian still accepts the ways send and «ارسال کن» are heard", () => {
  assert.ok(match("fa", "write", false, "فرم رو درست کن سند"));
  assert.ok(match("fa", "send", true, "فرم رو درست کن. ارسال کنید"));
  assert.ok(!match("fa", "send", true, "فایل رو ارسال کن"));
});

test("an empty phrase matches nothing", () => {
  assert.strictEqual(phraseAtEnd("", false), null);
});

test("a language without phrases of its own has none by default", () => {
  assert.strictEqual(phrasesOf("default", "de", "send"), "");
  assert.strictEqual(phrasesOf("default", "de", "write"), "");
  assert.strictEqual(phrasesOf("absenden", "de", "send"), "absenden");
});

test("a sentence may end as other scripts end it", () => {
  for (const end of ["。", "？", "।", "۔", "።", "။"]) assert.ok(phraseAtEnd("go", true).test(`abc${end} go`), end);
});

test("every speech language has a proofreading prompt that names it", () => {
  assert.match(systemPrompt("en"), /English speech-recognition output/);
  assert.match(systemPrompt("fa"), /Persian speech-recognition output/);
  assert.match(systemPrompt("de"), /German speech-recognition output/);
  assert.match(systemPrompt("zh-Hant"), /Chinese \(Traditional\) speech-recognition output/);
  for (const code of Object.keys(SPEECH)) assert.ok(systemPrompt(code).includes("<dictation>"), code);
});

test("the panel shows right-to-left text from the right, also when it starts with an English word", () => {
  const panel = fs.readFileSync(path.join(__dirname, "..", "extension", "view.html"), "utf8");
  const directionOf = eval(panel.match(/const directionOf = (.*);/)[1]);
  assert.strictEqual(directionOf("reload رو بزن"), "rtl");
  assert.strictEqual(directionOf("שלום"), "rtl");
  assert.strictEqual(directionOf("Reload the service."), "ltr");
});
