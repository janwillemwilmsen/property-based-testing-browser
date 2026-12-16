import assert from "node:assert/strict";
import test from "node:test";
import { fieldLines, focusFor, generateSpec, unknownFocus } from "../lib/specgen.ts";
import { composeSpec } from "../lib/scope.ts";
import type { PageFacts } from "../lib/types.ts";

function facts(overrides: Partial<PageFacts> = {}): PageFacts {
  return {
    url: "https://example.com/",
    finalUrl: "https://example.com/",
    title: 'Say "hello"',
    lang: "en",
    h1s: ["Example Domain"],
    h1Count: 1,
    bodyTextLength: 120,
    bodySample: "Example Domain",
    formCount: 0,
    inputCount: 0,
    linkCount: 1,
    sameOriginLinks: 0,
    buttonTexts: [],
    fields: [],
    submitTexts: [],
    revealed: [],
    inspectedVia: "chrome",
    note: "",
    ...overrides,
  };
}

const site = { pageOnly: false, allowSubmit: false };

test("a single stable page pins the observed title and escapes quotes", () => {
  const spec = generateSpec(facts(), site);
  assert.match(spec.code, /export const titleMatchesInspection/);
  assert.match(spec.code, /Say \\"hello\\"/);
  assert.match(spec.code, /export const atMostOneH1/);
  assert.match(spec.code, /export const languageMatches/);
  assert.doesNotMatch(spec.code, /browser\/defaults/);
  assert.match(spec.code, /noNotFoundPage/);
  assert.doesNotMatch(spec.code, /hasH1/);
});

test("same-host links do not pin one page's exact title", () => {
  const spec = generateSpec(facts({ sameOriginLinks: 2, h1Count: 2, h1s: ["A", "B"], lang: "" }), site);
  assert.doesNotMatch(spec.code, /titleMatchesInspection/);
  assert.match(spec.code, /export const hasTitle/);
  assert.match(spec.code, /export const hasH1/);
  assert.doesNotMatch(spec.code, /languageMatches/);
});

test("page-only specs pin the page and its fields, whatever the site links to", () => {
  const field = {
    form: 0, type: "text", label: "City", name: "city", selector: 'input[name="city"]', placeholder: "",
    required: true, maxLength: 30, pattern: "", options: [], visible: true, inShadowRoot: false,
  };
  const allow = "*://example.com/ *://example.com/?*";
  const page = { pageOnly: true, allowSubmit: false };
  const input = facts({ sameOriginLinks: 40, fields: [field], submitTexts: ["Send"] });
  const spec = generateSpec(input, page);
  assert.match(spec.code, /titleMatchesInspection/);
  assert.match(spec.code, /formStaysOnPage/);
  assert.match(spec.code, /maxLengthIsRespected/);
  assert.doesNotMatch(generateSpec(input, site).code, /formStaysOnPage/);
  assert.match(composeSpec(spec.code, page, allow), /appPageActions/);
  assert.match(fieldLines(input), /"label":"City".*"required":true/);
});

test("the evidence says which button shows which fields", () => {
  const lines = fieldLines(facts({
    buttonTexts: ["More"],
    revealed: [
      { button: "More", leavesPage: false, dialog: "Details", buttons: ["Close"], fields: [{
        form: 0, type: "select", label: "Size", name: "size", selector: 'select[name="size"]', placeholder: "",
        required: false, maxLength: null, pattern: "", options: ["S", "M"], visible: true, inShadowRoot: false,
      }] },
      { button: "Go away", leavesPage: true, dialog: "", buttons: [], fields: [] },
    ],
  }));
  assert.match(lines, /Clicking "More" opens a dialog "Details"/);
  assert.match(lines, /"options":\["S","M"\]/);
  assert.match(lines, /Clicking "Go away" goes to another page/);
});

test("a focus must name something from the evidence", () => {
  const seen = facts({ buttonTexts: ["Open  calculator"] });
  assert.equal(unknownFocus(seen, []), null);
  assert.equal(unknownFocus(seen, ["open calculator"]), null);
  assert.match(unknownFocus(seen, ["Something else"]) ?? "", /None of the focus items/);
  assert.deepEqual(focusFor(seen, "test the whole page"), []);
});
