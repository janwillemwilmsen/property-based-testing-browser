"use client";

import { useEffect, useState } from "react";
import Header from "@/components/Header";
import type { ProviderChoice, PublicSettings } from "@/lib/llm";

type Provider = Exclude<ProviderChoice, ""> | "auto";

const CHOICES: { id: Provider; title: string; detail: string }[] = [
  { id: "auto", title: "Automatic", detail: "Use an environment key if one is set, otherwise the local generator." },
  { id: "local", title: "Local generator", detail: "Draft from the page inspection without calling a model, even if an environment key is set." },
  { id: "anthropic", title: "Anthropic", detail: "Claude, using the Messages API." },
  { id: "openai", title: "OpenAI", detail: "Chat Completions. The base URL can stay on the default." },
  { id: "compatible", title: "OpenAI-compatible", detail: "OpenRouter, Groq, Ollama, or any server that speaks /v1/chat/completions." },
];

export default function SettingsForm() {
  const [settings, setSettings] = useState<PublicSettings | null>(null);
  const [provider, setProvider] = useState<Provider>("auto");
  const [anthropicModel, setAnthropicModel] = useState("");
  const [anthropicKey, setAnthropicKey] = useState("");
  const [clearAnthropic, setClearAnthropic] = useState(false);
  const [openaiModel, setOpenaiModel] = useState("");
  const [openaiBase, setOpenaiBase] = useState("");
  const [openaiKey, setOpenaiKey] = useState("");
  const [clearOpenai, setClearOpenai] = useState(false);
  const [compatibleModel, setCompatibleModel] = useState("");
  const [compatibleBase, setCompatibleBase] = useState("");
  const [compatibleKey, setCompatibleKey] = useState("");
  const [clearCompatible, setClearCompatible] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [busy, setBusy] = useState(false);

  function apply(next: PublicSettings) {
    setSettings(next);
    setProvider(next.provider || "auto");
    setAnthropicModel(next.anthropic.model);
    setOpenaiModel(next.openai.model);
    setOpenaiBase(next.openai.baseUrl);
    setCompatibleModel(next.compatible.model);
    setCompatibleBase(next.compatible.baseUrl);
    setAnthropicKey("");
    setOpenaiKey("");
    setCompatibleKey("");
    setClearAnthropic(false);
    setClearOpenai(false);
    setClearCompatible(false);
  }

  useEffect(() => {
    fetch("/api/settings", { cache: "no-store" })
      .then((response) => response.json())
      .then((body: { settings: PublicSettings }) => apply(body.settings))
      .catch(() => setError("Could not load settings"));
  }, []);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setSaved("");
    const response = await fetch("/api/settings", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        provider: provider === "auto" ? "" : provider,
        anthropicModel,
        anthropicApiKey: anthropicKey,
        clearAnthropicKey: clearAnthropic,
        openaiModel,
        openaiBaseUrl: openaiBase,
        openaiApiKey: openaiKey,
        clearOpenaiKey: clearOpenai,
        compatibleModel,
        compatibleBaseUrl: compatibleBase,
        compatibleApiKey: compatibleKey,
        clearCompatibleKey: clearCompatible,
      }),
    });
    const body = await response.json();
    setBusy(false);
    if (!response.ok) {
      setError(body.error ?? "Could not save settings");
      return;
    }
    apply(body.settings);
    window.dispatchEvent(new Event("bench-settings"));
    setSaved("Saved. The next chat uses this provider.");
  }

  const effective = settings?.effective;

  return (
    <div className="shell">
      <Header />
      <main className="page">
        <h1>Model</h1>
        <p className="lede">
          Keys stay in the local database. This page only shows a masked hint. Environment variables still apply when you have not saved a key for the provider you pick.
        </p>
        {effective ? (
          <p className="meta">
            Chat is using {effective.mode === "stub" ? "the local generator" : `${effective.label}${effective.model ? ` · ${effective.model}` : ""}`}
            {effective.source === "env" ? " (from the environment)" : effective.source === "settings" ? " (saved here)" : ""}.
          </p>
        ) : null}
        <form className="card stack settings-form" onSubmit={(event) => void save(event)}>
          <fieldset className="choices">
            <legend>Active provider</legend>
            {CHOICES.map((choice) => (
              <label key={choice.id} className={provider === choice.id ? "choice selected" : "choice"}>
                <input
                  type="radio"
                  name="provider"
                  value={choice.id}
                  checked={provider === choice.id}
                  onChange={() => setProvider(choice.id)}
                />
                <span>
                  <strong>{choice.title}</strong>
                  <span className="sub">{choice.detail}</span>
                </span>
              </label>
            ))}
          </fieldset>

          {provider === "anthropic" ? (
            <div className="stack">
              <label>
                Model
                <input value={anthropicModel} onChange={(event) => setAnthropicModel(event.target.value)} />
              </label>
              <label>
                API key
                <input
                  type="password"
                  autoComplete="off"
                  value={anthropicKey}
                  placeholder={settings?.anthropic.keyHint || "sk-ant-…"}
                  onChange={(event) => {
                    setAnthropicKey(event.target.value);
                    setClearAnthropic(false);
                  }}
                />
              </label>
              {settings?.anthropic.hasKey ? (
                <label className="check">
                  <input type="checkbox" checked={clearAnthropic} onChange={(event) => setClearAnthropic(event.target.checked)} />
                  Remove the saved Anthropic key
                </label>
              ) : null}
            </div>
          ) : null}

          {provider === "openai" ? (
            <div className="stack">
              <label>
                Model
                <input value={openaiModel} onChange={(event) => setOpenaiModel(event.target.value)} />
              </label>
              <label>
                Base URL
                <input value={openaiBase} onChange={(event) => setOpenaiBase(event.target.value)} />
              </label>
              <label>
                API key
                <input
                  type="password"
                  autoComplete="off"
                  value={openaiKey}
                  placeholder={settings?.openai.keyHint || "sk-…"}
                  onChange={(event) => {
                    setOpenaiKey(event.target.value);
                    setClearOpenai(false);
                  }}
                />
              </label>
              {settings?.openai.hasKey ? (
                <label className="check">
                  <input type="checkbox" checked={clearOpenai} onChange={(event) => setClearOpenai(event.target.checked)} />
                  Remove the saved OpenAI key
                </label>
              ) : null}
            </div>
          ) : null}

          {provider === "compatible" ? (
            <div className="stack">
              <label>
                Base URL
                <input
                  value={compatibleBase}
                  onChange={(event) => setCompatibleBase(event.target.value)}
                  placeholder="https://openrouter.ai/api/v1"
                />
              </label>
              <label>
                Model
                <input
                  value={compatibleModel}
                  onChange={(event) => setCompatibleModel(event.target.value)}
                  placeholder="openai/gpt-4o-mini"
                />
              </label>
              <label>
                API key
                <input
                  type="password"
                  autoComplete="off"
                  value={compatibleKey}
                  placeholder={settings?.compatible.keyHint || "Optional for a local server such as Ollama"}
                  onChange={(event) => {
                    setCompatibleKey(event.target.value);
                    setClearCompatible(false);
                  }}
                />
              </label>
              {settings?.compatible.hasKey ? (
                <label className="check">
                  <input type="checkbox" checked={clearCompatible} onChange={(event) => setClearCompatible(event.target.checked)} />
                  Remove the saved endpoint key
                </label>
              ) : null}
            </div>
          ) : null}

          {error ? <p className="alert">{error}</p> : null}
          {saved ? <p className="meta">{saved}</p> : null}
          <div>
            <button className="btn primary" type="submit" disabled={busy || !settings}>
              {busy ? "Saving…" : "Save"}
            </button>
          </div>
        </form>
      </main>
    </div>
  );
}
