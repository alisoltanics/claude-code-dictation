// A microphone button that puts what you say into the Claude Code chat input, proofread. Saying the write phrase
// puts what was said so far into the input; saying the send phrase submits it. Both keep listening. The button
// ends the recording and only writes the rest.
const vscode = require("vscode");
const { Dictation } = require("./dictation");
const { correct } = require("./correct");
const { View } = require("./view");
const chat = require("./patch");
const { download, has } = require("./models");
const path = require("path");
const { SPEECH, speechOf, phrasesOf, phraseAtEnd } = require("./speech");
const { stringsOf, fill } = require("./strings");

const dictation = new Dictation();
const downloads = new Map();  // model file -> promise of it being downloaded
let item, view, ui, language, switching, modelDir, clock, ending, hold, sendEnd, draftEnd, draftAlone, stopEnd, startedAt;
// held: something was left unsent, so nothing after it may be sent until the next recording
let recording = false, canSend = false, cutting = false, held = false, pending = "", queue = Promise.resolve(), waiting = 0;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const setting = name => vscode.workspace.getConfiguration("voiceType").get(name);
const phrase = (name, spoken) => phrasesOf(setting(`${name}Phrase`), spoken, name);

// Another extension's input can only be reached through the clipboard: focus it, paste, put the clipboard back.
async function paste(text) {
  const previous = await vscode.env.clipboard.readText();
  await vscode.env.clipboard.writeText(text);
  // the argument keeps an editor selection from being added to the chat as a mention
  await vscode.commands.executeCommand("claude-vscode.focus", "keyboardOnly");
  await sleep(150);
  await vscode.commands.executeCommand("editor.action.clipboardPasteAction");
  await sleep(700);  // the chat reads the clipboard, and submits, after the command returns
  await vscode.env.clipboard.writeText(previous);
}

// The Claude extension keeps its connection settings here; the CLI needs the same ones.
function claudeEnv() {
  const list = vscode.workspace.getConfiguration("claudeCode").get("environmentVariables") || [];
  return Object.fromEntries(list.map(v => [v.name, String(v.value)]));
}

function listenForPhrase(heard) {
  const piece = sendEnd?.test(heard) || draftEnd?.test(heard);
  if (recording && !cutting && (piece || stopEnd?.test(heard))) {
    ending ||= setTimeout(piece ? takePiece : stop, 1200);
  } else {
    clearTimeout(ending);
    ending = null;
  }
}

// What was said up to a write or send phrase goes to the input; the microphone stays on for the next piece.
function takePiece() {
  ending = null;
  cutting = true;
  dictation.cut(() => {  // the recognizer has delivered every word of this message
    cutting = false;
    const send = !!sendEnd?.test(pending), end = send ? sendEnd : draftEnd;
    if (!end?.test(pending)) return view.update({ text: pending, partial: "" });  // it was not the phrase after all
    const raw = pending.replace(end, "").replace(/[\s،,]+$/, "").trim();
    pending = "";
    view.update({ text: "", partial: "" });
    enqueue(raw, send);
  });
}

// messages are proofread and written one at a time, in the order they were said
function enqueue(raw, send) {
  if (!raw && !send) return queue;  // a send phrase alone still submits what is in the input
  waiting++;
  const spoken = language;  // the next recording may be in another one
  queue = queue.then(() => deliver(raw, send, spoken))
    .catch(err => vscode.window.showErrorMessage(`${ui.name}: ${err.message}`))
    .finally(() => { waiting--; if (!recording) show("idle"); });
  return queue;
}
async function deliver(raw, send, spoken) {
  let text = raw, proofread = !raw;
  if (raw) {
    view.update({ out: { phase: "correcting", text: raw } });
    try {
      text = await correct(raw, { model: setting("model"), env: claudeEnv(), language: spoken });
      proofread = true;
    } catch (err) {
      vscode.window.showWarningMessage(fill(ui.proofreadFailed, { error: err.message }));
    }
  }
  const shown = text || ui.inInput, said = raw || shown;
  if (send && !canSend) vscode.window.showWarningMessage(ui.reloadToSend);
  // unproofread text is written but never sent
  const sent = send && !held && canSend && proofread && await countdown(shown, said);
  // text left unsent in the input would go out with the next message, so listening ends here
  let rest = "";
  if (send && !sent) {
    held = true;
    rest = withoutPhrases(await endRecording());
  }
  view.update({ out: { phase: sent ? "sent" : "written", text: shown, raw: said } });
  // the space keeps the next piece apart from this one
  if (sent) await paste(`${text}\n${ui.sentByVoice}${chat.token()}`);
  else if (text) await paste(`${text} `);
  enqueue(rest, false);  // what was said meanwhile is written after it, not lost
}

// a few seconds to read the text and stop it from being sent
async function countdown(text, raw) {
  view.update({ out: { phase: "countdown", text, raw, until: Date.now() + 3000 } });
  await vscode.commands.executeCommand("setContext", "voiceType.countdown", true);
  const go = await new Promise(resolve => {
    const timeout = setTimeout(() => resolve(true), 3000);
    hold = () => { clearTimeout(timeout); resolve(false); };
  });
  hold = null;
  await vscode.commands.executeCommand("setContext", "voiceType.countdown", false);
  return go;
}

// the status bar stays small; the words are shown in the panel
function show(state) {
  recording = state === "loading" || state === "listening";
  if (!recording) {
    clearTimeout(ending);
    ending = null;
    cutting = false;
  }
  vscode.commands.executeCommand("setContext", "voiceType.recording", recording);
  item.command = recording ? "voiceType.stop" : "voiceType.start";
  clearInterval(clock);
  item.text = state === "loading" ? `$(sync~spin) ${ui.preparing}`
    : waiting && !recording ? `$(sync~spin) ${ui.proofreading}` : `$(mic) ${ui.dictate}`;
  view.update({ state });
  if (state !== "listening") return;
  startedAt = Date.now();
  const two = n => String(n).padStart(2, "0");
  const tick = () => {
    const seconds = Math.floor((Date.now() - startedAt) / 1000);
    item.text = `$(debug-stop) ${two(Math.floor(seconds / 60))}:${two(seconds % 60)}`;
  };
  tick();
  clock = setInterval(tick, 1000);
  view.update({ started: startedAt });
}

// what the panel's language list shows: an arrow marks a model that is still to be downloaded
const languageList = () => Object.values(SPEECH).map(({ code, label, model }) => ({ code, label: has(modelDir, model) ? label : `${label} ↓` }));

// resolves to true once the model of the language is there; it is downloaded, with progress shown, when it is not
function getModel(spoken) {
  const { model, name } = speechOf(spoken);
  if (has(modelDir, model)) return Promise.resolve(true);
  if (!downloads.has(model)) {
    const options = { location: vscode.ProgressLocation.Notification, title: fill(ui.downloading, { language: name }) };
    const done = vscode.window.withProgress(options, progress => {
      let shown = 0;
      return download(modelDir, model, percent => {
        if (percent === shown) return;
        progress.report({ increment: percent - shown, message: `${percent}%` });
        shown = percent;
        view.update({ download: `${name} ${percent}%` });
      });
    });
    downloads.set(model, Promise.resolve(done)
      .then(() => true, err => {
        vscode.window.showErrorMessage(fill(ui.downloadFailed, { language: name, error: err.message }));
        return false;
      })
      .finally(() => {
        downloads.delete(model);
        view.update({ download: "", languages: languageList() });
      }));
  }
  return downloads.get(model);
}

async function start() {
  if (recording) return;
  const spoken = setting("speechLanguage");
  if (!has(modelDir, speechOf(spoken).model)) {
    // the microphone is not turned on by itself later: by then you may be doing something else
    await view.reveal();
    if (await getModel(spoken)) vscode.window.showInformationMessage(ui.modelReady);
    return;
  }
  pending = "";
  held = false;
  switching = null;
  listenIn(spoken);
  view.update({ text: "", partial: "", out: null, started: undefined });
  show("loading");
  await view.reveal();
  try {
    await dictation.start({
      words: text => { pending += (pending ? " " : "") + text; view.update({ text: pending, partial: "" }); listenForPhrase(pending); },
      partial: text => {
        if (!recording) return;
        view.update({ partial: text });
        listenForPhrase(`${pending} ${text}`);
      },
      level: value => recording && view.level(value),
      error: message => { vscode.window.showErrorMessage(`${ui.name}: ${message}`); stop(); },
    }, { recorderPath: setting("recorderPath"), language, filter: setting("noiseFilter"), strings: ui });
    if (recording) show("listening");
  } catch (err) {
    vscode.window.showErrorMessage(`${ui.name}: ${err.message}`);
    await stop();
  }
}
// the phrases of the language being heard
function listenIn(spoken) {
  language = spoken;
  const { heardAs } = speechOf(language);
  sendEnd = phraseAtEnd(phrase("send", language), true, heardAs);
  draftEnd = phraseAtEnd(phrase("write", language), false, heardAs);
  draftAlone = phraseAtEnd(phrase("write", language), true, heardAs);  // for the button, which must not drop a real last word
  stopEnd = phraseAtEnd(setting("stopPhrase"), false, heardAs);
  view.update(spokenPhrases(language));
}

// another language chosen while recording: what was said so far is written, not sent, and listening goes on
function switchLanguage(spoken) {
  clearTimeout(ending);
  ending = null;
  cutting = true;
  switching = spoken;
  dictation.switch(spoken, () => {
    cutting = false;
    switching = null;
    if (!recording) return;  // Done or Cancel was pressed meanwhile, and decides what happens to the words
    const raw = withoutPhrases(pending);
    pending = "";
    view.update({ text: "", partial: "" });
    enqueue(raw, false);  // proofread in the language it was said in
    listenIn(spoken);
  });
}

// turns the microphone off and returns what was not yet taken as a message
async function endRecording() {
  if (!recording) return "";
  show("idle");
  await dictation.stop();
  const rest = pending;
  pending = "";
  view.update({ text: "", partial: "" });
  return rest;
}
const withoutPhrases = text => [stopEnd, draftAlone, sendEnd].reduce((s, end) => end ? s.replace(end, "").trim() : s, text);
// the button: what is left is written into the input, not sent
async function stop() {
  if (!recording) return;
  await enqueue(withoutPhrases(await endRecording()), false);
  // give the room back to the chat, unless the bottom panel is also home to a terminal
  if (!vscode.window.terminals.length) {
    setTimeout(() => recording || waiting || vscode.commands.executeCommand("workbench.action.closePanel"), 1500);
  }
}
async function cancel() {
  held = true;
  hold?.();  // a message that is counting down is not sent either
  await endRecording();
}

// Claude Code updates replace its files, so this is checked at every start.
function patchChat() {
  const claude = vscode.extensions.getExtension("anthropic.claude-code");
  if (!claude) return;
  try {
    canSend = chat.apply(claude.extensionPath) === "present";
    if (!canSend) vscode.window.showInformationMessage(ui.patchReady);
  } catch (err) { vscode.window.showWarningMessage(fill(ui.patchFailed, { error: err.message })); }
}

// what the panel's guide says can be said
const spokenPhrases = spoken => ({
  phrase: setting("stopPhrase"), sendPhrase: phrase("send", spoken), writePhrase: phrase("write", spoken), canSend,
});

// The panel's own choices are kept in the settings, and come back through configure(). A workspace value wins
// over the user's, so that one has to be changed where there is one.
function save(name, value) {
  const config = vscode.workspace.getConfiguration("voiceType");
  const inWorkspace = config.inspect(name)?.workspaceValue !== undefined;
  return config.update(name, value, inWorkspace ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global);
}
function onPanel(command) {
  const spoken = command.startsWith("speech:") && command.slice("speech:".length);
  if (spoken) return SPEECH[spoken] && save("speechLanguage", spoken);
  const filter = command.startsWith("filter:") && command.slice("filter:".length);
  if (filter) return ["off", "medium", "strict"].includes(filter) && save("noiseFilter", filter);
  ({ start, stop, cancel, hold: () => hold?.(), guide: () => save("showGuide", !setting("showGuide")) })[command]?.();
}

// the language of the interface, at the start and whenever a setting changes
function configure() {
  ui = stringsOf(setting("displayLanguage"));
  item.tooltip = ui.tooltip;
  view.retitle(ui.name);
  const spoken = setting("speechLanguage");
  const filter = setting("noiseFilter");
  dictation.gate.mode = filter;  // also while recording
  view.update({ ui, speech: spoken, filter, languages: languageList(), showGuide: setting("showGuide") });
  // a language is downloaded as soon as it is chosen; while recording, the old one is heard until then
  const ready = getModel(spoken);
  if (recording) {
    ready.then(ok => {
      if (ok && recording && setting("speechLanguage") === spoken && (switching || language) !== spoken) switchLanguage(spoken);
    });
    return;
  }
  view.update(spokenPhrases(spoken));
  show("idle");
}

function activate(context) {
  modelDir = dictation.modelDir = path.join(context.globalStorageUri.fsPath, "models");
  ui = stringsOf(setting("displayLanguage"));
  patchChat();
  item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 1000);
  view = new View(context, onPanel);
  context.subscriptions.push(item, { dispose: () => dictation.dispose() },
    vscode.window.registerWebviewViewProvider("voiceType.view", view, { webviewOptions: { retainContextWhenHidden: true } }),
    vscode.commands.registerCommand("voiceType.start", start),
    vscode.commands.registerCommand("voiceType.stop", stop),
    vscode.commands.registerCommand("voiceType.cancel", cancel),
    vscode.commands.registerCommand("voiceType.hold", () => hold?.()),
    vscode.workspace.onDidChangeConfiguration(event => event.affectsConfiguration("voiceType") && configure()));
  configure();
  item.show();
}

module.exports = { activate };
