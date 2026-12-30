// Adds "send what was dictated" to the Claude Code chat: a few lines appended to its webview script.
// The extension runs this at every VS Code start, so an update of Claude Code gets it again.
// By hand: node patch.js
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

const START = "\n/* voice-send */";

// An invisible secret made once on this machine: only text ending with it is sent, never an ordinary paste.
function token() {
  const file = path.join(os.homedir(), ".config", "claude-code-dictation", "token");
  try { return fs.readFileSync(file, "utf8").trim(); } catch {}
  const value = [...crypto.randomBytes(8)].map(b => b.toString(2).padStart(8, "0")).join("").replace(/0/g, "\u2063").replace(/1/g, "\u2064");
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, value, { mode: 0o600 });
  return value;
}

// runs inside the chat webview
function inChat(secret) {
  const inputOf = node => (node?.nodeType === 1 ? node : node?.parentElement)?.closest('[aria-label="Message input"]');
  // a pending permission or question gives the input a description: Enter would answer it, so nothing is sent
  const press = (input, ctrlKey) => input.textContent.trim() && !input.hasAttribute("aria-description") &&
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, ctrlKey, bubbles: true, cancelable: true }));
  document.addEventListener("paste", event => {
    const text = event.clipboardData?.getData("text/plain") ?? "";
    if (!text.endsWith(secret)) return;
    const input = inputOf(event.target);
    if (!input) return;  // somewhere else: an ordinary paste, so nothing is lost
    event.preventDefault();
    event.stopImmediatePropagation();
    // only the voice note, nothing said: it goes out with what is in the input, or not at all
    if (text.trimStart().startsWith("🎤") && (!input.textContent.trim() || input.hasAttribute("aria-description"))) return;
    // later, not now: VS Code pastes with execCommand("paste"), and the browser refuses an execCommand inside another
    setTimeout(() => {
      input.focus();
      document.execCommand("insertText", false, text.slice(0, -secret.length));
      setTimeout(() => {
        press(input, false);
        setTimeout(() => press(input, true), 250);  // for "Ctrl+Enter to send"; does nothing once the input is empty
      }, 250);
    }, 0);
  }, true);
}

// "present": it was already there; "added": the window has to be reloaded before it works
function apply(claudeDir) {
  const file = path.join(claudeDir, "webview", "index.js");
  const source = fs.readFileSync(file, "utf8");
  if (!source.includes('"aria-label":"Message input"')) throw new Error("the chat input is not where it was");
  const block = `${START}\n;(${inChat})(${JSON.stringify(token())});\n`;
  if (source.endsWith(block)) return "present";
  const at = source.indexOf(START);
  if (at < 0) fs.copyFileSync(file, `${file}.orig`);
  fs.writeFileSync(`${file}.tmp`, (at < 0 ? source : source.slice(0, at)) + block);
  fs.renameSync(`${file}.tmp`, file);
  return "added";
}

module.exports = { apply, token };

if (require.main === module) {
  const root = path.join(os.homedir(), ".vscode", "extensions");
  for (const name of fs.readdirSync(root).filter(n => n.startsWith("anthropic.claude-code-"))) {
    console.log(name, apply(path.join(root, name)));
  }
}
