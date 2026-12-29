// Voice sending on this system: patch.js applied to the real Claude Code chat script, then a paste made the way
// VS Code makes it (execCommand) into a chat input, in Chromium.  node test/ci/paste.js <folder with webview/>
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");
const { apply, token } = require("../../extension/patch");

const folder = path.resolve(process.argv[2]);
const NOTE = "🎤";

(async () => {
  assert.strictEqual(apply(folder), "added");
  assert.strictEqual(apply(folder), "present");
  const source = fs.readFileSync(path.join(folder, "webview", "index.js"), "utf8");
  const block = source.slice(source.indexOf("\n/* voice-send */"));
  const secret = token();
  const cases = [  // name, pasted text, permission pending, draft already there, expected sent, expected left
    ["voice send", `سلام\n${NOTE}${secret}`, false, "", [`سلام\n${NOTE}`], ""],
    ["permission pending", `سلام${secret}`, true, "", [], "سلام"],
    ["ordinary paste", "سلام", false, "", [], "سلام"],
    ["send alone, with a draft", `\n${NOTE}${secret}`, false, "پیش‌نویس ", [`پیش‌نویس\n${NOTE}`], ""],
    ["send alone, empty input", `\n${NOTE}${secret}`, false, "", [], ""],
  ];
  const browser = await chromium.launch({ args: ["--blink-settings=javaScriptCanAccessClipboard=true,DOMPasteAllowed=true"] });
  const context = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] });
  let failed = 0;
  for (const needsCtrl of [false, true]) {
    for (const [name, text, pending, draft, sent, left] of cases) {
      const page = await context.newPage();
      await page.route("https://chat.test/", route => route.fulfill({ contentType: "text/html; charset=utf-8",
        body: '<div role="textbox" aria-label="Message input" contenteditable="true"></div>' }));
      await page.goto("https://chat.test/");
      await page.evaluate(needsCtrl => {
        window.sent = [];
        const input = document.querySelector("[role=textbox]");
        input.addEventListener("keydown", event => {
          if (event.key === "Enter" && (!needsCtrl || event.ctrlKey)) { window.sent.push(input.innerText); input.textContent = ""; }
        });
      }, needsCtrl);
      await page.evaluate(block);
      await page.evaluate(text => navigator.clipboard.writeText(text), text);
      const result = await page.evaluate(([pending, draft]) => new Promise(resolve => {
        const input = document.querySelector("[role=textbox]");
        if (pending) input.setAttribute("aria-description", "Allow Bash?");
        input.focus();
        if (draft) {
          input.textContent = draft;
          getSelection().selectAllChildren(input);
          getSelection().collapseToEnd();
        }
        document.execCommand("paste");
        setTimeout(() => resolve({ sent: window.sent, left: input.innerText }), 1000);
      }), [pending, draft]);
      const tidy = value => value.replace(/\u00a0/g, " ").trim();
      const got = { sent: result.sent.map(tidy), left: tidy(result.left) };
      const ok = JSON.stringify(got) === JSON.stringify({ sent, left });
      failed += !ok;
      console.log(ok ? "ok  " : "FAIL", `[${needsCtrl ? "Ctrl+Enter" : "Enter"}] ${name}`, ok ? "" : JSON.stringify(result));
      await page.close();
    }
  }
  await browser.close();
  process.exit(failed ? 1 : 0);
})().catch(error => { console.error(error); process.exit(1); });
