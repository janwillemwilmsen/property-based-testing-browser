/**
 * What a check is about, in words for people. The model writes it, and it is
 * kept in the script as comment lines, so that it stays with the code when
 * somebody copies or edits it:
 *
 *   // about: {"check":"emailNeedsAt","title":"...","expected":"...","why":"..."}
 *
 * Keep this file free of runtime imports, so that the tests can load it.
 */
export type About = { check: string; title: string; expected: string; why: string };

const LINE = /^[ \t]*\/\/ about: (\{.*\})[ \t]*\r?$/gm;

const BUILT_IN: Record<string, Omit<About, "check">> = {
  noUncaughtExceptions: {
    title: "The page has no script errors",
    expected: "No error in the page's own scripts goes unhandled.",
    why: "After such an error, a part of the page can silently stop working.",
  },
  noUnhandledPromiseRejections: {
    title: "No background task fails unnoticed",
    expected: "Every task that the page starts in the background finishes, or its failure is handled.",
    why: "A visitor can keep waiting for something that has already failed.",
  },
  noHttpErrorCodes: {
    title: "No request gets an error back",
    expected: "No request that the page makes is answered with an error code (400 or higher).",
    why: "A failed request often means missing content or lost input.",
  },
  noConsoleErrors: {
    title: "The browser console shows no errors",
    expected: "The page writes no errors to the browser console.",
    why: "Such errors often point at something that does not work.",
  },
  focusIsOnThePage: {
    title: "The part to test is on the page",
    expected: "The part that the script is about appears within 15 seconds.",
    why: "If it is missing, nothing in this run was tested.",
  },
};

const text = (value: unknown, max: number) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

export function parseAbout(value: unknown): About[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: Record<string, unknown>) =>
    item && /^\w+$/.test(String(item.check ?? "")) && text(item.title, 1)
      ? [{ check: String(item.check), title: text(item.title, 140), expected: text(item.expected, 400), why: text(item.why, 400) }]
      : [],
  ).slice(0, 60);
}

export function readAbout(code: string): About[] {
  const found: unknown[] = [];
  for (const match of code.matchAll(LINE)) {
    try {
      found.push(JSON.parse(match[1]));
    } catch {
      // An edited line that is no longer JSON is only a comment.
    }
  }
  return parseAbout(found);
}

export function writeAbout(code: string, about: About[]): string {
  const rest = code.replace(LINE, "").replace(/\n{3,}/g, "\n\n").trimEnd();
  return about.length ? `${rest}\n\n${about.map((item) => `// about: ${JSON.stringify(item)}`).join("\n")}\n` : `${rest}\n`;
}

/** "emailNeedsAt" -> "Email needs at" */
export function humanName(name: string): string {
  const words = name.replace(/_/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The comment right above a check, for scripts without about lines. */
function commentAbove(code: string, name: string): string {
  const at = code.search(new RegExp(`^export const ${name}\\b`, "m"));
  if (at < 0) return "";
  const before = code.slice(0, at).trimEnd();
  const block = /\/\*\*?([^*]|\*(?!\/))*\*\/$/.exec(before)?.[0];
  const lines = block ?? /(?:^[ \t]*\/\/ .*(?:\n|$))+$/m.exec(before)?.[0] ?? "";
  if (/^[ \t]*\/\/ (focus|avoid|about): /m.test(lines)) return "";
  return text(lines.replace(/^[ \t]*(\/\*\*?|\*\/|\*|\/\/)[ \t]?/gm, "").replace(/\*\/$/, ""), 400);
}

export function aboutCheck(code: string, name: string): About {
  const own = readAbout(code).find((item) => item.check === name);
  if (own) return own;
  if (BUILT_IN[name]) return { check: name, ...BUILT_IN[name] };
  return { check: name, title: humanName(name), expected: commentAbove(code, name), why: "" };
}
