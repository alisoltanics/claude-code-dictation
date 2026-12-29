// A microphone button that puts what you say into the Claude Code chat input, proofread. Saying the write phrase
// puts what was said so far into the input; saying the send phrase submits it. Both keep listening. The button
// ends the recording and only writes the rest.
const vscode = require("vscode");
const { Dictation } = require("./dictation");
const { correct } = require("./correct");
const { View } = require("./view");
const chat = require("./patch");

const dictation = new Dictation();
let item, view, clock, ending, hold, sendEnd, draftEnd, draftAlone, stopEnd, startedAt;
// held: something was left unsent, so nothing after it may be sent until the next recording
let recording = false, canSend = false, cutting = false, held = false, pending = "", queue = Promise.resolve(), waiting = 0;
// Ends every message sent by voice, so that Claude knows nobody read it before pressing Enter.
const SENT_BY_VOICE = "🎤 (ارسال صوتی: اگه تغییر حساسه، قبل از اعمال دوباره بپرس)";
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const setting = name => vscode.workspace.getConfiguration("voiceType").get(name);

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

// A phrase counts only at the very end of what was said. With ownSentence it must also be a sentence of its own:
// required for sending, not for writing, which costs nothing if it was not meant.
function phraseAtEnd(phrases, ownSentence) {
  // the model is Persian: a spoken "send" comes out in many ways, all seen in real use
  const heardAs = [["send", "sen", "sent", "sand", "said", "سند", "سِند", "سن", "سنت"], ["تموم", "تمام"], ["کن", "کنه", "کنید", "کنین", "کُن"]];
  const word = w => {
    const same = heardAs.find(group => group.includes(w.toLowerCase()));
    return same ? `(?:${same.join("|")})` : w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  };
  const options = (phrases || "").split(/[,،]/).map(p => p.trim()).filter(Boolean)
    .map(p => p.split(/\s+/).map(word).join("[\\s\\p{P}]*"));
  if (!options.length) return null;
  const before = ownSentence ? "(?<=^\\s*|[.!?؟…،,:؛]\\s*)" : "(?<![\\p{L}\\p{M}\\u200c])";  // not the end of a joined word
  return new RegExp(`${before}(?:${options.join("|")})[\\s\\p{P}]*$`, "iu");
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
  queue = queue.then(() => deliver(raw, send))
    .catch(err => vscode.window.showErrorMessage(`گفتار: ${err.message}`))
    .finally(() => { waiting--; if (!recording) show("idle"); });
  return queue;
}
async function deliver(raw, send) {
  let text = raw, proofread = !raw;
  if (raw) {
    view.update({ out: { phase: "correcting", text: raw } });
    try {
      text = await correct(raw, { model: setting("model"), env: claudeEnv() });
      proofread = true;
    } catch (err) {
      vscode.window.showWarningMessage(`گفتار: تصحیح نشد و متن خام نوشته شد (${err.message})`);
    }
  }
  const shown = text || "متنی که تو کادر چته", said = raw || shown;
  if (send && !canSend) vscode.window.showWarningMessage("گفتار: برای ارسال صوتی یه بار «Developer: Reload Window» بزنید.");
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
  if (sent) await paste(`${text}\n${SENT_BY_VOICE}${chat.token()}`);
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
  item.text = state === "loading" ? "$(sync~spin) آماده‌سازی" : waiting && !recording ? "$(sync~spin) تصحیح" : "$(mic) گفتار";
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

async function start() {
  if (recording) return;
  pending = "";
  held = false;
  sendEnd = phraseAtEnd(setting("sendPhrase"), true);
  draftEnd = phraseAtEnd(setting("writePhrase"), false);
  draftAlone = phraseAtEnd(setting("writePhrase"), true);  // for the button, which must not drop a real last word
  stopEnd = phraseAtEnd(setting("stopPhrase"), false);
  view.update({ text: "", partial: "", out: null, started: undefined, phrase: setting("stopPhrase"), sendPhrase: setting("sendPhrase"), writePhrase: setting("writePhrase"), canSend });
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
      error: message => { vscode.window.showErrorMessage(`گفتار: ${message}`); stop(); },
    }, setting("recorderPath"));
    if (recording) show("listening");
  } catch (err) {
    vscode.window.showErrorMessage(`گفتار: ${err.message}`);
    await stop();
  }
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
    if (!canSend) vscode.window.showInformationMessage("گفتار: ارسال صوتی آماده شد؛ «Developer: Reload Window» رو بزنید.");
  } catch (err) { vscode.window.showWarningMessage(`گفتار: ارسال صوتی فعال نشد (${err.message})`); }
}

function activate(context) {
  patchChat();
  item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 1000);
  item.tooltip = "گفتار به چت Claude (Ctrl+Alt+M)";
  view = new View(context, command => ({ start, stop, cancel, hold: () => hold?.() })[command]?.());
  context.subscriptions.push(item, { dispose: () => dictation.dispose() },
    vscode.window.registerWebviewViewProvider("voiceType.view", view, { webviewOptions: { retainContextWhenHidden: true } }),
    vscode.commands.registerCommand("voiceType.start", start),
    vscode.commands.registerCommand("voiceType.stop", stop),
    vscode.commands.registerCommand("voiceType.cancel", cancel),
    vscode.commands.registerCommand("voiceType.hold", () => hold?.()));
  show("idle");
  item.show();
}

module.exports = { activate };
