import assert from "node:assert/strict";
import test from "node:test";
import {
  applySettingsUpdate,
  emptySettings,
  maskSecret,
  resolveLlm,
  toPublicSettings,
} from "../lib/llm.ts";

const SECRET = "sk-test-secret-value-9876";

test("maskSecret hides the full key", () => {
  assert.equal(maskSecret(""), "");
  assert.equal(maskSecret("short"), "••••••••");
  assert.equal(maskSecret(SECRET), "••••9876");
  assert.equal(maskSecret(SECRET).includes(SECRET), false);
});

test("env keys are the fallback until a provider is saved", () => {
  const resolved = resolveLlm(emptySettings(), { ANTHROPIC_API_KEY: SECRET, ANTHROPIC_MODEL: "claude-test" });
  assert.equal(resolved.mode, "anthropic");
  assert.equal(resolved.model, "claude-test");
  assert.equal(resolved.source, "env");
  assert.equal(resolved.apiKey, SECRET);
});

test("a saved local choice ignores environment keys", () => {
  const resolved = resolveLlm(
    { ...emptySettings(), provider: "local" },
    { OPENAI_API_KEY: SECRET },
  );
  assert.equal(resolved.mode, "stub");
  assert.equal(resolved.apiKey, "");
});

test("an OpenAI-compatible endpoint can omit the key", () => {
  const settings = applySettingsUpdate(emptySettings(), {
    provider: "compatible",
    compatibleBaseUrl: "http://127.0.0.1:11434/v1/",
    compatibleModel: "llama3.1",
  });
  const resolved = resolveLlm(settings, {});
  assert.equal(resolved.mode, "compatible");
  assert.equal(resolved.baseUrl, "http://127.0.0.1:11434/v1");
  assert.equal(resolved.model, "llama3.1");
  assert.equal(resolved.apiKey, "");
});

test("the public settings payload never contains the stored key", () => {
  const settings = applySettingsUpdate(emptySettings(), {
    provider: "openai",
    openaiApiKey: SECRET,
    openaiModel: "gpt-4o-mini",
  });
  const pub = toPublicSettings(settings, {});
  const encoded = JSON.stringify(pub);
  assert.equal(encoded.includes(SECRET), false);
  assert.equal(pub.openai.keyHint, "••••9876");
  assert.equal(pub.openai.hasKey, true);
  assert.equal(pub.effective.mode, "openai");
});

test("an empty key field keeps the saved key, and clear removes it", () => {
  const saved = applySettingsUpdate(emptySettings(), { provider: "openai", openaiApiKey: SECRET });
  const kept = applySettingsUpdate(saved, { provider: "openai", openaiApiKey: "" });
  assert.equal(kept.openaiApiKey, SECRET);
  const masked = applySettingsUpdate(saved, { provider: "openai", openaiApiKey: "••••9876" });
  assert.equal(masked.openaiApiKey, SECRET);
  const cleared = applySettingsUpdate(saved, { provider: "openai", clearOpenaiKey: true });
  assert.equal(cleared.openaiApiKey, "");
});

test("compatible settings require a URL and a model", () => {
  assert.throws(
    () => applySettingsUpdate(emptySettings(), { provider: "compatible", compatibleBaseUrl: "http://localhost:11434/v1" }),
    /model name/,
  );
  assert.throws(
    () => applySettingsUpdate(emptySettings(), { provider: "compatible", compatibleBaseUrl: "javascript:alert(1)", compatibleModel: "x" }),
    /http/,
  );
});
