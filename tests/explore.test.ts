import assert from "node:assert/strict";
import test from "node:test";
import { describeChange, describePage, parseTurn, type Observation, type Seen } from "../lib/explore-log.ts";
import { needsReview, parseVerdicts, removedChecks, trialReport, type Trial } from "../lib/review.ts";
import { composeSpec, readAvoid, writeAvoid, writeFocus } from "../lib/scope.ts";

const item = (n: number, patch: Partial<Seen> = {}): Seen => ({
  n, kind: "text", text: `Field ${n}`, find: "", value: "", state: "", options: [], ...patch,
});
const page = (patch: Partial<Observation> = {}): Observation => ({
  place: "https://example.com/", elements: [], texts: [], dialogs: [], ...patch,
});

test("only steps in the asked form are done", () => {
  const turn = parseTurn('Sure: {"note":"x","steps":[{"do":"click","n":2},{"do":"fill","n":3,"value":0},{"do":"click"},{"do":"eval","n":1},{"do":"wait"}],"done":false}');
  assert.deepEqual(turn?.steps, [{ do: "click", n: 2 }, { do: "fill", n: 3, value: "0" }, { do: "wait" }]);
  assert.equal(parseTurn("no json"), null);
});

test("what was filled in before is not shown, what a step changed is", () => {
  const before = page({ elements: [item(1, { value: "Jansen" }), item(2)] });
  assert.doesNotMatch(describePage(before), /Jansen/);
  const after = page({
    elements: [item(1, { value: "Jansen" }), item(2, { value: "0", state: "ng-invalid" }), item(4, { text: "New" })],
    texts: [{ text: "Not allowed", at: "x-error" }],
    dialogs: [{ text: "Details", find: "my-dialog" }],
  });
  const lines = describeChange(before, after).join("\n");
  assert.match(lines, /dialog opened: "Details", found as my-dialog/);
  assert.match(lines, /new: #4 text "New"/);
  assert.match(lines, /#2 "Field 2": value "" -> "0" \| state: ng-invalid/);
  assert.match(lines, /new text "Not allowed" in x-error/);
  assert.doesNotMatch(lines, /Jansen/);
  assert.deepEqual(describeChange(before, page({ place: "https://example.com/next" })), ["went to another page: https://example.com/next"]);
});

const trial = (status: "failed" | "passed" | "untested", skipped: { text: string; why: string }[] = []): Trial => ({
  summary: status, error: "", failures: [],
  results: { skipped, checks: [{ name: "a", status, tested: 1, situations: 1, failures: status === "failed" ? 2 : 0, firstState: 1 }] },
});

test("a trial run is reviewed unless every check passed and was tested", () => {
  assert.equal(needsReview(trial("passed")), false);
  assert.equal(needsReview(trial("untested")), true);
  assert.equal(needsReview({ ...trial("passed"), error: "did not load" }), true);
});

test("the report names judgements, removed checks and skipped buttons", () => {
  const verdicts = parseVerdicts([{ check: "a", verdict: "page", why: "No message for 0." }, { check: "b", verdict: "nonsense" }]);
  assert.equal(verdicts.length, 1);
  const text = trialReport({
    first: trial("failed"), last: trial("failed", [{ text: "Go", why: "submits a form" }]), corrected: true, verdicts,
    removed: removedChecks(["a", "b"], ["a"]), note: "",
  });
  assert.match(text, /a failed: the model thinks the page is wrong\. No message for 0\./);
  assert.match(text, /Removed in the correction: b/);
  assert.match(text, /"Go" \(submits a form\)/);
});

test("the avoid line reaches the actions, next to the focus line", () => {
  const code = writeFocus(writeAvoid(`import "@antithesishq/bombadil";\nexport const a = always(() => true);\n`, ["Ask  a quote"]), ["Name"]);
  assert.deepEqual(readAvoid(code), ["Ask  a quote"]);
  const spec = composeSpec(code, { pageOnly: true, allowSubmit: true }, "*://example.com/");
  assert.match(spec, /APP_AVOID: string\[\] = \["ask a quote"\]/);
  assert.match(spec, /APP_FOCUS: string\[\] = \["Name"\]/);
});
