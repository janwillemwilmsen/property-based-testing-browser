export type ProviderChoice = "" | "local" | "anthropic" | "openai" | "compatible";

export type LlmSettings = {
  provider: ProviderChoice;
  anthropicApiKey: string;
  anthropicModel: string;
  openaiApiKey: string;
  openaiModel: string;
  openaiBaseUrl: string;
  compatibleBaseUrl: string;
  compatibleApiKey: string;
  compatibleModel: string;
};

export type LlmMode = "anthropic" | "openai" | "compatible" | "stub";

export type ResolvedLlm = {
  mode: LlmMode;
  label: string;
  model: string;
  apiKey: string;
  baseUrl: string;
  source: "settings" | "env" | "none";
};

export const DEFAULT_ANTHROPIC_MODEL = "claude-sonnet-4-5";
export const DEFAULT_OPENAI_MODEL = "gpt-4o-mini";
export const DEFAULT_OPENAI_BASE = "https://api.openai.com/v1";
export const DEFAULT_ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";

export function emptySettings(): LlmSettings {
  return {
    provider: "",
    anthropicApiKey: "",
    anthropicModel: "",
    openaiApiKey: "",
    openaiModel: "",
    openaiBaseUrl: "",
    compatibleBaseUrl: "",
    compatibleApiKey: "",
    compatibleModel: "",
  };
}

export function maskSecret(secret: string): string {
  const trimmed = secret.trim();
  if (!trimmed) return "";
  if (trimmed.length < 8) return "••••••••";
  return `••••${trimmed.slice(-4)}`;
}

function envValue(env: Record<string, string | undefined>, name: string): string {
  return (env[name] ?? "").trim();
}

function stub(): ResolvedLlm {
  return { mode: "stub", label: "Local generator", model: "", apiKey: "", baseUrl: "", source: "none" };
}

function httpUrl(value: string, label: string): string {
  const trimmed = value.trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error(`${label} must be a full http or https URL`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`${label} must use http or https`);
  }
  if (url.username || url.password) throw new Error(`Remove credentials from ${label}`);
  return trimmed;
}

export function resolveLlm(settings: LlmSettings, env: Record<string, string | undefined>): ResolvedLlm {
  const choice = settings.provider;
  if (choice === "local") {
    return { ...stub(), source: "settings" };
  }

  const anthropicEnv = envValue(env, "ANTHROPIC_API_KEY");
  const openaiEnv = envValue(env, "OPENAI_API_KEY");

  if (choice === "anthropic" || (choice === "" && anthropicEnv)) {
    const stored = settings.anthropicApiKey.trim();
    const apiKey = choice === "anthropic" ? stored || anthropicEnv : anthropicEnv;
    if (!apiKey) return stub();
    return {
      mode: "anthropic",
      label: "Anthropic",
      model: settings.anthropicModel.trim() || envValue(env, "ANTHROPIC_MODEL") || DEFAULT_ANTHROPIC_MODEL,
      apiKey,
      baseUrl: envValue(env, "ANTHROPIC_BASE_URL") || DEFAULT_ANTHROPIC_URL,
      source: choice === "anthropic" && stored ? "settings" : "env",
    };
  }

  if (choice === "openai" || (choice === "" && openaiEnv)) {
    const stored = settings.openaiApiKey.trim();
    const apiKey = choice === "openai" ? stored || openaiEnv : openaiEnv;
    if (!apiKey) return stub();
    const base = settings.openaiBaseUrl.trim() || envValue(env, "OPENAI_BASE_URL") || DEFAULT_OPENAI_BASE;
    return {
      mode: "openai",
      label: "OpenAI",
      model: settings.openaiModel.trim() || envValue(env, "OPENAI_MODEL") || DEFAULT_OPENAI_MODEL,
      apiKey,
      baseUrl: base.replace(/\/+$/, ""),
      source: choice === "openai" && stored ? "settings" : "env",
    };
  }

  if (choice === "compatible") {
    const baseUrl = settings.compatibleBaseUrl.trim().replace(/\/+$/, "");
    const model = settings.compatibleModel.trim();
    if (!baseUrl || !model) return stub();
    return {
      mode: "compatible",
      label: model,
      model,
      apiKey: settings.compatibleApiKey.trim(),
      baseUrl,
      source: "settings",
    };
  }

  return stub();
}

export type PublicSettings = {
  provider: ProviderChoice;
  effective: { mode: LlmMode; label: string; model: string; source: ResolvedLlm["source"] };
  anthropic: { model: string; hasKey: boolean; keyHint: string; keyFromEnv: boolean };
  openai: { model: string; baseUrl: string; hasKey: boolean; keyHint: string; keyFromEnv: boolean };
  compatible: { model: string; baseUrl: string; hasKey: boolean; keyHint: string };
};

export function toPublicSettings(settings: LlmSettings, env: Record<string, string | undefined>): PublicSettings {
  const resolved = resolveLlm(settings, env);
  const anthropicEnv = envValue(env, "ANTHROPIC_API_KEY");
  const openaiEnv = envValue(env, "OPENAI_API_KEY");
  const anthropicStored = settings.anthropicApiKey.trim();
  const openaiStored = settings.openaiApiKey.trim();
  const compatibleStored = settings.compatibleApiKey.trim();
  return {
    provider: settings.provider,
    effective: {
      mode: resolved.mode,
      label: resolved.label,
      model: resolved.model,
      source: resolved.source,
    },
    anthropic: {
      model: settings.anthropicModel.trim() || envValue(env, "ANTHROPIC_MODEL") || DEFAULT_ANTHROPIC_MODEL,
      hasKey: Boolean(anthropicStored || anthropicEnv),
      keyHint: anthropicStored ? maskSecret(anthropicStored) : anthropicEnv ? `${maskSecret(anthropicEnv)} from environment` : "",
      keyFromEnv: !anthropicStored && Boolean(anthropicEnv),
    },
    openai: {
      model: settings.openaiModel.trim() || envValue(env, "OPENAI_MODEL") || DEFAULT_OPENAI_MODEL,
      baseUrl: settings.openaiBaseUrl.trim() || envValue(env, "OPENAI_BASE_URL") || DEFAULT_OPENAI_BASE,
      hasKey: Boolean(openaiStored || openaiEnv),
      keyHint: openaiStored ? maskSecret(openaiStored) : openaiEnv ? `${maskSecret(openaiEnv)} from environment` : "",
      keyFromEnv: !openaiStored && Boolean(openaiEnv),
    },
    compatible: {
      model: settings.compatibleModel.trim(),
      baseUrl: settings.compatibleBaseUrl.trim(),
      hasKey: Boolean(compatibleStored),
      keyHint: maskSecret(compatibleStored),
    },
  };
}

export type SettingsUpdate = {
  provider?: string;
  anthropicModel?: string;
  anthropicApiKey?: string;
  clearAnthropicKey?: boolean;
  openaiModel?: string;
  openaiBaseUrl?: string;
  openaiApiKey?: string;
  clearOpenaiKey?: boolean;
  compatibleModel?: string;
  compatibleBaseUrl?: string;
  compatibleApiKey?: string;
  clearCompatibleKey?: boolean;
};

function clip(value: string | undefined, max: number): string {
  return (value ?? "").trim().slice(0, max);
}

function nextKey(current: string, incoming: string | undefined, clear: boolean | undefined): string {
  if (clear) return "";
  const trimmed = (incoming ?? "").trim();
  if (!trimmed || trimmed.startsWith("••••")) return current;
  if (trimmed.length > 500) throw new Error("That key is too long");
  return trimmed;
}

export function applySettingsUpdate(current: LlmSettings, update: SettingsUpdate): LlmSettings {
  const provider = (update.provider ?? current.provider) as ProviderChoice;
  if (!["", "local", "anthropic", "openai", "compatible"].includes(provider)) {
    throw new Error("Choose a provider");
  }
  const openaiBaseUrl = update.openaiBaseUrl === undefined ? current.openaiBaseUrl : httpUrl(update.openaiBaseUrl, "OpenAI base URL");
  const compatibleBaseUrl =
    update.compatibleBaseUrl === undefined ? current.compatibleBaseUrl : httpUrl(update.compatibleBaseUrl, "Endpoint URL");
  const next: LlmSettings = {
    provider,
    anthropicModel: update.anthropicModel === undefined ? current.anthropicModel : clip(update.anthropicModel, 120),
    anthropicApiKey: nextKey(current.anthropicApiKey, update.anthropicApiKey, update.clearAnthropicKey),
    openaiModel: update.openaiModel === undefined ? current.openaiModel : clip(update.openaiModel, 120),
    openaiBaseUrl,
    openaiApiKey: nextKey(current.openaiApiKey, update.openaiApiKey, update.clearOpenaiKey),
    compatibleModel: update.compatibleModel === undefined ? current.compatibleModel : clip(update.compatibleModel, 120),
    compatibleBaseUrl,
    compatibleApiKey: nextKey(current.compatibleApiKey, update.compatibleApiKey, update.clearCompatibleKey),
  };
  if (next.provider === "compatible" && (!next.compatibleBaseUrl || !next.compatibleModel)) {
    throw new Error("An OpenAI-compatible endpoint needs a base URL and a model name");
  }
  return next;
}
