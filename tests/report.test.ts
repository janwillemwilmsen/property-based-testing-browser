import assert from "node:assert/strict";
import test from "node:test";
import { aboutCheck, humanName, readAbout, writeAbout } from "../lib/about.ts";
import { blocks, inline } from "../lib/rich.ts";
import { actionList, parseRunReply } from "../lib/run-reply.ts";
import { modelSpecProblem } from "../lib/scope.ts";
import { parseSteps, sayAction, stepsAsText } from "../lib/steps.ts";

const code = `import x;
/** A mail address needs an at sign. */
export const emailNeedsAt = always(() => true);
// focus: ["a"]
export const other = always(() => true);
`;

test("what a check is about stays in the script and can be replaced", () => {
  const about = { check: "emailNeedsAt", title: "Mail needs an @", expected: "It is refused.", why: "Typos." };
  const once = writeAbout(code, [about]);
  assert.deepEqual(readAbout(once), [about]);
  assert.equal(writeAbout(once, [about]), once);
  assert.equal(readAbout(writeAbout(once, [{ ...about, title: "New" }]))[0].title, "New");
  assert.equal(aboutCheck(once, "emailNeedsAt").title, "Mail needs an @");
});

test("a check without a description falls back to its comment and name", () => {
  assert.deepEqual(aboutCheck(code, "emailNeedsAt"), { check: "emailNeedsAt", title: "Email needs at", expected: "A mail address needs an at sign.", why: "" });
  assert.equal(aboutCheck(code, "other").expected, "");
  assert.equal(aboutCheck(code, "noUncaughtExceptions").title, "The page has no script errors");
  assert.equal(humanName("email_needsAt"), "Email needs at");
});

test("actions read as sentences", () => {
  assert.equal(sayAction(null), "Opened the page");
  assert.equal(sayAction({ Click: { fingerprint: { tag: "button", text_content: " Send " }, point: {} } }), 'Clicked "Send"');
  assert.equal(sayAction({ Click: { fingerprint: { tag: "input", input_type: "text" } } }, "City"), 'Clicked "City"');
  assert.equal(sayAction({ TypeText: { text: "abc" } }, "City"), 'Typed "abc" in "City"');
  assert.equal(sayAction({ PressKey: { code: 9 } }), "Pressed Tab");
  assert.equal(sayAction({ Custom: { name: "enterValue", arguments: ["city", "0"] } }), 'enterValue ("city", "0")');
});

test("steps keep the values of the script and leave out those of the app", () => {
  const line = (index: number, value: string, extra = {}) => JSON.stringify({
    index, metadata: { timestamp: 1e12 + index * 5e5, action: index ? "Wait" : null, state: { url: "https://e.com/" }, ...extra },
    snapshots: [{ name: "city", value }, { name: "appBlocked", value: [] }, { name: "appActive", value: "City" }, { name: "appMessages", value: ["Too short"] }],
  });
  const steps = parseSteps([line(0, ""), "noise", line(1, "x", { violations: [{ name: "bad" }, { name: "bad_tested" }] })].join("\n"));
  assert.deepEqual(steps[1], { index: 1, at: 0.5, action: "Waited", url: "https://e.com/", active: "City", messages: ["Too short"], values: { city: "x" }, failed: ["bad"] });
  const text = stepsAsText(steps, 0, 1);
  assert.match(text, /Step 1 \(0\.5s\): Waited\n  changed: city="x"/);
  assert.match(text, /failed here: bad/);
});

test("answers are drawn from data, with steps as links", () => {
  assert.deepEqual(inline("See [step 12] and **this** `x`"), [
    { kind: "text", text: "See " }, { kind: "step", step: 12 }, { kind: "text", text: " and " },
    { kind: "bold", text: "this" }, { kind: "text", text: " " }, { kind: "code", text: "x" },
  ]);
  assert.deepEqual(blocks("# A\n\none\ntwo\n\n- a\n- b\n\n```ts\n- not a list\n```").map((block) => block.kind), ["heading", "paragraph", "list", "code"]);
  assert.deepEqual(inline("<img src=x onerror=1>"), [{ kind: "text", text: "<img src=x onerror=1>" }]);
});

test("an answer about a run is read, also when the model writes plain text", () => {
  assert.deepEqual(parseRunReply('```json\n{"look":[3,3,-1,"x",9]}\n```'), { kind: "look", steps: [3, 9] });
  assert.deepEqual(parseRunReply('{"answer":" Yes. ","proposal":{"request":"Do x"}}'), { kind: "answer", text: "Yes.", proposal: { label: "Change the script", request: "Do x" } });
  assert.deepEqual(parseRunReply('{"answer":"No","proposal":null}'), { kind: "answer", text: "No", proposal: null });
  assert.deepEqual(parseRunReply("Just text"), { kind: "answer", text: "Just text", proposal: null });
  assert.equal(parseRunReply('{"answer": broken'), null);
  assert.equal(parseRunReply('{"look":[]}'), null);
});

test("the list of actions joins repeats and keeps failures", () => {
  const step = (index: number, action: string, failed: string[] = []) => ({ index, action, failed });
  assert.equal(actionList([step(0, "A"), step(1, "B"), step(2, "B"), step(3, "B", ["x"])]), "0: A\n1-2: B\n3: B [failed: x]");
  assert.match(actionList([step(0, "A"), step(1, "B"), step(2, "C")], 1), /2 more lines, up to step 2/);
});

test("a changed script may keep what the old one had, and adds nothing new", () => {
  const scope = { pageOnly: true, allowSubmit: false };
  const own = 'const set = registerCustomAction("x", () => {});\n';
  assert.match(modelSpecProblem(own, scope) ?? "", /custom action/);
  assert.equal(modelSpecProblem(`${own}// more`, scope, own), null);
  assert.match(modelSpecProblem(`${own}const a = { PressKey: { code: 13 } };`, scope, own) ?? "", /Enter/);
});
