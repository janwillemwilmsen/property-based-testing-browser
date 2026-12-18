import assert from "node:assert/strict";
import test from "node:test";
import { buttonsOf, composeRequest, forbidden, parseAnswers, parseIntake, partsOf, plainIntake, type Plan } from "../lib/intake.ts";
import type { FieldFact, PageFacts } from "../lib/types.ts";

const field = (label: string, form = 0): FieldFact => ({ form, tag: "input", type: "text", label, name: "", selector: "", placeholder: "", required: false, maxLength: null, pattern: "", options: [], visible: true, inShadowRoot: false }) as unknown as FieldFact;
const facts = {
  h1s: ["Shop"], fields: [field("E-mail"), field("Name"), field("Search", 1)], buttonTexts: ["Menu", "Help me choose"], submitTexts: ["Send"],
  revealed: [{ button: "Help me choose", leavesPage: false, dialog: "Your size", fields: [field("Length")], buttons: ["Next", "menu"] }],
} as unknown as PageFacts;
const plan = (patch: Partial<Plan> = {}): Plan => ({
  id: "p", projectId: "x", targetId: "t", message: "Test this", status: "open", asks: true, understood: "", buttons: [], submits: ["Send"], suggestedAvoid: [], allowSubmit: false, answers: null, note: "", createdAt: "",
  questions: [{ id: "q1", text: "Which part?", why: "", kind: "one", options: ["A", "B"] }, { id: "q2", text: "What matters?", why: "", kind: "text", options: [] }], ...patch,
});

test("a button is left alone when the person says so, in several languages", () => {
  assert.equal(forbidden("Submit the form, but do not click Place order.", "Place order"), true);
  assert.equal(forbidden("Je mag formulieren versturen, maar niet op bestelling plaatsen klikken", "Bestelling plaatsen"), true);
  assert.equal(forbidden("Nicht auf Kaufen klicken", "Kaufen"), true);
  assert.equal(forbidden("Test the menu. Click Place order. Do not test the footer", "Place order"), false);
  assert.equal(forbidden("Click No thanks", "No thanks"), false);
  assert.equal(forbidden("not", "OK"), false);
});

test("buttons and parts come from the page", () => {
  assert.deepEqual(buttonsOf(facts), ["Send", "Help me choose", "Next", "menu"]);
  assert.deepEqual(partsOf(facts), ['The form with "E-mail", "Name"', 'The form with "Search"', 'What "Help me choose" opens ("Your size")']);
});

test("questions of a model are checked", () => {
  const answer = JSON.stringify({ understood: "U", questions: [{ text: "One", kind: "many", options: ["a"] }, { text: "" }, { text: "Two", kind: "many", options: ["a", "A", "b"] }], avoid: ["send ", "Unknown"] });
  assert.deepEqual(parseIntake(`Sure: ${answer}`, ["Send"]), {
    understood: "U", avoid: ["Send"],
    questions: [{ id: "q1", text: "One", why: "", kind: "text", options: [] }, { id: "q2", text: "Two", why: "", kind: "many", options: ["a", "b"] }],
  });
  assert.equal(parseIntake('{"understood":"x"}', []), null);
  assert.equal(parseIntake("no", []), null);
});

test("without a model, questions only come for a vague request", () => {
  assert.equal(plainIntake("Test this page", facts).questions.length, 2);
  assert.equal(plainIntake("Test the e-mail field", facts).questions.length, 0);
});

test("answers are limited to what was asked", () => {
  const answers = parseAnswers({ questions: { q1: { chosen: ["B", "A", "Z"], text: 5 }, other: { text: "x" } }, avoid: ["Buy", "buy", 3], allowSubmit: "yes" }, plan());
  assert.deepEqual(answers.questions, { q1: { chosen: ["B"], text: "" }, q2: { chosen: [], text: "" } });
  assert.deepEqual(answers.avoid, ["Buy"]);
  assert.equal(answers.allowSubmit, false);
  assert.equal(parseAnswers(null, plan()).allowSubmit, false);
});

test("the request tells what was answered, and leaves out what was not", () => {
  const text = composeRequest(plan(), parseAnswers({ questions: { q1: { chosen: ["A"], text: "also C" } }, ids: "#a is x\n#b is y", avoid: ["Buy"] }, plan()));
  assert.equal(text, 'Test this\n\nAnswers:\n- Which part? A; also C\n\nDetails:\n- IDs and selectors: #a is x; #b is y\n- Never click: "Buy"\n- Submitting forms: not allowed');
});
