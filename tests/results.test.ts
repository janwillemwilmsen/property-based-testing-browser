import assert from "node:assert/strict";
import test from "node:test";
import { checkNames, companionLogFilter, skippedControls, summarizeChecks, summaryText } from "../lib/results.ts";

const spec = `
// export const old = always(() => true);
export const enter = actions(() => []);
export const more: Generator = weighted([]);
export const good = neverPersists(() => null);
export const good_tested = when(() => true);
export const quiet = always(() => true);
export const quiet_tested = when(() => false);
export const plain = always(() => true);
export const broken = always(() => true);
export { noUncaughtExceptions } from "@antithesishq/bombadil/browser/defaults/properties";
export const appPageActions = appWeighted([]);
`;
const state = (index: number, ...violations: [string, string][]) => ({
  index, url: "", action: "", screenshot: "",
  violations: violations.map(([property, message]) => ({ property, message })),
});

test("only checks count as checks", () => {
  assert.deepEqual(checkNames(spec), ["good", "quiet", "plain", "broken", "noUncaughtExceptions"]);
});

test("every check is listed once, with how often it was tested", () => {
  const checks = summarizeChecks(spec, [
    state(1, ["good_tested", "a"]),
    state(2, ["good_tested", "a"], ["broken", "x"]),
    state(3, ["good_tested", "b"], ["broken", "x"]),
  ]);
  const by = Object.fromEntries(checks.map((check) => [check.name, check]));
  assert.deepEqual([by.good.status, by.good.tested, by.good.situations], ["passed", 3, 2]);
  assert.equal(by.quiet.status, "untested");
  assert.equal(by.plain.status, "unmeasured");
  assert.deepEqual([by.broken.status, by.broken.failures, by.broken.firstState], ["failed", 2, 2]);
  assert.equal(by.noUncaughtExceptions.tested, 3);
  assert.equal(summaryText({ checks, skipped: [] }), "1 check failed, 1 never tested, 2 passed, 1 passed or never tested");
});

test("skipped buttons are read from the trace once", () => {
  const line = JSON.stringify({ index: 1, snapshots: [{ index: 3, name: "appSkipped", value: [{ text: "Send", why: "submits a form" }], time: 1 }] });
  assert.deepEqual(skippedControls(`${line}\n${line}\nnot json "appSkipped"\n`), [{ text: "Send", why: "submits a form" }]);
});

test("companions stay out of the log, however the output is cut up", () => {
  const log = [
    "00:00.100 Clicking <a>", "", "good_tested was violated:", "", "as of 00:00.000, it should", "be", "",
    "00:00.200 Typing \"x\"", "", "broken was violated:", "", "details", "", "good_tested was violated:", "", "hidden", "",
    "Test finished after time limit, finding 3 violations!", "bye",
  ].join("\n");
  const filter = companionLogFilter();
  let out = "";
  for (let i = 0; i < log.length; i += 7) out += filter.push(log.slice(i, i + 7));
  out += filter.end();
  assert.doesNotMatch(out, /_tested|it should|hidden/);
  assert.match(out, /Typing "x"\n\nbroken was violated:\n\ndetails\n\nTest finished after time limit\.\nbye/);
});
