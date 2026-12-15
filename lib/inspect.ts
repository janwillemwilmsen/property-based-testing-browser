import { cookiePair, detectWaf, type AccessSettings } from "./access";
import type { PageFacts } from "./types";
import { debuggerBase } from "./cdp";
import { CdpPage } from "./cdp";
import { chromePath, ensureChrome } from "./chrome";
import { hasActiveRun } from "./runner";
import { ACCEPT_LANGUAGE, readChromeVersion, resolveUserAgent, userAgentMetadata, type UaDecision } from "./ua";

const FACTS_EXPRESSION = `(() => {
  const links = [...document.querySelectorAll("a[href]")];
  let sameOriginLinks = 0;
  for (const anchor of links) {
    try {
      const url = new URL(anchor.href, location.href);
      if (url.hostname === location.hostname && url.pathname !== location.pathname) sameOriginLinks += 1;
    } catch {}
  }
  const h1s = [...document.querySelectorAll("h1")]
    .map((el) => (el.textContent || "").trim())
    .filter(Boolean)
    .slice(0, 6);
  return {
    title: document.title || "",
    lang: document.documentElement.lang || "",
    h1s,
    h1Count: document.querySelectorAll("h1").length,
    bodyTextLength: (document.body && document.body.innerText ? document.body.innerText : "").trim().length,
    bodySample: (document.body && document.body.innerText ? document.body.innerText : "").trim().slice(0, 400),
    formCount: document.forms.length,
    inputCount: document.querySelectorAll("input, textarea, select").length,
    linkCount: links.length,
    sameOriginLinks,
    buttonTexts: [...document.querySelectorAll("button")]
      .map((button) => (button.innerText || "").trim())
      .filter(Boolean)
      .slice(0, 8),
    finalUrl: location.href,
  };
})()`;

function emptyFacts(url: string, note: string): PageFacts {
  return {
    url,
    finalUrl: url,
    title: "",
    lang: "",
    h1s: [],
    h1Count: 0,
    bodyTextLength: 0,
    bodySample: "",
    formCount: 0,
    inputCount: 0,
    linkCount: 0,
    sameOriginLinks: 0,
    buttonTexts: [],
    inspectedVia: "none",
    note,
  };
}

function decode(text: string): string {
  return text
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

export function factsFromHtml(url: string, html: string, note: string): PageFacts {
  const title = decode(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "");
  const lang = /<html[^>]*\blang=["']([^"']+)["']/i.exec(html)?.[1] ?? "";
  const h1s = [...html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/gi)]
    .map((match) => decode(match[1]))
    .filter(Boolean)
    .slice(0, 6);
  const body = decode(/<body[^>]*>([\s\S]*?)<\/body>/i.exec(html)?.[1] ?? html).slice(0, 4000);
  let linkCount = 0;
  let sameOriginLinks = 0;
  const base = new URL(url);
  for (const match of html.matchAll(/<a\b[^>]*\bhref=["']([^"']+)["']/gi)) {
    linkCount += 1;
    try {
      const resolved = new URL(match[1], base);
      if (resolved.hostname === base.hostname && resolved.pathname !== base.pathname) sameOriginLinks += 1;
    } catch {
      // ignore unresolvable hrefs
    }
  }
  const formCount = (html.match(/<form\b/gi) ?? []).length;
  const inputCount = (html.match(/<(input|textarea|select)\b/gi) ?? []).length;
  return {
    url,
    finalUrl: url,
    title,
    lang,
    h1s,
    h1Count: (html.match(/<h1\b/gi) ?? []).length,
    bodyTextLength: body.trim().length,
    bodySample: body.trim().slice(0, 400),
    formCount,
    inputCount,
    linkCount,
    sameOriginLinks,
    buttonTexts: [],
    inspectedVia: "fetch",
    note,
  };
}

function applyBlock(
  facts: PageFacts,
  input: { status?: number; server?: string; cache?: string },
  access: AccessSettings,
  ua: UaDecision,
): PageFacts {
  const blocked = detectWaf({
    status: input.status,
    title: facts.title,
    body: `${facts.bodySample}\n${facts.note}`,
    server: input.server,
    cache: input.cache,
    sent: { userAgent: ua.effective, headers: access.headers, cookies: access.cookies },
  });
  if (!blocked) return facts;
  facts.note = [facts.note, blocked].filter(Boolean).join(" ");
  facts.blocked = true;
  return facts;
}

function userAgentFor(access: AccessSettings): UaDecision {
  let versionText = "";
  try {
    versionText = readChromeVersion(chromePath());
  } catch {
    versionText = "";
  }
  return resolveUserAgent({
    mode: access.userAgentMode,
    custom: access.userAgent,
    headless: access.headless,
    versionText,
  });
}

async function inspectWithFetch(url: string, note: string, access: AccessSettings, ua: UaDecision): Promise<PageFacts> {
  const headers: Record<string, string> = {
    accept: "text/html,application/xhtml+xml",
    "accept-language": ACCEPT_LANGUAGE,
  };
  if (ua.effective) headers["user-agent"] = ua.effective;
  for (const header of access.headers) headers[header.name.toLowerCase()] = header.value;
  if (access.cookies.length) {
    headers.cookie = access.cookies.map((cookie) => cookie.split(";")[0].trim()).join("; ");
  }
  const response = await fetch(url, {
    redirect: "follow",
    signal: AbortSignal.timeout(12_000),
    headers,
  });
  const html = (await response.text()).slice(0, 1_500_000);
  const facts = factsFromHtml(response.url || url, html, note);
  facts.finalUrl = response.url || url;
  if (!response.ok) facts.note = `${note} Fetch returned HTTP ${response.status}.`.trim();
  return applyBlock(facts, {
    status: response.status,
    server: response.headers.get("server") ?? "",
    cache: response.headers.get("x-cache") ?? "",
  }, access, ua);
}

async function openTarget(url: string): Promise<{ id: string; webSocketDebuggerUrl: string }> {
  const endpoint = `${debuggerBase()}/json/new?${encodeURIComponent(url)}`;
  let response = await fetch(endpoint, { method: "PUT", signal: AbortSignal.timeout(8000) });
  if (response.status === 405 || response.status === 404) {
    response = await fetch(endpoint, { method: "GET", signal: AbortSignal.timeout(8000) });
  }
  if (!response.ok) {
    throw new Error(`Chrome refused to open a tab (${response.status})`);
  }
  const body = (await response.json()) as { id?: string; webSocketDebuggerUrl?: string };
  if (!body.id || !body.webSocketDebuggerUrl) {
    throw new Error("Chrome opened a tab without a DevTools socket");
  }
  return { id: body.id, webSocketDebuggerUrl: body.webSocketDebuggerUrl };
}

async function inspectWithChrome(url: string, access: AccessSettings, ua: UaDecision): Promise<PageFacts> {
  await ensureChrome();
  const target = await openTarget("about:blank");
  const page = new CdpPage();
  try {
    await page.connect(target.webSocketDebuggerUrl);
    await page.send("Page.enable");
    await page.send("Network.enable");
    await page.send("Runtime.enable");
    if (ua.override) {
      const metadata = userAgentMetadata(ua.override);
      await page.send("Network.setUserAgentOverride", {
        userAgent: ua.override,
        acceptLanguage: ACCEPT_LANGUAGE,
        ...(metadata ? { userAgentMetadata: metadata, platform: metadata.platform } : {}),
      });
    }
    if (access.headers.length) {
      const extra: Record<string, string> = {};
      for (const header of access.headers) extra[header.name] = header.value;
      await page.send("Network.setExtraHTTPHeaders", { headers: extra });
    }
    for (const cookie of access.cookies) {
      const parsed = cookiePair(cookie);
      await page.send("Network.setCookie", {
        name: parsed.name,
        value: parsed.value,
        url,
      });
    }
    await page.send("Page.navigate", { url });
    const deadline = Date.now() + 12_000;
    while (Date.now() < deadline) {
      const ready = (await page.send("Runtime.evaluate", {
        expression: "document.readyState",
        returnByValue: true,
      })) as { result?: { value?: string } };
      if (ready.result?.value === "complete" || ready.result?.value === "interactive") break;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
    const evaluated = (await page.send("Runtime.evaluate", {
      expression: FACTS_EXPRESSION,
      returnByValue: true,
    })) as { result?: { value?: Partial<PageFacts> }; exceptionDetails?: { text?: string } };
    if (evaluated.exceptionDetails) {
      throw new Error(evaluated.exceptionDetails.text || "Page inspection failed");
    }
    const value = evaluated.result?.value ?? {};
    const facts: PageFacts = {
      url,
      finalUrl: String(value.finalUrl || url),
      title: String(value.title || ""),
      lang: String(value.lang || ""),
      h1s: Array.isArray(value.h1s) ? value.h1s.map(String) : [],
      h1Count: Number(value.h1Count || 0),
      bodyTextLength: Number(value.bodyTextLength || 0),
      bodySample: String(value.bodySample || ""),
      formCount: Number(value.formCount || 0),
      inputCount: Number(value.inputCount || 0),
      linkCount: Number(value.linkCount || 0),
      sameOriginLinks: Number(value.sameOriginLinks || 0),
      buttonTexts: Array.isArray(value.buttonTexts) ? value.buttonTexts.map(String) : [],
      inspectedVia: "chrome",
      note: "",
    };
    return applyBlock(facts, {}, access, ua);
  } finally {
    page.close();
    await fetch(`${debuggerBase()}/json/close/${target.id}`).catch(() => undefined);
  }
}

const emptyAccess: AccessSettings = { headers: [], cookies: [], headless: true, userAgentMode: "chrome", userAgent: "" };

export async function inspectUrl(url: string, access: AccessSettings = emptyAccess): Promise<PageFacts> {
  const ua = userAgentFor(access);
  if (hasActiveRun()) {
    return inspectWithFetch(url, "Chrome was busy with a run, so this pass used a plain HTTP fetch.", access, ua);
  }
  try {
    return await inspectWithChrome(url, access, ua);
  } catch (error) {
    const reason = error instanceof Error ? error.message : "Chrome inspection failed";
    try {
      return await inspectWithFetch(url, `Chrome inspection failed (${reason}). Fell back to a plain HTTP fetch.`, access, ua);
    } catch (fetchError) {
      const fetchReason = fetchError instanceof Error ? fetchError.message : "fetch failed";
      return emptyFacts(url, `Could not inspect the page. Chrome: ${reason}. Fetch: ${fetchReason}.`);
    }
  }
}
