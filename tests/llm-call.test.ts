import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { callModel } from "../lib/llm-call.ts";

type Handler = (call: number, body: Record<string, unknown>, res: http.ServerResponse) => void;
const limits = { idleMs: 1_000, totalMs: 5_000, retries: 2, backoffMs: 5 };
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function ask(mode: string, handler: Handler): Promise<{ text?: string; error?: string; calls: number }> {
  let calls = 0;
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (part) => (raw += part)).on("end", () => handler(++calls, JSON.parse(raw), res));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    return { text: await callModel({ mode, label: "Model", model: "m", apiKey: "k", baseUrl }, "s", "u", limits), calls };
  } catch (error) {
    return { error: (error as Error).message, calls };
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

const sse = (res: http.ServerResponse, event: object) => res.write(`data: ${JSON.stringify(event)}\n\n`);
const open = (res: http.ServerResponse) => res.writeHead(200, { "content-type": "text/event-stream" });
const text = (value: string) => ({ type: "content_block_delta", delta: { type: "text_delta", text: value } });

test("a slow answer is fine as long as something keeps arriving", async () => {
  const result = await ask("anthropic", async (_call, body, res) => {
    assert.equal(body.stream, true);
    open(res);
    for (let i = 0; i < 8; i += 1) {
      sse(res, { type: "ping" });
      await wait(250); // 2 s in total, twice the idle limit, with room for a busy machine
    }
    sse(res, { type: "content_block_delta", delta: { type: "thinking_delta", thinking: "hmm" } });
    const raw = Buffer.from(`data: ${JSON.stringify(text("é{}"))}\n\n`);
    res.write(raw.subarray(0, raw.indexOf(0xc3) + 1)); // splits a character
    await wait(20);
    res.write(raw.subarray(raw.indexOf(0xc3) + 1));
    res.end();
  });
  assert.deepEqual(result, { text: "é{}", calls: 1 });
});

test("silence and a cut-off answer are named as such", async () => {
  assert.match((await ask("anthropic", (_c, _b, res) => void open(res).write(": hi\n"))).error ?? "", /sent nothing for/);
  const cut = await ask("anthropic", (_c, _b, res) => {
    open(res);
    sse(res, text("{"));
    sse(res, { type: "message_delta", delta: { stop_reason: "max_tokens" } });
    res.end();
  });
  assert.match(cut.error ?? "", /output limit/);
});

test("an overloaded model is retried, also when the error is inside the stream", async () => {
  const result = await ask("anthropic", (call, _b, res) => {
    if (call === 1) return void res.writeHead(529).end("{}");
    open(res);
    sse(res, call === 2 ? { type: "error", error: { type: "overloaded_error" } } : text("ok"));
    res.end();
  });
  assert.deepEqual(result, { text: "ok", calls: 3 });
  const busy = await ask("anthropic", (_c, _b, res) => void res.writeHead(529).end("{}"));
  assert.match(busy.error ?? "", /overloaded right now/);
  assert.equal(busy.calls, 3);
});

test("a wrong key is not retried, and a lower token limit is", async () => {
  const key = await ask("anthropic", (_c, _b, res) => void res.writeHead(401).end("{}"));
  assert.match(key.error ?? "", /API key/);
  assert.equal(key.calls, 1);
  const old = await ask("anthropic", (_c, body, res) => {
    if (Number(body.max_tokens) > 8000) {
      return void res.writeHead(400).end(JSON.stringify({ error: { message: "max_tokens: too large" } }));
    }
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ content: [{ type: "thinking", thinking: "x" }, { type: "text", text: "ok" }] }));
  });
  assert.equal(old.text, "ok");
});

test("chat endpoints work with and without streaming", async () => {
  const streamed = await ask("compatible", (_c, _b, res) => {
    open(res);
    sse(res, { choices: [{ delta: { content: "a" } }] });
    sse(res, { choices: [{ delta: { content: "b" }, finish_reason: "stop" }] });
    res.end("data: [DONE]\n\n");
  });
  assert.equal(streamed.text, "ab");
  const whole = await ask("openai", (_c, _b, res) => {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ choices: [{ message: { content: "c" } }] }));
  });
  assert.equal(whole.text, "c");
});
