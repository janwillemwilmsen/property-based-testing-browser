import type { Scope } from "./scope";
import type { FieldFact, PageFacts } from "./types";

export type GeneratedSpec = {
  title: string;
  intent: string;
  code: string;
};

const ACTIONS_NOTE =
  "The app adds the actions and the crash checks when a run starts, from the settings on the URL.";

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

function fieldLine(field: FieldFact): string {
  return JSON.stringify(Object.fromEntries(Object.entries(field).filter(([, value]) =>
    value !== "" && value !== null && value !== false && !(Array.isArray(value) && value.length === 0),
  )));
}

/** One line per field, for the prompt. Labels and names come from the page. */
export function fieldLines(facts: PageFacts): string {
  const lines: string[] = [];
  if (facts.fields.length) {
    lines.push(
      "Fields on the page when it opens, one JSON object per line. form is the index of the form, -1 is outside a form:",
      ...facts.fields.map(fieldLine),
    );
  }
  if (facts.buttonTexts.length) lines.push(`Buttons: ${JSON.stringify(facts.buttonTexts)}`);
  if (facts.submitTexts.length) lines.push(`Submit buttons: ${JSON.stringify(facts.submitTexts)}`);
  for (const item of facts.revealed) {
    const button = JSON.stringify(item.button);
    if (item.leavesPage) {
      lines.push(`Clicking ${button} goes to another page.`);
      continue;
    }
    lines.push(`Clicking ${button} ${item.dialog ? `opens a dialog ${JSON.stringify(item.dialog)}` : "shows more"}. New fields:`);
    lines.push(...item.fields.map(fieldLine));
    if (item.buttons.length) lines.push(`New buttons: ${JSON.stringify(item.buttons)}`);
  }
  return lines.join("\n");
}

const plain = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();

/** A reason to refuse a focus that names nothing on the page, or null. */
export function unknownFocus(facts: PageFacts, focus: string[]): string | null {
  if (!focus.length || (!facts.fields.length && !facts.buttonTexts.length)) return null;
  const fields = [...facts.fields, ...facts.revealed.flatMap((item) => item.fields)];
  const known = new Set(
    [
      ...fields.flatMap((field) => [field.label, field.name, field.selector, field.placeholder]),
      ...facts.buttonTexts,
      ...facts.submitTexts,
      ...facts.revealed.flatMap((item) => [item.button, ...item.buttons]),
    ].filter(Boolean).map(plain),
  );
  return focus.some((item) => known.has(plain(item)))
    ? null
    : `None of the focus items is in the evidence (${focus.slice(0, 4).join(", ")}). Copy labels, button texts or selectors exactly`;
}

/** The focus for a spec without a model: the forms, if the message asks for one. */
export function focusFor(facts: PageFacts, message: string): string[] {
  if (!/\b(form|field|input|modal|dialog|popup)s?\b|formulier|veld(en)?\b/i.test(message)) return [];
  const names = facts.fields
    .filter((field) => field.form >= 0 && field.visible && field.type !== "search")
    .map((field) => field.label || field.name || field.selector);
  return [...new Set(names.filter(Boolean))].slice(0, 30);
}

export function generateSpec(facts: PageFacts, scope: Scope): GeneratedSpec {
  const host = hostOf(facts.url);
  const title = facts.title.trim();
  const stable = (scope.pageOnly || facts.sameOriginLinks === 0) && title.length > 0;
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
    properties.push(`// Evidence: ${scope.pageOnly ? "the run is limited to this page" : "no links to another path on this host"}, so exploration stays on this document.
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

  const pinned = scope.pageOnly
    ? facts.fields.filter((field) => field.visible && !field.inShadowRoot && field.selector)
    : [];
  if (pinned.length) {
    const selectors = [...new Set(pinned.map((field) => field.selector))];
    extractors.push(
      `const missingFields = extract((state) =>
  ${JSON.stringify(selectors)}.filter(
    (selector) => state.document.querySelector(selector) === null,
  ),
);`,
    );
    properties.push(`// Evidence: the inspection saw these fields. At least one stays on the page;
// a form may hide others depending on what is chosen.
export const formStaysOnPage = always(() =>
  eventually(() => missingFields.current.length < ${selectors.length}).within(5, "seconds"),
);`);
    const limited = pinned.filter((field) => field.maxLength !== null);
    if (limited.length) {
      extractors.push(
        `const limitedIsFilled = extract((state) =>
  ${JSON.stringify(limited.map((field) => field.selector))}.some(
    (selector) => Boolean((state.document.querySelector(selector) as HTMLInputElement | null)?.value),
  ),
);`,
      );
      extractors.push(
        `const tooLong = extract((state) =>
  ${JSON.stringify(limited.map((field) => [field.selector, field.maxLength]))}.filter(([selector, max]) =>
    ((state.document.querySelector(String(selector)) as HTMLInputElement | null)?.value.length ?? 0) > Number(max),
  ).map(([selector]) => String(selector)),
);`,
      );
      properties.push(`// Evidence: these fields have a maxlength attribute.
export const maxLengthIsRespected = always(() => tooLong.current.length === 0);
export const maxLengthIsRespected_tested = always(() => !limitedIsFilled.current);`);
    }
  }

  const code = `// Bombadil specification for ${facts.url}
// Generated from a ${facts.inspectedVia} inspection.
// Each export is one property, grounded in that evidence. The judgment comes
// from the Hegel skill (https://github.com/hegeldev/hegel-skill): pin observed
// values when the page cannot navigate away, and include a reject check.
// ${ACTIONS_NOTE}

import { always, eventually } from "@antithesishq/bombadil";
import { extract } from "@antithesishq/bombadil/browser";

${extractors.join("\n")}

${properties.join("\n\n")}
`;

  return {
    title: `${host} properties`,
    intent: `Properties for ${host}, grounded in one inspection of ${facts.url}.`,
    code,
  };
}

export const BLANK_SPEC = `// ${ACTIONS_NOTE}
import { always } from "@antithesishq/bombadil";
import { extract } from "@antithesishq/bombadil/browser";

const title = extract((state) => state.document.title ?? "");

// Replace this with a property grounded in something you saw on the page.
export const hasTitle = always(() => title.current.trim() !== "");
`;
