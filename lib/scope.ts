/**
 * What a run may do on a site. These are settings on a saved URL, and the app
 * applies them in code at the start of every run. They do not depend on the
 * chat model following an instruction.
 *
 * Keep this file free of runtime imports, so that the tests can load it.
 */
export type Scope = {
  /** Stay on the saved page: no links, no back and forward, exact allow URLs. */
  pageOnly: boolean;
  /** Click submit buttons and press Enter in fields. */
  allowSubmit: boolean;
};

export const DEFAULT_SCOPE: Scope = { pageOnly: true, allowSubmit: false };

/**
 * The exploration boundary as Chrome match patterns, separated by spaces (a
 * URL never contains a space). `finalUrl` is where the URL redirected to, if
 * it did. Without it, a redirecting URL would be outside its own boundary.
 */
export function allowPatterns(originUrl: string, pageOnly: boolean, finalUrl = ""): string {
  const patterns = new Set<string>();
  for (const value of [originUrl, finalUrl]) {
    if (!value) continue;
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      continue;
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") continue;
    if (pageOnly) {
      patterns.add(`*://${url.host}${url.pathname}`);
      patterns.add(`*://${url.host}${url.pathname}?*`);
    } else {
      patterns.add(`*://${url.hostname}/*`);
    }
  }
  return [...patterns].join(" ");
}

export function describeScope(scope: Scope): string {
  return [
    scope.pageOnly ? "this page only" : "every page on this host",
    scope.allowSubmit ? "forms may be submitted" : "forms are never submitted",
  ].join(", ");
}

const BEGIN = "// --- Added by the app: actions and built-in checks ---";
const END = "// --- End of the part added by the app ---";

function withoutComments(code: string): string {
  return code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");
}

/**
 * Whether a spec brings its own clicks. Then the app adds no actions, because
 * Bombadil runs every exported generator and the two would be mixed.
 */
export function hasOwnClicks(code: string): boolean {
  return /\b(?:Double)?Click\s*:|\bdefaultActions\b|\bclicks\b/.test(withoutComments(stripDefaults(code)));
}

/** A reason to refuse a spec that a model wrote, or null. */
export function modelSpecProblem(code: string, scope: Scope, old = ""): string | null {
  const before = old ? specProblems(old, scope) : [];
  return specProblems(code, scope).find((problem) => !before.includes(problem)) ?? null;
}

function specProblems(code: string, scope: Scope): string[] {
  const source = withoutComments(stripDefaults(code));
  return [
    hasOwnClicks(code) && "It defines its own clicks. The app adds the clicks itself",
    /\bregisterCustomAction\b/.test(source) && "It registers a custom action, which could leave the page or submit a form",
    !scope.allowSubmit && /\bcode\s*:\s*13\b/.test(source) && "It presses Enter, which can submit a form",
    scope.pageOnly && /["'](?:Back|Forward)["']/.test(source) && "It goes back or forward, which leaves the page",
  ].filter((problem) => problem !== false);
}

/**
 * Removes re-exports of Bombadil's default actions. `export *` from the
 * defaults exports an action generator that clicks every link, next to any
 * restricted one. Default properties that are exported by name are kept.
 */
function stripDefaults(code: string): string {
  return code
    .replace(
      /^[ \t]*export\s*\*\s*from\s*["']@antithesishq\/bombadil\/browser\/defaults(?:\/\w+)?["'];?[ \t]*\r?\n?/gm,
      "",
    )
    .replace(
      /^[ \t]*export\s*\{([^}]*)\}\s*from\s*(["']@antithesishq\/bombadil\/browser\/defaults(?:\/\w+)?["']);?/gm,
      (_all, names: string, from: string) => {
        const kept = names
          .split(",")
          .map((name) => name.trim())
          .filter((name) => /^no[A-Z]/.test(name));
        return kept.length ? `export { ${kept.join(", ")} } from ${from};` : "";
      },
    );
}

function stripAdded(code: string): string {
  const start = code.indexOf(BEGIN);
  if (start < 0) return code;
  const end = code.indexOf(END, start);
  return end < 0 ? code.slice(0, start) : code.slice(0, start) + code.slice(end + END.length);
}

type Line = "focus" | "avoid";
const lineOf = (name: Line) => new RegExp(`^[ \\t]*// ${name}: (\\[.*\\])[ \\t]*\\r?\\n?`, "m");

function readLine(code: string, name: Line): string[] {
  try {
    const list: unknown = JSON.parse(lineOf(name).exec(code)?.[1] ?? "[]");
    return Array.isArray(list) ? list.filter((item): item is string => typeof item === "string" && item.trim() !== "") : [];
  } catch {
    return [];
  }
}

function writeLine(code: string, name: Line, items: string[]): string {
  const rest = code.replace(lineOf(name), "");
  return items.length ? `// ${name}: ${JSON.stringify(items)}\n${rest}` : rest;
}

/**
 * The part of the page that a script is about, from its "// focus: [...]" line:
 * field labels, button texts or selectors. Empty means the whole page. It is
 * in the script, so that a person can see it and change it.
 */
export const readFocus = (code: string) => readLine(code, "focus");
export const writeFocus = (code: string, focus: string[]) => writeLine(code, "focus", focus);

/**
 * Buttons that a run must not click, from the "// avoid: [...]" line: a button
 * that sends or orders something from its own script looks like any other.
 */
export const readAvoid = (code: string) => readLine(code, "avoid");
export const writeAvoid = (code: string, avoid: string[]) => writeLine(code, "avoid", avoid);

/**
 * The spec that Bombadil runs: the saved script plus actions for the scope.
 * `allowUrl` is the result of allowPatterns for the same URL.
 */
export function composeSpec(script: string, scope: Scope, allowUrl: string): string {
  const code = stripDefaults(stripAdded(script)).trimEnd();
  const source = withoutComments(code);
  const checks = ["noUncaughtExceptions", "noUnhandledPromiseRejections"];
  // On one page, these two mostly report third-party scripts (analytics, chat
  // widgets). A script can still export them by name.
  if (!scope.pageOnly) checks.push("noHttpErrorCodes", "noConsoleErrors");
  const missing = checks.filter((name) => !new RegExp(`\\b${name}\\b`).test(source));
  const parts = [BEGIN, `// Scope: ${describeScope(scope)}. Change it on the URL in the app, not here.`];
  if (missing.length) {
    parts.push(`export { ${missing.join(", ")} } from "@antithesishq/bombadil/browser/defaults/properties";`);
  }
  if (hasOwnClicks(code)) parts.push("// This script has its own clicks, so the app added no actions.");
  else parts.push(actionsBlock(scope, allowUrl, readFocus(code), readAvoid(code)));
  parts.push(END);
  return `${code}\n\n${parts.join("\n")}\n`;
}

/** Works on any page: it asks the page which elements are links and submits. */
function actionsBlock(scope: Scope, allowUrl: string, focus: string[], avoid: string[]): string {
  const pages = allowUrl
    .split(/\s+/)
    .filter((pattern) => pattern && !pattern.endsWith("?*"))
    .map((pattern) => pattern.replace("*://", ""));
  return `import { always as appAlways${focus.length ? ", eventually as appEventually" : ""} } from "@antithesishq/bombadil";
import { isAction as appIsAction } from "@antithesishq/bombadil/actions";
import {
  actions as appActions,
  extract as appExtract,
  getFingerprint as appFingerprint,
  registerCustomAction as appCustomAction,
  weighted as appWeighted,
} from "@antithesishq/bombadil/browser";
import { defaultActions as appDefaults } from "@antithesishq/bombadil/browser/defaults";

const APP_PAGE_ONLY: boolean = ${scope.pageOnly};
const APP_ALLOW_SUBMIT: boolean = ${scope.allowSubmit};
const APP_PAGES: string[] = ${JSON.stringify(scope.pageOnly ? pages : [])};
/** Labels, button texts or selectors. Empty: the whole page. */
const APP_FOCUS: string[] = ${JSON.stringify(focus)};
/** Buttons that this run must not click. */
const APP_AVOID: string[] = ${JSON.stringify(avoid.map((text) => text.replace(/[\s\u200b]+/g, " ").trim().toLowerCase()))};

/** Like closest(), but also looks outside the web component of an element. */
const appClosest = (element: Element, selector: string): Element | null => {
  for (let node: Element | null = element; node; node = (node.getRootNode() as ShadowRoot).host ?? null) {
    const match = node.closest(selector);
    if (match) return match;
  }
  return null;
};
const appLeavesPage = (window: Window, element: Element): boolean => {
  const link = appClosest(element, "a[href], area[href]") as HTMLAnchorElement | null;
  if (!link || /^javascript:/i.test(link.getAttribute("href") ?? "")) return false;
  // "#section" stays here. "#/route" is a page of a single-page app.
  const [base, hash] = link.href.split("#");
  return base !== window.location.href.split("#")[0] || hash === undefined || /^[/!]/.test(hash);
};
const appSubmits = (element: Element): boolean => {
  const label = element.closest("label") as HTMLLabelElement | null;
  const control = (element.closest("button, input") ?? label?.control) as HTMLButtonElement | null;
  if (!control) return false;
  // A <button> without a type is a submit button too, and .type says so.
  if (control.form) return /^(submit|image)$/.test(control.type);
  // Inside a web component there is no .form, so go by what the author wrote.
  const host = (control.getRootNode() as ShadowRoot).host as Element | undefined;
  const says = [control.getAttribute("type"), host?.getAttribute("type")];
  return Boolean(host) && says.includes("submit") && appClosest(control, "form") !== null;
};
const appAvoided = (element: Element): boolean => {
  if (!APP_AVOID.length) return false;
  const control = element.closest("a, button, input, [role=button]") ?? element;
  return appNames(control).some((name) => APP_AVOID.includes(name));
};
const appIsBlocked = (window: Window, element: Element): boolean =>
  appAvoided(element) ||
  (APP_PAGE_ONLY && appLeavesPage(window, element)) || (!APP_ALLOW_SUBMIT && appSubmits(element));

const appAll = (root: Document | ShadowRoot, selector: string, found: Element[] = []): Element[] => {
  for (const element of Array.from(root.querySelectorAll("*"))) {
    if (element.matches(selector)) found.push(element);
    if (element.shadowRoot) appAll(element.shadowRoot, selector, found);
    if (element.localName === "iframe") {
      const inner = (element as HTMLIFrameElement).contentDocument;
      if (inner) appAll(inner, selector, found);
    }
  }
  return found;
};
const appParent = (element: Element): Element | null =>
  element.parentElement ?? ((element.getRootNode() as ShadowRoot).host as Element | undefined) ?? null;
const appInside = (element: Element | null, root: Element): boolean => {
  for (let node = element; node; node = appParent(node)) if (node === root) return true;
  return false;
};
const appElementAt = (document: Document, x: number, y: number): Element | null => {
  let hit = document.elementFromPoint(x, y);
  while (hit?.shadowRoot) {
    const inner: Element | null = hit.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === hit) break;
    hit = inner;
  }
  return hit;
};
const appNames = (element: Element): string[] => {
  const host = (element.getRootNode() as ShadowRoot).host as Element | undefined;
  return [
    (element as HTMLInputElement).labels?.[0]?.textContent,
    element.getAttribute("aria-label"),
    element.matches("button, a, [role=button]") ? element.textContent?.trim() || host?.textContent : null,
    element.getAttribute("placeholder"),
    element.getAttribute("name"),
    (element as HTMLInputElement).value && element.matches("input[type=submit], input[type=button]") ? (element as HTMLInputElement).value : null,
  ].map((text) => (text ?? "").replace(/[\\s\\u200b]+/g, " ").trim().toLowerCase()).filter(Boolean);
};

/** The parts of the page that APP_FOCUS is about. */
const appFocusRoots = (document: Document): Element[] => {
  const wanted = APP_FOCUS.map((text) => text.replace(/[\\s\\u200b]+/g, " ").trim().toLowerCase());
  const anchors = new Set(
    appAll(document, "input, select, textarea, button, [role=button]").filter((element) => appNames(element).some((name) => wanted.includes(name))),
  );
  for (const selector of APP_FOCUS) {
    if (!/[[#.]/.test(selector)) continue;
    try {
      appAll(document, selector).forEach((element) => anchors.add(element));
    } catch {
      // It is a text with a dot or a bracket, not a selector.
    }
  }
  const roots = new Set<Element>();
  const loose: Element[] = [];
  for (const anchor of Array.from(anchors)) {
    const form = appClosest(anchor, "form");
    // Some sites put the whole page in one form. That says nothing.
    if (form && !form.querySelector("nav, footer")) roots.add(form);
    else loose.push(anchor);
  }
  // Without a form: the smallest element around all of them, unless that is
  // most of the page.
  let around: Element | null = loose[0] ?? null;
  while (loose.length > 1 && around && !loose.every((element) => appInside(element, around!))) around = appParent(around);
  if (around && loose.length > 1 && !around.matches("html, body, main") && !around.querySelector("nav, footer")) roots.add(around);
  else loose.forEach((element) => roots.add(element));
  return Array.from(roots);
};

/** The open dialog that this element is in, if it blocks the page behind it. */
const appInModal = (document: Document, element: Element): boolean => {
  for (let node: Element | null = element; node; node = appParent(node)) {
    if (!node.matches("dialog, [role=dialog], [role=alertdialog], [aria-modal=true]") && !/(^|-)(dialog|modal)$/.test(node.localName)) continue;
    if (node.getAttribute("aria-modal") === "true" || node.matches("dialog:modal")) return true;
    // A chat widget in a corner is a dialog too, but it blocks nothing.
    const view = document.defaultView!;
    if (appInside(appElementAt(document, view.innerWidth / 2, view.innerHeight / 2), node)) return true;
  }
  return false;
};
const appInFocus = (document: Document, element: Element, roots: Element[]): boolean =>
  APP_FOCUS.length === 0 || roots.some((root) => appInside(element, root)) || appInModal(document, element);

/** What may be clicked and typed into when the script is about one part. */
const appFocus = appExtract((state) => {
  if (APP_FOCUS.length === 0) return { found: true, visible: true, typing: true, targets: [] };
  const roots = appFocusRoots(state.document);
  const inView = (element: Element) => {
    const box = element.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && box.bottom > 0 && box.top < state.window.innerHeight;
  };
  const targets = appAll(state.document, "a, button, input, textarea, label, [role]")
    .filter((element) => appInFocus(state.document, element, roots))
    .filter((element) => inView(element) || element.ownerDocument !== state.document)
    .map((element) => {
      const box = element.getBoundingClientRect();
      const inFrame = element.ownerDocument !== state.document;
      return { fingerprint: appFingerprint(element), box: inFrame ? null : [box.left, box.top, box.right, box.bottom] };
    });
  let active: Element | null = state.document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  return {
    found: roots.length > 0,
    visible: targets.length > 0,
    typing: active !== null && active !== state.document.body && appInFocus(state.document, active, roots),
    targets,
  };
});
type AppRange = number | [number, number];
const appClickInFocus = (fingerprint: unknown, at: { x: AppRange; y: AppRange }): boolean => {
  if (APP_FOCUS.length === 0) return true;
  const middle = (range: AppRange) => (typeof range === "number" ? range : (range[0] + range[1]) / 2);
  const point = { x: middle(at.x), y: middle(at.y) };
  const key = JSON.stringify(fingerprint);
  return appFocus.current.targets.some(({ fingerprint: own, box }) =>
    JSON.stringify(own) === key &&
    (box === null || (point.x >= box[0] - 1 && point.y >= box[1] - 1 && point.x <= box[2] + 1 && point.y <= box[3] + 1)));
};

/** Scrolls to a field of the part that the script is about. */
const appScrollTo = appCustomAction("scrollToFocus", async (document, _window, pick: number) => {
  const roots = appFocusRoots(document);
  const parts = appAll(document, "input, select, textarea, button").filter((element) =>
    element.getClientRects().length > 0 && roots.some((root) => appInside(element, root)));
  (parts[Math.floor(pick * parts.length)] ?? roots[0])?.scrollIntoView({ block: "center", behavior: "instant" });
});
const appScrolling = appActions(() =>
  APP_FOCUS.length && appFocus.current.found ? [appScrollTo(0), appScrollTo(0.34), appScrollTo(0.67), appScrollTo(0.99)] : [],
);

/** Clickable elements in view that would leave the page or submit a form. */
const appBlocked = appExtract((state) => {
  const blocked: ReturnType<typeof appFingerprint>[] = [];
  const visit = (root: Document | ShadowRoot) => {
    for (const element of Array.from(root.querySelectorAll("*"))) {
      if (element.shadowRoot) visit(element.shadowRoot);
      if (element.localName === "iframe") {
        const inner = (element as HTMLIFrameElement).contentDocument;
        if (inner) visit(inner);
      }
      if (!element.matches("a, area, button, input, label, [role]")) continue;
      if (!appIsBlocked(state.window, element)) continue;
      const box = element.getBoundingClientRect();
      const inFrame = element.ownerDocument !== state.document;
      const inView = box.bottom > 0 && box.right > 0 && box.top < state.window.innerHeight && box.left < state.window.innerWidth;
      if (inFrame || inView) blocked.push(appFingerprint(element));
    }
  };
  visit(state.document);
  return blocked;
});

/** What the settings kept this run from using. The app shows it with the results. */
const appSkipped = appExtract((state) => {
  const roots = appFocusRoots(state.document);
  const found = new Map<string, { text: string; why: string }>();
  for (const element of appAll(state.document, "a[href], button, input[type=submit], input[type=image]")) {
    if (found.size >= 25) break;
    if (!element.getClientRects().length || !appInFocus(state.document, element, roots)) continue;
    const why = appAvoided(element) ? "on the avoid list" : !APP_ALLOW_SUBMIT && appSubmits(element) ? "submits a form" : APP_PAGE_ONLY && appLeavesPage(state.window, element) ? "goes to another page" : "";
    if (!why) continue;
    const host = (element.getRootNode() as ShadowRoot).host as Element | undefined;
    const text = (element.textContent?.trim() || element.getAttribute("aria-label") || host?.textContent?.trim() || (element as HTMLInputElement).value || "(no text)")
      .replace(/[\\s\\u200b]+/g, " ").trim().slice(0, 60);
    found.set(why + text, { text, why });
  }
  return Array.from(found.values());
});
/** The name of the field with the focus, and visible messages, for the report. */
const appActive = appExtract((state) => {
  let element: Element | null = state.document.activeElement;
  while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
  if (!element || element === state.document.body) return "";
  const label = (element as HTMLInputElement).labels?.[0]?.textContent || element.getAttribute("aria-label") || element.textContent;
  return (label || element.getAttribute("placeholder") || element.getAttribute("name") || element.id || "").replace(/[\\s\\u200b]+/g, " ").trim().slice(0, 60);
});
const appMessages = appExtract((state) => {
  const roots = appFocusRoots(state.document);
  const found = new Set<string>();
  const looksLikeMessage = "[role=alert], [role=status], [aria-live]:not([aria-live=off]), [class*=error i], [class*=invalid i], [class*=message i], [class*=warning i]";
  for (const element of appAll(state.document, "*")) {
    if (found.size >= 6) break;
    if (element.matches("input, select, textarea, form, body, script, style")) continue;
    if (!element.matches(looksLikeMessage) && !/-(message|error|alert)$/.test(element.localName)) continue;
    const text = ((element as HTMLElement).innerText ?? "").replace(/[\\s\\u200b]+/g, " ").trim();
    if (text.length < 3 || text.length > 200 || !element.getClientRects().length || !appInFocus(state.document, element, roots)) continue;
    found.add(text);
  }
  return Array.from(found);
});
// An extractor is only recorded when something reads it.
export const appStateIsRecorded_tested = appAlways(
  () => appSkipped.current.length >= 0 && appActive.current.length >= 0 && appMessages.current.length >= 0,
);

const appAllowed = appDefaults.filter((action) => {
  if (appIsAction(action, "Click") || appIsAction(action, "DoubleClick")) {
    const { fingerprint, point } = appIsAction(action, "Click") ? action.Click : action.DoubleClick;
    if (!appClickInFocus(fingerprint, point)) return false;
    const key = JSON.stringify(fingerprint);
    return !appBlocked.current.some((item) => JSON.stringify(item) === key);
  }
  if (appIsAction(action, "TypeText")) return appFocus.current.typing;
  if (appIsAction(action, "PressKey")) return appFocus.current.typing && (APP_ALLOW_SUBMIT || action.PressKey.code !== 13);
  // appReload below does this, but less often.
  if (action === "Reload") return false;
  // With a focus, scrollToFocus does the scrolling.
  if (APP_FOCUS.length && (appIsAction(action, "ScrollUp") || appIsAction(action, "ScrollDown"))) return false;
  if (action === "Back" || action === "Forward") return !APP_PAGE_ONLY;
  return true;
});

/**
 * A page can still navigate from its own script. Back is the only action that
 * Bombadil accepts outside the allowed URLs, and without it the run would stop
 * with "no actions available".
 */
const appLocation = appExtract((state) => ({
  page: state.window.location.host + state.window.location.pathname,
  canGoBack: state.navigationHistory.back.length > 0,
}));
const appStrayed = () => APP_PAGE_ONLY && !APP_PAGES.includes(appLocation.current.page);
const appReturn = appActions(() => (appStrayed() && appLocation.current.canGoBack ? ["Back"] : []));

const appFocusedType = appExtract((state) => {
  const element = state.document.activeElement;
  return element?.localName === "input" ? (element as HTMLInputElement).type : "";
});

/** Bombadil's defaults do not type into these input types. */
const appTyping = appActions(() => {
  const text = ({ tel: "[0-9]{1,12}", search: "[a-z ]{1,20}", url: "https://[a-z]{3,10}\\\\.example" } as Record<string, string>)[
    appFocusedType.current
  ];
  return text && appFocus.current.typing ? [{ TypeText: { text: { Regexp: text } } }] : [];
});

/**
 * Reloading at any moment keeps a page that starts slowly from ever getting
 * ready, and closes every dialog before anything happens in it.
 */
const appPageAge = appExtract((state) => state.window.performance.now());
const appReload = appActions(() => (appPageAge.current > 10_000 ? ["Reload"] : []));

/** Empties the field that has the focus. Otherwise text only piles up. */
const appFilled = appExtract((state) => {
  const element = state.document.activeElement as HTMLInputElement | null;
  return Boolean(element?.matches("input:not([type=checkbox]):not([type=radio]):not([type=file]):not([readonly]), textarea:not([readonly])") && element.value);
});
const appClear = appCustomAction("clearField", async (document) => {
  const element = document.activeElement as HTMLInputElement | null;
  if (!element?.matches("input, textarea")) return;
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value")!.set!.call(element, "");
  element.dispatchEvent(new Event("input", { bubbles: true }));
  element.dispatchEvent(new Event("change", { bubbles: true }));
});
const appClearing = appActions(() => (appFilled.current && appFocus.current.typing ? [appClear()] : []));

/**
 * Buttons in web components whose text comes from outside the component.
 * Bombadil 0.8.1 takes that text for something that covers the button, and
 * skips it.
 */
const appSlottedButtons = appExtract((state) => {
  const found: { fingerprint: ReturnType<typeof appFingerprint>; point: { x: number; y: number } }[] = [];
  const roots = appFocusRoots(state.document);
  const visit = (root: Document | ShadowRoot) => {
    for (const element of Array.from(root.querySelectorAll("*"))) {
      if (element.shadowRoot) visit(element.shadowRoot);
      if (!(root instanceof ShadowRoot) || !element.matches("button:not(:disabled)")) continue;
      const box = element.getBoundingClientRect();
      const point = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
      if (!box.width || !box.height || appIsBlocked(state.window, element)) continue;
      if (!appInFocus(state.document, element, roots)) continue;
      const hit = appElementAt(state.document, point.x, point.y);
      // Only when the text is hit. Bombadil handles the button itself.
      if (!hit || element.contains(hit) || !root.host.contains(hit)) continue;
      const fingerprint = appFingerprint(element);
      const text = root.host.textContent?.trim().slice(0, 80);
      found.push({ fingerprint: { ...fingerprint, textContent: fingerprint.textContent?.trim() || text || null }, point });
    }
  };
  visit(state.document);
  return found;
});
const appSlottedClicks = appActions(() => appSlottedButtons.current.map((target) => ({ Click: target })));

/** Visible dropdowns and date fields. Bombadil's defaults skip both. */
const appChoiceFields = (document: Document): (HTMLSelectElement | HTMLInputElement)[] => {
  const found: (HTMLSelectElement | HTMLInputElement)[] = [];
  const roots = appFocusRoots(document);
  const visit = (root: Document | ShadowRoot) => {
    for (const element of Array.from(root.querySelectorAll("*"))) {
      if (element.shadowRoot) visit(element.shadowRoot);
      if (!element.matches("select:not(:disabled), input[type=date]:not(:disabled):not([readonly])")) continue;
      const box = element.getBoundingClientRect();
      if (!box.width || !box.height || !appInFocus(document, element, roots)) continue;
      const hit = root.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      // Something else is on top of it, such as a dialog.
      if (hit && (hit === element || element.parentElement?.contains(hit) || hit.contains(element))) found.push(element as HTMLSelectElement);
    }
  };
  visit(document);
  return found;
};
const appChoices = appExtract((state) => appChoiceFields(state.document).map((element) =>
  element.localName === "select" ? Array.from((element as HTMLSelectElement).options).filter((o) => !o.disabled).map((o) => o.value).slice(0, 30)
    : ["1900-01-01", "1985-06-15", "2000-02-29", "2099-12-31", ""],
));
const appChoose = appCustomAction("chooseOption", async (document, _window, index: number, value: string) => {
  const element = appChoiceFields(document)[index];
  if (!element) return;
  element.focus();
  // Through the native setter, so that frameworks notice the change.
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value")!.set!.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
  element.dispatchEvent(new Event("change", { bubbles: true }));
  element.blur();
});
const appChoosing = appActions(() =>
  appChoices.current.flatMap((values, index) => values.map((value) => appChoose(index, value))),
);

// The wait keeps a run going on a page where nothing else is allowed.
export const appPageActions = appWeighted([
  [20, appReturn],
  [20, appAllowed],
  [10, appTyping],
  [6, appChoosing],
  [8, appSlottedClicks],
  [6, appClearing],
  [2, appScrolling],
  [1, "Wait"],
  [1, appReload],
]);${focus.length ? `

/** Fails when the part that the script is about never shows up. */
export const focusIsOnThePage = appEventually(() => appFocus.current.found).within(15, "seconds");` : ""}`;
}
