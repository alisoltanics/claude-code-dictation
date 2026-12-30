// The dictation panel under the editor: what is being heard, a level meter, stop and cancel.
const vscode = require("vscode");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

class View {
  constructor(context, onCommand) {
    this.context = context;
    this.onCommand = onCommand;
    this.view = null;
    this.data = { state: "idle", text: "", partial: "" };
  }

  resolveWebviewView(view) {
    this.view = view;
    const { webview } = view, root = this.context.extensionUri;
    view.title = this.title;
    webview.options = { enableScripts: true, localResourceRoots: [root] };
    const uri = name => webview.asWebviewUri(vscode.Uri.joinPath(root, name)).toString();
    const values = {
      nonce: crypto.randomBytes(16).toString("base64"), csp: webview.cspSource,
      regular: uri("Vazirmatn-Regular.ttf"), bold: uri("Vazirmatn-Bold.ttf"),
    };
    webview.html = fs.readFileSync(path.join(__dirname, "view.html"), "utf8").replace(/\{(\w+)\}/g, (all, key) => values[key] ?? all);
    webview.onDidReceiveMessage(message => message === "ready" ? webview.postMessage(this.data) : this.onCommand(message));
    view.onDidDispose(() => { this.view = null; });
  }

  retitle(title) {
    this.title = title;
    if (this.view) this.view.title = title;
  }

  // opens the panel without taking the cursor away from where you are
  async reveal() {
    if (this.view) this.view.show(true);
    else await vscode.commands.executeCommand("voiceType.view.focus", { preserveFocus: true });
  }

  update(data) {
    this.data = { ...this.data, ...data };
    this.view?.webview.postMessage(this.data);
  }

  level(level) {
    this.view?.webview.postMessage({ level });
  }
}

module.exports = { View };
