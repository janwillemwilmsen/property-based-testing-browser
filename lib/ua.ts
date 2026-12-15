import { spawnSync } from "node:child_process";

export type UserAgentMode = "chrome" | "bombadil" | "custom";

export const ACCEPT_LANGUAGE = "en-US,en;q=0.9";

const versionCache = new Map<string, string>();

export function chromeMajor(versionText: string): string | null {
  const match = /(\d+)\.\d+\.\d+\.\d+/.exec(versionText);
  return match?.[1] ?? null;
}

export function platformToken(platform: string = process.platform, arch: string = process.arch): string {
  if (platform === "win32") return "Windows NT 10.0; Win64; x64";
  if (platform === "darwin") return "Macintosh; Intel Mac OS X 10_15_7";
  const cpu = arch === "arm64" ? "aarch64" : "x86_64";
  return `X11; Linux ${cpu}`;
}

export function realChromeUserAgent(major: string, platform: string = process.platform, arch: string = process.arch): string {
  return `Mozilla/5.0 (${platformToken(platform, arch)}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
}

export function headlessChromeUserAgent(real: string): string {
  return real.replace(" Chrome/", " HeadlessChrome/");
}

export function userAgentMetadata(userAgent: string): {
  brands: { brand: string; version: string }[];
  fullVersionList: { brand: string; version: string }[];
  fullVersion: string;
  platform: string;
  platformVersion: string;
  architecture: string;
  model: string;
  mobile: boolean;
} | null {
  const major = /Chrome\/(\d+)/.exec(userAgent)?.[1];
  if (!major) return null;
  const full = `${major}.0.0.0`;
  const brands = [
    { brand: "Not-A.Brand", version: "99" },
    { brand: "Google Chrome", version: major },
    { brand: "Chromium", version: major },
  ];
  const platform = userAgent.includes("Windows NT") ? "Windows" : userAgent.includes("Macintosh") ? "macOS" : "Linux";
  return {
    brands,
    fullVersionList: brands.map((brand) => ({ brand: brand.brand, version: brand.brand === "Not-A.Brand" ? "99.0.0.0" : full })),
    fullVersion: full,
    platform,
    platformVersion: "",
    architecture: "x86",
    model: "",
    mobile: false,
  };
}

export function readChromeVersion(binary: string): string {
  const cached = versionCache.get(binary);
  if (cached !== undefined) return cached;
  try {
    const result = spawnSync(binary, ["--version"], { encoding: "utf8", timeout: 5000 });
    const text = `${result.stdout ?? ""} ${result.stderr ?? ""}`.trim();
    versionCache.set(binary, text);
    return text;
  } catch {
    versionCache.set(binary, "");
    return "";
  }
}

export type UaDecision = {
  mode: UserAgentMode;
  effective: string;
  override: string;
  note: string;
};

export function resolveUserAgent(input: {
  mode: UserAgentMode;
  custom: string;
  headless: boolean;
  versionText: string;
  platform?: string;
  arch?: string;
}): UaDecision {
  const mode = input.mode;
  const major = chromeMajor(input.versionText);
  const real = major ? realChromeUserAgent(major, input.platform, input.arch) : "";
  const native = real ? (input.headless ? headlessChromeUserAgent(real) : real) : "";
  if (mode === "custom") {
    const custom = input.custom.trim();
    if (custom) {
      return {
        mode,
        effective: custom,
        override: custom,
        note: "Custom User-Agent. sec-ch-ua still comes from the installed Chrome.",
      };
    }
  }
  if (mode === "bombadil") {
    return {
      mode,
      effective: native,
      override: "",
      note: native
        ? "Bombadil default: no --user-agent override. Headless Chrome sends HeadlessChrome."
        : "Bombadil default: no --user-agent override. Chrome's version could not be read.",
    };
  }
  if (!real) {
    return {
      mode: "chrome",
      effective: "",
      override: "",
      note: "Chrome's version could not be read, so no User-Agent override was applied.",
    };
  }
  return {
    mode: "chrome",
    effective: real,
    override: real,
    note: "Real Chrome User-Agent for this install, with HeadlessChrome replaced by Chrome.",
  };
}
