import assert from "node:assert/strict";
import test from "node:test";
import { browserTestArgs } from "../lib/access.ts";
import { allowPatterns, composeSpec, hasOwnClicks, modelSpecProblem, readFocus, writeFocus } from "../lib/scope.ts";

const page = { pageOnly: true, allowSubmit: false };
const allow = "*://example.com/a *://example.com/a?*";
const property = `import { always } from "@antithesishq/bombadil";\nexport const ok = always(() => true);\n`;

test("page only allows the exact page, with any query, and where it redirects to", () => {
  assert.equal(allowPatterns("https://example.com/a/b?x=1", true), "*://example.com/a/b *://example.com/a/b?*");
  assert.equal(allowPatterns("http://localhost:3000/", true), "*://localhost:3000/ *://localhost:3000/?*");
  assert.equal(
    allowPatterns("https://example.com/", true, "https://www.example.com/en"),
    "*://example.com/ *://example.com/?* *://www.example.com/en *://www.example.com/en?*",
  );
  assert.equal(allowPatterns("https://example.com/a", false, "https://example.com/b"), "*://example.com/*");
});

test("every pattern becomes its own --allow-url", () => {
  const { args } = browserTestArgs({
    originUrl: "https://example.com/a",
    allowUrl: allowPatterns("https://example.com/a", true),
    specPath: "s.ts", outputPath: "t.bin", timeLimit: "10s", reproduceFrom: null,
    access: { headers: [], cookies: [], headless: true, userAgentMode: "chrome", userAgent: "" },
  });
  assert.equal(args.filter((arg) => arg === "--allow-url").length, 2);
});

test("composing removes the unrestricted defaults and is repeatable", () => {
  for (const from of ["defaults", "defaults/actions", "defaults/properties"]) {
    const spec = composeSpec(`${property}export * from "@antithesishq/bombadil/browser/${from}";\n`, page, allow);
    assert.doesNotMatch(spec, /export \*/);
    assert.match(spec, /export const appPageActions/);
  }
  const once = composeSpec(property, page, allow);
  assert.equal(composeSpec(once, page, allow), once);
  const changed = composeSpec(once, { pageOnly: false, allowSubmit: true }, allow);
  assert.match(changed, /APP_PAGE_ONLY: boolean = false/);
  assert.doesNotMatch(changed, /APP_PAGE_ONLY: boolean = true/);
});

test("the block knows its own pages, so it goes back only from elsewhere", () => {
  assert.match(composeSpec(property, page, allow), /APP_PAGES: string\[\] = \["example\.com\/a"\]/);
});

test("named default checks are kept and not exported twice", () => {
  const spec = composeSpec(
    `${property}export { noUncaughtExceptions, noConsoleErrors, clicks } from "@antithesishq/bombadil/browser/defaults";\n`,
    page,
    allow,
  );
  assert.equal(spec.match(/noUncaughtExceptions/g)?.length, 1);
  assert.match(spec, /noConsoleErrors/);
  assert.doesNotMatch(spec, /\bclicks\b/);
});

test("a script with its own clicks gets no extra actions", () => {
  const own = `${property}export const a = actions(() => [{ Click: target.current }]);\n`;
  assert.equal(hasOwnClicks(own), true);
  assert.doesNotMatch(composeSpec(own, page, allow), /appPageActions/);
  assert.equal(hasOwnClicks(`// the default clicks: not used\n${property}`), false);
});

test("a model cannot widen the scope", () => {
  assert.equal(modelSpecProblem(property, page), null);
  assert.match(modelSpecProblem(`${property}export const a = defaultActions;`, page) ?? "", /own clicks/);
  assert.match(modelSpecProblem(`${property}[{ PressKey: { code: 13 } }]`, page) ?? "", /Enter/);
  assert.equal(modelSpecProblem(`${property}[{ PressKey: { code: 13 } }]`, { ...page, allowSubmit: true }), null);
  assert.match(modelSpecProblem(`${property}actions(() => ["Back"])`, page) ?? "", /back/);
  assert.match(modelSpecProblem(`${property}registerCustomAction("x")`, page) ?? "", /custom action/);
});

test("a focus line is read, replaced and applied to the actions", () => {
  const code = writeFocus(property, ["Post \"code\"", "#city"]);
  assert.deepEqual(readFocus(code), ["Post \"code\"", "#city"]);
  assert.equal(writeFocus(code, []), property);
  assert.equal(writeFocus(writeFocus(code, ["a"]), ["b"]).match(/focus:/g)?.length, 1);
  assert.deepEqual(readFocus("// focus: [not json]\n"), []);
  const focused = composeSpec(code, page, allow);
  assert.match(focused, /APP_FOCUS: string\[\] = \["Post \\"code\\"","#city"\]/);
  assert.match(focused, /focusIsOnThePage/);
  assert.equal(composeSpec(focused, page, allow), focused);
  assert.doesNotMatch(composeSpec(property, page, allow), /focusIsOnThePage/);
});
