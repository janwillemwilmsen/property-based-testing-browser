import assert from "node:assert/strict";
import test from "node:test";
import { generateSpec } from "../lib/specgen.ts";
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
    inspectedVia: "chrome",
    note: "",
    ...overrides,
  };
}

test("a single stable page pins the observed title and escapes quotes", () => {
  const spec = generateSpec(facts());
  assert.match(spec.code, /export const titleMatchesInspection/);
  assert.match(spec.code, /Say \\"hello\\"/);
  assert.match(spec.code, /export const atMostOneH1/);
  assert.match(spec.code, /export const languageMatches/);
  assert.match(spec.code, /export \* from "@antithesishq\/bombadil\/browser\/defaults"/);
  assert.match(spec.code, /noNotFoundPage/);
  assert.doesNotMatch(spec.code, /hasH1/);
});

test("same-host links do not pin one page's exact title", () => {
  const spec = generateSpec(facts({ sameOriginLinks: 2, h1Count: 2, h1s: ["A", "B"], lang: "" }));
  assert.doesNotMatch(spec.code, /titleMatchesInspection/);
  assert.match(spec.code, /export const hasTitle/);
  assert.match(spec.code, /export const hasH1/);
  assert.doesNotMatch(spec.code, /languageMatches/);
});
