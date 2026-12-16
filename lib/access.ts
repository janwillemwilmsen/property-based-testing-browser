export type HeaderPair = { name: string; value: string };

function maskSecret(secret: string): string {
  const trimmed = secret.trim();
  if (!trimmed) return "";
  if (trimmed.length < 8) return "••••••••";
  return `••••${trimmed.slice(-4)}`;
}

export type UserAgentMode = "chrome" | "bombadil" | "custom";

export type AccessSettings = {
  headers: HeaderPair[];
  cookies: string[];
  headless: boolean;
  userAgentMode: UserAgentMode;
  userAgent: string;
};

export function headlessFromStored(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  return Number(value) !== 0;
}

const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const SENSITIVE = /authorization|cookie|token|secret|key|password|session|credential/i;

export function isSensitiveName(name: string): boolean {
  return SENSITIVE.test(name);
}

export function maskHeaderValue(name: string, value: string): string {
  if (!isSensitiveName(name)) return value;
  return maskSecret(value) || "••••";
}

export function maskCookie(raw: string): string {
  const name = raw.split("=")[0]?.trim() || "cookie";
  return `${name}=••••`;
}

export function parseHeaderLine(line: string): HeaderPair {
  const trimmed = line.trim();
  const eq = trimmed.indexOf("=");
  if (eq <= 0) throw new Error("A header must look like Name=value");
  const name = trimmed.slice(0, eq).trim();
  const value = trimmed.slice(eq + 1);
  if (!HEADER_NAME.test(name)) throw new Error(`Header name “${name}” has characters Bombadil will not accept`);
  if (/[\r\n]/.test(value)) throw new Error("Header values cannot contain line breaks");
  return { name, value };
}

export function parseCookieLine(line: string): string {
  const trimmed = line.trim();
  if (!trimmed || !trimmed.includes("=")) throw new Error("A cookie must look like name=value or a Set-Cookie header");
  if (/[\r\n]/.test(trimmed)) throw new Error("Cookies cannot contain line breaks");
  return trimmed;
}

export function normalizeUserAgentMode(value: unknown): UserAgentMode {
  if (value === "bombadil" || value === "custom" || value === "chrome") return value;
  return "chrome";
}

export function normalizeAccess(input: {
  headers?: { name?: string; value?: string; keep?: boolean }[];
  cookies?: { value?: string; keep?: boolean; index?: number }[];
  headless?: boolean;
  userAgentMode?: UserAgentMode;
  userAgent?: string;
}, current: AccessSettings): AccessSettings {
  const headers: HeaderPair[] = [];
  for (const item of input.headers ?? []) {
    if (item.keep) {
      const previous = current.headers.find((header) => header.name.toLowerCase() === (item.name ?? "").toLowerCase());
      if (previous) headers.push(previous);
      continue;
    }
    if (!item.name && !item.value) continue;
    headers.push(parseHeaderLine(`${item.name ?? ""}=${item.value ?? ""}`));
  }
  if (headers.length > 20) throw new Error("Use at most 20 headers");

  const cookies: string[] = [];
  for (const item of input.cookies ?? []) {
    if (item.keep) {
      const previous = current.cookies[item.index ?? -1];
      if (previous) cookies.push(previous);
      continue;
    }
    if (!item.value?.trim()) continue;
    cookies.push(parseCookieLine(item.value));
  }
  if (cookies.length > 20) throw new Error("Use at most 20 cookies");
  const userAgent = (input.userAgent ?? current.userAgent ?? "").replace(/\s+/g, " ").trim();
  if (userAgent.length > 400) throw new Error("User-Agent must be 400 characters or fewer");
  return {
    headers,
    cookies,
    headless: input.headless === false ? false : input.headless === true ? true : current.headless,
    userAgentMode: normalizeUserAgentMode(input.userAgentMode === undefined ? current.userAgentMode : input.userAgentMode),
    userAgent,
  };
}

export function redactStoredAccess<T extends AccessSettings>(item: T): T {
  const access = publicAccess(item);
  return {
    ...item,
    headers: access.headers.map(({ name, value }) => ({ name, value })),
    cookies: access.cookies.map((cookie) => cookie.hint),
  };
}

export function describeSentAccess(access: {
  userAgent?: string;
  headers: HeaderPair[];
  cookies: string[];
}): string {
  const ua = access.userAgent?.trim() || "(browser default)";
  const headers = access.headers.length
    ? access.headers.map((header) => `${header.name}=${maskHeaderValue(header.name, header.value)}`).join(", ")
    : "(none)";
  const cookies = access.cookies.length ? access.cookies.map(maskCookie).join(", ") : "(none)";
  return `Sent User-Agent: ${ua}. Headers: ${headers}. Cookies: ${cookies}.`;
}

export function publicAccess(access: AccessSettings): {
  headers: { name: string; value: string; secret: boolean }[];
  cookies: { hint: string }[];
  headless: boolean;
  userAgentMode: UserAgentMode;
  userAgent: string;
} {
  return {
    headers: access.headers.map((header) => ({
      name: header.name,
      value: maskHeaderValue(header.name, header.value),
      secret: isSensitiveName(header.name),
    })),
    cookies: access.cookies.map((cookie) => ({ hint: maskCookie(cookie) })),
    headless: access.headless,
    userAgentMode: access.userAgentMode ?? "chrome",
    userAgent: access.userAgent ?? "",
  };
}

export function cookiePair(raw: string): { name: string; value: string; rest: string } {
  const semi = raw.indexOf(";");
  const pair = (semi === -1 ? raw : raw.slice(0, semi)).trim();
  const eq = pair.indexOf("=");
  return {
    name: pair.slice(0, eq).trim(),
    value: pair.slice(eq + 1),
    rest: semi === -1 ? "" : raw.slice(semi + 1),
  };
}

export function redactArg(flag: string, value: string): string {
  if (flag === "--cookie") return `--cookie ${maskCookie(value)}`;
  if (flag === "--header") {
    const eq = value.indexOf("=");
    const name = eq === -1 ? value : value.slice(0, eq);
    const raw = eq === -1 ? "" : value.slice(eq + 1);
    return `--header ${name}=${maskHeaderValue(name, raw)}`;
  }
  return `${flag} ${value}`;
}

export function detectWaf(input: {
  status?: number;
  title?: string;
  body?: string;
  server?: string;
  cache?: string;
  sent?: { userAgent?: string; headers: HeaderPair[]; cookies: string[] };
}): string | null {
  const blob = [input.title, input.body, input.server, input.cache].filter(Boolean).join("\n");
  const lower = blob.toLowerCase();
  const cloudfront = lower.includes("cloudfront") || lower.includes("generated by cloudfront") || (input.cache ?? "").toLowerCase().includes("error from cloudfront");
  const waf = lower.includes("aws-waf") || lower.includes("awswaf") || lower.includes("gokuprops") || lower.includes("challenge-container") || lower.includes("just a moment") || lower.includes("attention required");
  const forbidden = input.status === 403 || /\b403\b/.test(input.title ?? "") || lower.includes("request blocked") || lower.includes("the request could not be satisfied");
  if ((cloudfront && forbidden) || waf || (cloudfront && lower.includes("403"))) {
    const base = "This looks like a CloudFront or WAF block. The best fix is a WAF rule from the site owner that allows a secret header. Otherwise copy an aws-waf-token cookie from a real browser into this project's cookies. That cookie expires.";
    return input.sent ? `${base} ${describeSentAccess(input.sent)}` : base;
  }
  return null;
}

export const WAF_HELP = "The best fix is a WAF rule from the site owner that allows a secret header. The second option is an aws-waf-token cookie copied from a real browser. That cookie expires.";

export function browserTestArgs(input: {
  originUrl: string;
  allowUrl: string;
  specPath: string;
  outputPath: string;
  timeLimit: string;
  reproduceFrom: string | null;
  access: AccessSettings;
}): { args: string[]; logLine: string } {
  const args = ["browser", "test", "--no-sandbox", "--width", "1024", "--height", "768"];
  if (input.access.headless) args.push("--headless");
  else args.push("--chrome-variant", "full");
  for (const pattern of input.allowUrl.split(/\s+/).filter(Boolean)) args.push("--allow-url", pattern);
  for (const header of input.access.headers) args.push("--header", `${header.name}=${header.value}`);
  for (const cookie of input.access.cookies) args.push("--cookie", cookie);
  args.push("--output-path", input.outputPath, "--output-path-overwrite");
  if (input.reproduceFrom) args.push("--reproduce", input.reproduceFrom);
  else args.push("--time-limit", input.timeLimit);
  args.push(input.originUrl, input.specPath);
  const visible: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--header" || arg === "--cookie") {
      visible.push(redactArg(arg, args[i + 1] ?? ""));
      i += 1;
      continue;
    }
    visible.push(arg);
  }
  return { args, logLine: `$ bombadil ${visible.join(" ")}` };
}
