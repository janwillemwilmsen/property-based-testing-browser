import { cookiePair, detectWaf, type AccessSettings } from "./access";
import type { FieldFact, PageFacts, Revealed } from "./types";
import { debuggerBase } from "./cdp";
import { CdpPage } from "./cdp";
import { chromePath, ensureChrome } from "./chrome";
import { FACTS_EXPRESSION, REVEAL_CANDIDATES, clickExpression, pageStateExpression } from "./facts-expression";
import { hasActiveRun } from "./runner";
import { ACCEPT_LANGUAGE, readChromeVersion, resolveUserAgent, userAgentMetadata, type UaDecision } from "./ua";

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
    fields: [],
    submitTexts: [],
    revealed: [],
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
    fields: [],
    submitTexts: [],
    revealed: [],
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

/**
 * Waits until the page stops changing, for at most six seconds. Apps that
 * render in the browser often have no form yet when the document is ready.
 */
export async function settle(page: CdpPage, maxMs = 6_000): Promise<void> {
  const deadline = Date.now() + maxMs;
  let previous = "";
  let same = 0;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 400));
    const result = (await page.send("Runtime.evaluate", {
      expression: `document.readyState + document.querySelectorAll("*").length + ":" + (document.body ? document.body.innerText.trim().length : 0)`,
      returnByValue: true,
    })) as { result?: { value?: string } };
    const current = String(result.result?.value ?? "");
    same = current === previous && !current.endsWith(":0") ? same + 1 : 0;
    if (same >= 2) return;
    previous = current;
  }
}

export async function evaluate<T>(page: CdpPage, expression: string): Promise<T | undefined> {
  const result = (await page.send("Runtime.evaluate", { expression, returnByValue: true })) as { result?: { value?: T } };
  return result.result?.value;
}

export async function openPage(page: CdpPage, url: string): Promise<void> {
  await page.send("Page.navigate", { url });
  const deadline = Date.now() + 12_000;
  while (Date.now() < deadline) {
    const ready = await evaluate<string>(page, "document.readyState");
    if (ready === "complete" || ready === "interactive") break;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  await settle(page);
}

type PageState = { place: string; dialogs: string[]; fields: FieldFact[]; buttons: string[]; submits: string[] };

/**
 * Clicks a few buttons, one at a time, to see the fields that they show: a
 * dialog, a next step, an expanded section. It skips links, submit buttons and
 * buttons that sound like they buy, send, delete or sign out, and it fills in
 * nothing. The page is loaded again after every click that changed it.
 */
async function revealHidden(page: CdpPage, facts: PageFacts, leave: LeaveAlone): Promise<Revealed[]> {
  const found: Revealed[] = [];
  const deadline = Date.now() + 60_000;
  const key = (field: FieldFact) => `${field.type}|${field.selector}|${field.label}`;
  try {
    // Cookie walls and chat widgets often appear by themselves after a few
    // seconds. Wait for them, so that they are not taken for the result of a click.
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    await settle(page, 3_000);
    const start = await evaluate<PageState>(page, pageStateExpression);
    const names = (await evaluate<string[]>(page, REVEAL_CANDIDATES)) ?? [];
    for (const name of names.filter((item) => !leave(item))) {
      if (Date.now() > deadline) break;
      const before = await evaluate<PageState>(page, pageStateExpression);
      if (!before || !start) break;
      const usual = [start, before];
      const known = new Set(usual.flatMap((state) => state.fields.map(key)));
      const newDialogs = (state: PageState) => state.dialogs.filter((text) => !usual.some((item) => item.dialogs.includes(text)));
      const changed = (state: PageState) =>
        state.place !== before.place || newDialogs(state).length > 0 || state.fields.some((field) => !known.has(key(field)));
      let after: PageState | undefined;
      try {
        if (!(await evaluate<boolean>(page, clickExpression(name)))) continue;
        await new Promise((resolve) => setTimeout(resolve, 600));
        await settle(page, 2_500);
        after = await evaluate<PageState>(page, pageStateExpression);
      } catch {
        // An alert or confirm blocks the page until somebody answers it.
        await page.send("Page.handleJavaScriptDialog", { accept: false }).catch(() => undefined);
      }
      if (!after) {
        await openPage(page, facts.finalUrl);
        continue;
      }
      if (!changed(after)) {
        // A server-rendered page shows its buttons before they work.
        await new Promise((resolve) => setTimeout(resolve, 2_000));
        await evaluate<boolean>(page, clickExpression(name)).catch(() => undefined);
        await new Promise((resolve) => setTimeout(resolve, 600));
        await settle(page, 2_500);
        after = (await evaluate<PageState>(page, pageStateExpression).catch(() => undefined)) ?? after;
      }
      const fields = after.fields.filter((field) => !known.has(key(field)));
      const leavesPage = after.place !== before.place;
      const dialog = newDialogs(after).join(" | ");
      if (leavesPage) found.push({ button: name, leavesPage, dialog: "", fields: [], buttons: [] });
      else if (fields.length || dialog) {
        const buttons = after.buttons.filter((button) => !usual.some((state) => state.buttons.includes(button))).slice(0, 8);
        found.push({ button: name, leavesPage, dialog, fields, buttons, submits: buttons.filter((button) => after.submits.includes(button)) });
      }
      if (leavesPage || fields.length || dialog) await openPage(page, facts.finalUrl);
    }
  } catch {
    // This step only adds evidence. Without it, the inspection is still valid.
  }
  return found;
}

/** Opens a tab with the access settings of the project, and closes it after. */
export async function withPage<T>(url: string, access: AccessSettings, use: (page: CdpPage) => Promise<T>): Promise<T> {
  const ua = userAgentFor(access);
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
    return await use(page);
  } finally {
    page.close();
    await fetch(`${debuggerBase()}/json/close/${target.id}`).catch(() => undefined);
  }
}

async function inspectWithChrome(url: string, access: AccessSettings, ua: UaDecision, leave: LeaveAlone): Promise<PageFacts> {
  return withPage(url, access, async (page) => {
    await openPage(page, url);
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
      fields: Array.isArray(value.fields) ? value.fields : [],
      submitTexts: Array.isArray(value.submitTexts) ? value.submitTexts.map(String) : [],
      revealed: [],
      inspectedVia: "chrome",
      note: "",
    };
    applyBlock(facts, {}, access, ua);
    if (!facts.blocked) facts.revealed = await revealHidden(page, facts, leave);
    return facts;
  });
}

const emptyAccess: AccessSettings = { headers: [], cookies: [], headless: true, userAgentMode: "chrome", userAgent: "" };

/** Whether the person does not want a button to be clicked. */
type LeaveAlone = (button: string) => boolean;

export async function inspectUrl(url: string, access: AccessSettings = emptyAccess, leave: LeaveAlone = () => false): Promise<PageFacts> {
  const ua = userAgentFor(access);
  if (hasActiveRun()) {
    return inspectWithFetch(url, "Chrome was busy with a run, so this pass used a plain HTTP fetch.", access, ua);
  }
  try {
    return await inspectWithChrome(url, access, ua, leave);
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

/**
 * Where a URL redirects to, or "" when it cannot be read. A run needs this,
 * because a URL that redirects is otherwise outside its own allowed page.
 */
export async function resolveFinalUrl(url: string, access: AccessSettings = emptyAccess): Promise<string> {
  try {
    return (await inspectWithFetch(url, "", access, userAgentFor(access))).finalUrl;
  } catch {
    return "";
  }
}
