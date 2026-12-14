import type { PageFacts } from "./types";

export type GeneratedSpec = {
  title: string;
  intent: string;
  code: string;
};

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "page";
  }
}

export function evidenceLine(facts: PageFacts): string {
  const lang = facts.lang ? facts.lang : "unset";
  return [
    `Evidence from ${facts.finalUrl || facts.url} (${facts.inspectedVia}):`,
    `title ${JSON.stringify(facts.title || "(empty)")},`,
    `lang ${lang},`,
    `${facts.h1Count} h1,`,
    `${facts.linkCount} ${facts.linkCount === 1 ? "link" : "links"} (${facts.sameOriginLinks} to another path on this host),`,
    `${facts.formCount} forms,`,
    `body text ${facts.bodyTextLength} characters.`,
    facts.note ? facts.note : "",
  ]
    .filter(Boolean)
    .join(" ");
}

export function generateSpec(facts: PageFacts): GeneratedSpec {
  const host = hostOf(facts.url);
  const title = facts.title.trim();
  const stable = facts.sameOriginLinks === 0 && title.length > 0;
  const extractors = [
    `const title = extract((state) => state.document.title ?? "");`,
    `const lang = extract((state) => state.document.documentElement.lang ?? "");`,
    `const h1Count = extract((state) => state.document.querySelectorAll("h1").length);`,
    `const bodyTextLength = extract((state) => (state.document.body?.innerText ?? "").trim().length);`,
    `const path = extract((state) => state.window.location.pathname);`,
  ];
  if (stable && facts.h1s[0]) {
    extractors.push(
      `const h1Text = extract((state) => state.document.querySelector("h1")?.textContent?.trim() ?? "");`,
    );
  }

  const properties: string[] = [];
  properties.push(`// Evidence: inspected title was ${JSON.stringify(title || "(empty)")}.
// Allow the first paint to be blank, then require a title within 5 seconds.
export const hasTitle = always(() =>
  eventually(() => title.current.trim() !== "").within(5, "seconds"),
);`);

  if (stable) {
    properties.push(`// Evidence: no links to another path on this host, so exploration stays on this document.
// Hegel: pin the value we actually read, ${JSON.stringify(title)}.
export const titleMatchesInspection = always(() =>
  eventually(() => title.current.trim() === ${JSON.stringify(title)}).within(5, "seconds"),
);`);
  }

  if (facts.lang.trim()) {
    const prefix = facts.lang.trim().slice(0, 2).toLowerCase();
    properties.push(`// Evidence: <html lang> was ${JSON.stringify(facts.lang.trim())}.
export const languageMatches = always(() =>
  eventually(() => lang.current.toLowerCase().startsWith(${JSON.stringify(prefix)})).within(5, "seconds"),
);`);
  }

  if (facts.h1Count === 1) {
    properties.push(`// Evidence: the inspection saw exactly one h1.
export const atMostOneH1 = always(() => h1Count.current <= 1);`);
  } else if (facts.h1Count > 1 && stable) {
    properties.push(`// Evidence: the inspection saw ${facts.h1Count} h1 elements on this single document.
export const h1CountStays = always(() => h1Count.current === ${facts.h1Count});`);
  } else if (facts.h1Count >= 1) {
    properties.push(`// Evidence: the inspected page had at least one h1. Other paths may differ;
// this only fails when a captured page has none.
export const hasH1 = always(() => h1Count.current >= 1);`);
  }

  if (stable && facts.h1s[0]) {
    properties.push(`// Evidence: the only h1 read ${JSON.stringify(facts.h1s[0])}.
// Within 5 seconds, so a heading that renders after the first paint still counts.
export const h1MatchesInspection = always(() =>
  eventually(() => h1Text.current === ${JSON.stringify(facts.h1s[0])}).within(5, "seconds"),
);`);
  }

  const minBody = Math.max(1, Math.min(80, Math.floor(facts.bodyTextLength / 4) || 1));
  properties.push(`// Evidence: visible body text was ${facts.bodyTextLength} characters.
// Reject a blank document. Within 5 seconds of a state, some text must be present.
export const pageHasContent = always(() =>
  eventually(() => bodyTextLength.current >= ${minBody}).within(5, "seconds"),
);`);

  properties.push(`// Reject direction: exploration should not land on a not-found page.
export const noNotFoundPage = always(
  () => !/\\b404\\b|page not found/i.test(title.current) && !path.current.endsWith("/404"),
);`);

  const code = `// Bombadil specification for ${facts.url}
// Generated from a ${facts.inspectedVia} inspection.
// Each export is one property, grounded in that evidence. The judgment comes
// from the Hegel skill (https://github.com/hegeldev/hegel-skill): pin observed
// values when the page cannot navigate away, and include a reject check.
// Defaults still watch for uncaught exceptions, console errors, and HTTP errors.

import { always, eventually } from "@antithesishq/bombadil";
import { extract } from "@antithesishq/bombadil/browser";

export * from "@antithesishq/bombadil/browser/defaults";

${extractors.join("\n")}

${properties.join("\n\n")}
`;

  return {
    title: `${host} properties`,
    intent: `Properties for ${host}, grounded in one inspection of ${facts.url}.`,
    code,
  };
}

export const BLANK_SPEC = `import { always } from "@antithesishq/bombadil";
import { extract } from "@antithesishq/bombadil/browser";

export * from "@antithesishq/bombadil/browser/defaults";

const title = extract((state) => state.document.title ?? "");

// Replace this with a property grounded in something you saw on the page.
export const hasTitle = always(() => title.current.trim() !== "");
`;
