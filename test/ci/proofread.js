// correct.js with the real claude CLI of this system, talking to a stand-in for the API: the Persian system
// prompt and dictation must arrive unchanged, and the reply must come back.  node test/ci/proofread.js
const assert = require("node:assert");
const http = require("http");
const { correct, claudeCommand } = require("../../extension/correct");

const REPLY = "سلام، دنیا.";
const requests = [];
const message = content => ({ id: "msg_test", type: "message", role: "assistant", model: "test", content,
  stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } });

const server = http.createServer((request, response) => {
  let body = "";
  request.setEncoding("utf8");
  request.on("data", data => body += data);
  request.on("end", () => {
    if (!request.url.startsWith("/v1/messages") || request.url.includes("count_tokens")) {
      response.writeHead(200, { "Content-Type": "application/json" });
      return response.end('{"input_tokens":1}');
    }
    const data = JSON.parse(body);
    requests.push(data);
    if (!data.stream) {
      response.writeHead(200, { "Content-Type": "application/json" });
      return response.end(JSON.stringify({ ...message([{ type: "text", text: REPLY }]), stop_reason: "end_turn" }));
    }
    response.writeHead(200, { "Content-Type": "text/event-stream" });
    for (const event of [
      { type: "message_start", message: message([]) },
      { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: REPLY } },
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 3 } },
      { type: "message_stop" },
    ]) response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    response.end();
  });
});

server.listen(0, "127.0.0.1", async () => {
  try {
    console.log("claude CLI:", claudeCommand());
    const env = { ANTHROPIC_BASE_URL: `http://127.0.0.1:${server.address().port}`, ANTHROPIC_API_KEY: "test",
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" };
    assert.strictEqual(await correct("سلام دنیا", { model: "haiku", env, language: "fa" }), REPLY);
    const request = requests.find(r => JSON.stringify(r.messages).includes("<dictation>"));
    const system = [request.system].flat().map(block => block.text ?? block).join("\n");
    assert.ok(system.includes("You turn Persian speech-recognition output"), "the system prompt is missing");
    assert.ok(system.includes("«احمد سؤالش کن» means «علامت سؤالش کن»"), "the Persian in the system prompt changed");
    const sent = request.messages.flatMap(m => [m.content].flat()).map(block => block.text ?? block);
    assert.ok(sent.some(text => text.includes("<dictation>\nسلام دنیا\n</dictation>")), "the dictation changed");
    console.log("proofreading call ok");
    process.exit(0);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
});
