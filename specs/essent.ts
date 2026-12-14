// Custom Bombadil specification for https://www.essent.nl
//
// Run it (from the repo root, PowerShell):
//
//   docker run --rm `
//     -v C:\www\property-based-testing-browser\specs:/spec `
//     -v C:\www\property-based-testing-browser\traces:/out `
//     antithesishq/bombadil:0.8.0 browser test --headless --no-sandbox `
//     --time-limit 60s --allow-url '*://www.essent.nl/*' `
//     --output-path /out/essent-custom.bin --output-path-overwrite `
//     https://www.essent.nl /spec/essent.ts
//
// Everything exported from this file is used by Bombadil: formulas become
// properties that are checked in every captured state, action generators
// decide what Bombadil is allowed to do.

import { always, eventually } from "@antithesishq/bombadil";
import { extract } from "@antithesishq/bombadil/browser";

// --- Defaults -------------------------------------------------------------
// Keep the built-in error detectors (uncaught exceptions, console errors,
// HTTP 4xx/5xx, ...) and the built-in action generators (clicks, scrolling,
// typing into inputs, back/forward, reload, ...). Note: do not
// `export *` from ".../defaults/actions" directly, that module also exports
// helper cells which Bombadil rejects as top-level exports.
export * from "@antithesishq/bombadil/browser/defaults";

// --- Extractors -----------------------------------------------------------
// An extractor runs inside the browser on every captured state and returns
// JSON. The result is a Cell whose `.current` value is read by properties.
const title = extract((state) => state.document.title ?? "");
const lang = extract((state) => state.document.documentElement.lang ?? "");
const path = extract((state) => state.window.location.pathname);
const h1Count = extract((state) => state.document.querySelectorAll("h1").length);
const bodyTextLength = extract(
  (state) => (state.document.body?.innerText ?? "").trim().length,
);

// --- Properties -----------------------------------------------------------

// Invariant: every page we land on has a <title>.
export const hasTitle = always(() => title.current.trim() !== "");

// Invariant: the site declares Dutch as its language on every page.
export const languageIsDutch = always(() => lang.current.toLowerCase().startsWith("nl"));

// Invariant: at most one <h1> per page (SEO / accessibility rule).
export const atMostOneH1 = always(() => h1Count.current <= 1);

// Guarantee: a page never stays blank. Within 5 seconds of any state there
// must be visible text in the body. `eventually(...).within(5, "seconds")`
// bounds how long Bombadil waits before calling it a violation.
export const pageHasContent = always(() =>
  eventually(() => bodyTextLength.current > 200).within(5, "seconds"),
);

// Invariant: the 404 page should never be reached from internal links.
export const noNotFoundPage = always(
  () => !/pagina niet gevonden|page not found/i.test(title.current) && !path.current.includes("/404"),
);
