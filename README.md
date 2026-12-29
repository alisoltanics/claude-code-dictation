# Persian voice typing for Claude Code in VS Code

Press a microphone button, speak Persian, and your words appear in the Claude Code chat input, proofread. Say **send** to write them into the input, or «ارسال کن» to submit the message, while the microphone keeps listening.

Speech recognition runs entirely on your own machine. Only the recognized **text** goes to Claude, for proofreading.

![Listening](docs/voice-listening.png)

![Proofread message counting down before it is sent](docs/voice-sending.png)

**Linux** is what it is used on. **macOS and Windows** support is experimental: it is checked on GitHub's virtual machines, but has not been tried on a real computer yet. Reports are welcome.

> This is an unofficial, personal project. It is not affiliated with or endorsed by Anthropic, Telegram or Microsoft. To support voice sending it modifies a file of the installed Claude Code extension (see [How voice sending works](#how-voice-sending-works)).

## Contents

- [Features](#features)
- [Requirements](#requirements)
- [Install](#install)
- [Usage](#usage)
- [Settings](#settings)
- [Troubleshooting](#troubleshooting)
- [Update and uninstall](#update-and-uninstall)
- [What we used](#what-we-used)
- [How it works](#how-it-works)
- [Privacy and security](#privacy-and-security)
- [Limitations and test status](#limitations-and-test-status)
- [License and credits](#license-and-credits)

## Features

- Offline Persian speech-to-text with [TinyASR](https://github.com/dkaraush/tinyasr), live while you speak.
- Claude proofreads the text before it reaches the input: fixes misheard words and punctuation, and follows spoken editing instructions such as «علامت سؤال بذار» (add a question mark).
- Hands-free: one spoken phrase writes into the input, another submits, with a 3 second countdown in which you can stop it.
- Messages sent by voice carry a 🎤 note asking Claude to confirm again before sensitive changes.
- A panel at the bottom of VS Code with a level meter, the live text, what was corrected, and a short guide.
- No npm packages and no build tools: plain JavaScript, downloaded and packaged by one Python script on all three systems.

## Requirements

| What | Why | Tested with |
|---|---|---|
| Linux, macOS or Windows | macOS and Windows are experimental | Ubuntu, GNOME on Wayland, x86_64 |
| A recorder: `arecord` on Linux, [SoX](https://sourceforge.net/projects/sox/) on macOS and Windows | Records the default microphone | `arecord` 1.2.9 |
| [VS Code](https://code.visualstudio.com/) 1.90 or newer | Runs the extension | 1.148.0 |
| Claude Code extension for VS Code | The chat that receives your text | 2.1.358 |
| [Claude Code CLI](https://docs.claude.com/en/docs/claude-code/setup) (`claude`), signed in | Proofreads the text. The CLI must be installed separately from the VS Code extension. | 2.1.331 |
| Python 3 and `git` | Only to download and package | Python 3.12.3 |

The download is about 40 MB (mostly the Persian model).

## Install

### 1. Install the prerequisites

**Linux** (Debian / Ubuntu)

```bash
sudo apt install alsa-utils git python3
```

**macOS** (with [Homebrew](https://brew.sh/))

```bash
brew install sox git python
```

In VS Code, run **Shell Command: Install 'code' command in PATH** from the command palette.

**Windows** (PowerShell)

```powershell
winget install ChrisBagwell.SoX
winget install Git.Git
winget install Python.Python.3.12
```

Close and reopen the terminal and VS Code afterwards, so they see the new programs. Install the Claude CLI with its **native installer**: a `claude.cmd` from npm cannot be used.

### 2. Check them

```bash
code --version        # VS Code command line is available
claude -p "say ok"    # the Claude CLI answers
```

Check that your microphone records. Speak for three seconds, then listen:

```bash
arecord -d 3 -f cd test.wav && aplay test.wav          # Linux
sox -d test.wav trim 0 3 && sox test.wav -d            # macOS
sox -t waveaudio default test.wav trim 0 3             # Windows, then open test.wav
```

If `claude -p "say ok"` fails, fix that first: without it your text is written raw and never sent by voice.

### 3. Download and build

```bash
git clone https://github.com/alisoltanics/claude-code-persian-voice.git
cd claude-code-persian-voice
python3 build.py      # Windows: py build.py
```

The first run downloads TinyASR's WebAssembly engine, the Persian model and the voice activity detector into `vendor/`. Every file is pinned to one TinyASR commit and checked by SHA-256. The result is `voice-type-fa.vsix`.

### 4. Install and reload

```bash
code --install-extension voice-type-fa.vsix --force
```

Open the command palette (`Ctrl+Shift+P`, on macOS `Cmd+Shift+P`) and run **Developer: Reload Window**.

On its first start the extension prepares voice sending and shows a notification asking you to reload **once more**. Do that too. Until then, text is written into the chat but not sent.

### 5. Try it

1. Open a Claude Code chat.
2. Click **🎤 گفتار** in the status bar (bottom right), or press `Ctrl+Alt+M` (`Ctrl+Option+M` on macOS).
3. Say something in Persian. The waveform moves and the words appear in the panel.
4. Click **تموم شد**. The proofread text is in the chat input, not sent.

On macOS, allow VS Code to use the microphone when asked.

## Usage

### Start

- Status bar button **🎤 گفتار**
- Microphone icon in the title bar of the Claude Code view or tab
- `Ctrl+Alt+M` (press again to stop)

The model loads on the first use. What you say during loading is kept.

### Send or just write

| You do | What happens |
|---|---|
| Say **send**, then pause | What you said so far is proofread and **written** into the input, not sent. Listening continues. |
| Pause, then say **ارسال کن** on its own | The input is **sent** after a 3 second countdown, including what you just said and what was written before. Listening continues. |
| Click **تموم شد** (or `Ctrl+Alt+M`) | The rest is proofread and **written** into the input, not sent. Recording stops. A message already counting down is still sent. |
| Click **انصراف** | Recording stops and the words not yet processed are dropped. A message counting down is written but not sent. |
| Click **نفرست** or press `Esc` during the countdown | The message is written but not sent, followed by anything you said after it. Recording stops. |

**ارسال کن** must stand on its own, after a pause or a comma, because it submits. The recognizer often drops «کن», so **ارسال** alone counts too, as do «ارسال کنه» and «ارسال کنید». **send** only has to be the last word before a pause, because it only writes. "send the report" stays part of your message. «ارسال کن» said alone sends what is already in the input, and does nothing when the input is empty.

Nothing is sent, and the text stays in the input, when:

- Claude is waiting for your permission or answer (pressing Enter would answer it). The text goes out with your next message,
- proofreading failed or timed out (the raw text is written),
- voice sending is not active yet (reload the window).

### Spoken editing instructions

Say them as part of your dictation; the proofreader applies them and removes the instruction words.

| Say | Meaning |
|---|---|
| «علامت سؤال بذار» / «علامت سؤالش کن» | Add a question mark |
| «نقطه بذار» | Add a period |
| «برو خط بعد» | New line |
| «نه، منظورم ... بود» | Replace what I just said |

### The panel's Persian labels

| Label | English |
|---|---|
| گفتار | Speech |
| تموم شد | Done |
| انصراف | Cancel |
| نفرست | Don't send |

### The 🎤 note on voice messages

A message sent by voice ends with:

```
🎤 (ارسال صوتی: اگه تغییر حساسه، قبل از اعمال دوباره بپرس)
```

It means: "Sent by voice. If the change is sensitive, ask again before applying it." Nobody read the text before it was submitted, so this asks Claude to confirm first. Messages you send with Enter do not have it. It is an instruction to the model, not an enforced permission, so keep your normal Claude Code permission settings.

## Settings

Add these to VS Code `settings.json` (or search "Voice typing" in Settings).

| Setting | Default | Description |
|---|---|---|
| `voiceType.sendPhrase` | `ارسال کن, ارسال` | Comma-separated phrases that submit. Empty: never send by voice. |
| `voiceType.writePhrase` | `send` | Comma-separated phrases that write into the input without sending. |
| `voiceType.stopPhrase` | empty | Phrase that ends the recording and writes without sending. |
| `voiceType.model` | `haiku` | Model that proofreads. Any name your `claude --model` accepts. |
| `voiceType.recorderPath` | empty | Full path of `arecord` or `sox`, if it is not found by itself. |

If you reach Claude through a proxy or gateway, or with an API key, put those variables in `claudeCode.environmentVariables` in VS Code settings. The proofreader reads them from there. It does **not** load the `env` block of `~/.claude/settings.json`.

## Troubleshooting

| Problem | Fix |
|---|---|
| No 🎤 button | Run **Developer: Reload Window**. Check `code --list-extensions \| grep voice`. |
| Waveform stays flat | Run the microphone test above and choose the right default input device in your system sound settings. On macOS also allow VS Code under **System Settings > Privacy & Security > Microphone**. |
| «برنامه‌ی ضبط پیدا نشد» (recorder not found) | Install it (step 1) and restart VS Code, or set `voiceType.recorderPath`. |
| Windows: proofreading always fails | Install the Claude CLI with its native installer, so that `claude.exe` exists. |
| macOS: `build.py` reports `CERTIFICATE_VERIFY_FAILED` | With Python from python.org, run its **Install Certificates** command, or use Homebrew's Python. |
| "تصحیح نشد" (proofreading failed) | Run `claude -p --model haiku "hi"`. If it fails, set `voiceType.model` to a model that works for you, and see the note on environment variables above. |
| Saying «ارسال کن» only writes the text | Run **Developer: Reload Window** once. |
| Stopped sending after a Claude Code update | The update replaced the patched file. Reload the window; the extension patches it again and asks for one more reload. Or run `node extension/patch.js`, then reload. |
| "ارسال صوتی فعال نشد" | Claude Code changed its chat page and the patch no longer fits. Dictation still works; sending needs `extension/patch.js` to be updated. |
| A phrase is not recognized | Pause a little longer before it, say it alone, and check the panel to see what was heard. You can add that spelling to `voiceType.sendPhrase` or `voiceType.writePhrase`. |

## Update and uninstall

Run these in the project folder. On Windows, use `py` instead of `python3`.

Update:

```bash
git pull
python3 build.py
code --install-extension voice-type-fa.vsix --force
```

Uninstall, including the change made to the Claude Code extension:

```bash
code --uninstall-extension local.voice-type-fa
python3 build.py --unpatch
```

Then reload the window.

## What we used

| Piece | Role | License |
|---|---|---|
| [TinyASR](https://github.com/dkaraush/tinyasr) by dkaraush, a lightweight speech-to-text engine ([live web demo](https://dkaraush.github.io/tinyasr/web/), [models published under Telegram's account on Hugging Face](https://huggingface.co/TelegramMessenger/TinyASR)) | Turns speech into text. We use its WebAssembly build and the worker code from its web demo. | GPL-3.0-or-later |
| TinyASR Persian model `fa.tzf` (about 36 MB) | The language model, trained primarily on [YODAS v3](https://huggingface.co/datasets/espnet/yodas3) ([CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)) | GPL-3.0-or-later |
| [Silero VAD](https://github.com/snakers4/silero-vad) | Detects when someone is speaking | MIT |
| `arecord` (ALSA) on Linux, [SoX](https://sourceforge.net/projects/sox/) on macOS and Windows | Microphone capture: 16 kHz, mono, 16-bit. Installed by you, not bundled. | GPL |
| WebAssembly with SIMD, Node.js `worker_threads` | Runs the recognizer off the main thread inside VS Code | |
| VS Code extension API | Status bar button, bottom panel (webview), commands, key bindings | |
| Claude Code CLI (`claude -p`) | Proofreading | |
| Claude Code extension for VS Code | Where the text goes | |
| [Vazirmatn](https://github.com/rastikerdar/vazirmatn) | Persian font of the panel | OFL-1.1 |
| Python standard library | `build.py` downloads the engine and packs the `.vsix` | |

The project was built with Claude Code.

## How it works

```
microphone
  -> arecord or SoX (raw 16 kHz audio)
  -> TinyASR in a worker thread (Silero VAD + Persian model)     all on your machine
  -> live text in the bottom panel
  -> a spoken phrase ("send" or «ارسال کن») or the Done button
  -> claude -p (proofreading)                                    text only, over the network
  -> 3 second countdown (only when sending)
  -> clipboard paste into the Claude Code chat input
  -> Enter, pressed by the patched chat page (only when sending)
```

### Files

| File | What it does |
|---|---|
| `extension/extension.js` | Commands, spoken phrases, countdown, paste into the chat |
| `extension/dictation.js` | Runs the recorder of your system and the recognizer worker |
| `extension/correct.js` | The proofreading prompt and the `claude -p` call |
| `extension/patch.js` | Adds voice sending to the Claude Code chat page |
| `extension/view.js`, `extension/view.html` | The bottom panel |
| `build.py` | Downloads the engine and model into `vendor/`, extracts the worker code, packs the extension; `--unpatch` |
| `test/` | Tests of what differs between systems and of `build.py` |

### Recognition

The recognizer is TinyASR's browser worker. `build.py` takes it from TinyASR's web page and adds a few lines so it runs under Node. The model is loaded once and reused.

A spoken phrase counts when it is at the very end of what was heard and nothing new arrives for 1.2 seconds; a sending phrase must also start the text or follow punctuation. The Persian model writes a spoken "send" in many ways («سن», «سند», «سنت», "Sen", "sent", "Sand", "said"), so all of them are accepted.

To take a piece without stopping the microphone, the extension ends the current utterance and starts the next one while the recorder keeps running.

### Proofreading

Each message is one `claude -p` call with a fixed system prompt, no tools, no settings files, no MCP servers and no saved session, with a 30 second limit. The prompt tells the model to edit the text and never to answer it or act on it. A reply much longer or shorter than what you said is rejected, and the raw text is used instead (and not sent).

### How voice sending works

VS Code gives an extension no way to press Enter in another extension's chat. So `patch.js` appends a few lines to the Claude Code extension's `webview/index.js`:

- They watch for a paste that ends with a secret made of invisible characters, generated once on your machine and stored in `~/.config/voice-type-fa/token`.
- Only for such a paste they insert the text and press Enter in the message input.
- An ordinary paste is left alone, and nothing is pressed while a permission request is pending.

The original file is kept as `index.js.orig`. A Claude Code update removes the change; the extension applies it again the next time VS Code starts.

If you do not want this, set `voiceType.sendPhrase` to an empty string. Note that `patch.js` still runs at startup; remove the `patchChat()` call in `extension/extension.js` before building to disable it completely.

## Privacy and security

- **Audio never leaves your machine** and is not saved to disk.
- **The recognized text is sent to Claude** (through your own Claude Code setup) for proofreading, and counts toward your usage. That happens also for text you only write and do not send.
- The extension uses the clipboard to reach the chat and puts your previous **text** back afterwards. Other clipboard content, such as a copied image, is not restored.
- Modifying another extension's files is unsupported by its maker. Read `extension/patch.js` before installing; it is short.

## Limitations and test status

- Persian only. Another language needs another TinyASR model and code changes.
- macOS and Windows are experimental: tested on virtual machines only, not on real computers. Remote SSH, containers, WSL, VS Code Insiders and VSCodium are untested.
- A sentence that ends with «سند», «سنت», «سن», "send", "sent", "sand" or "said" followed by a pause is taken as "send": the text is written into the input without that word. Nothing is submitted; type the word back if you meant it.
- Recognition mistakes happen. Read the text before letting anything important be sent.

Tested: the write and send phrases (including «ارسال کن» said alone), splitting by spoken "send" through the real recognizer with a recorded audio file in place of the microphone, the chat patch against the Claude Code 2.1.358 chat script, pasting the way VS Code does (both Enter settings, pending permission, ordinary paste), voice sending in a real chat with a live microphone, and a fresh download and build.

The tests in `test/` cover which recorder and CLI are used on each system, downloading and unpatching; run them with `node --test test/platform.test.js` and `python3 -m unittest discover test`. A GitHub workflow runs them and a full build on Linux, macOS and Windows.

The workflow also runs the scripts in `test/ci/` on GitHub's macOS (Apple silicon) and Windows (x64) virtual machines:

- **Recording and recognition:** a recording of «سلام» is played into a virtual sound card (BlackHole, VB-CABLE); the extension records it with SoX and recognizes the word.
- **Proofreading call:** the real Claude CLI gets the Persian prompt and dictation through unchanged and returns the reply. The API behind it is a stand-in, so no model is called.
- **Voice sending:** the patch applies to that system's latest Claude Code build, and pasting the way VS Code does sends or holds as expected (both Enter settings). This runs in headless Chromium with a stand-in input box, not in VS Code.

Not yet tested: anything on a real macOS or Windows computer (physical microphone, the macOS microphone permission, the VS Code window itself, installing SoX with winget), how reliably «ارسال کن» is recognized from a real voice, the default `haiku` proofreader, and installation on a second computer.

## License and credits

[GPL-3.0-or-later](LICENSE), because it is built on TinyASR, which uses that license. If you distribute it or a build of it, include the source.

- Speech recognition: [TinyASR](https://github.com/dkaraush/tinyasr) (GPL-3.0-or-later). It is downloaded by `build.py`, not stored in this repository.
- Voice activity detection: [Silero VAD](https://github.com/snakers4/silero-vad) (MIT).
- Font: [Vazirmatn](https://github.com/rastikerdar/vazirmatn) by The Vazirmatn Project Authors, [OFL-1.1](extension/OFL.txt).
- Test recording: [Fa-سلام.ogg](test/ci/SAMPLE.md) by Diako1971, Wikimedia Commons, CC BY-SA 4.0.
