// What differs between the languages you can speak, and how a spoken phrase is found. No VS Code here.
// The languages and their models are in models.json; the same list is in package.json for the setting.
const table = require("./models.json");

// Only English and Persian have phrases of their own: they are the ones tried with a recognizer. In the other
// languages nothing is said to write or send until you choose a phrase in the settings.
const PHRASES = {
  en: { send: "submit", write: "send" },
  fa: {
    send: "ارسال کن, ارسال", write: "send",
    // the model is Persian: a spoken "send" comes out in many ways, all seen in real use
    heardAs: [["send", "sen", "sent", "sand", "said", "سند", "سِند", "سن", "سنت"], ["تموم", "تمام"], ["کن", "کنه", "کنید", "کنین", "کُن"]],
  },
};
const SPEECH = Object.fromEntries(table.languages.map(({ code, model, name, native }) =>
  [code, { code, model, name, label: native ? `${name} - ${native}` : name, send: "", write: "", heardAs: [], ...PHRASES[code] }]));
const speechOf = language => SPEECH[language] || SPEECH.en;

// name is "send" or "write"; the setting value "default" means the phrase of the speech language
const phrasesOf = (value, language, name) => value === "default" ? speechOf(language)[name] : value || "";

// A phrase counts only at the very end of what was said. With ownSentence it must also be a sentence of its own:
// required for sending, not for writing, which costs nothing if it was not meant.
function phraseAtEnd(phrases, ownSentence, heardAs = []) {
  const word = w => {
    const same = heardAs.find(group => group.includes(w.toLowerCase()));
    return same ? `(?:${same.join("|")})` : w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  };
  const options = (phrases || "").split(/[,،]/).map(p => p.trim()).filter(Boolean)
    .map(p => p.split(/\s+/).map(word).join("[\\s\\p{P}]*"));
  if (!options.length) return null;
  const before = ownSentence ? "(?<=^\\s*|[.!?؟…،,:؛。！？，、：；।॥۔።။]\\s*)"
    : "(?<![\\p{L}\\p{M}\\u200c])";  // not the end of a joined word
  return new RegExp(`${before}(?:${options.join("|")})[\\s\\p{P}]*$`, "iu");
}

module.exports = { SPEECH, speechOf, phrasesOf, phraseAtEnd };
