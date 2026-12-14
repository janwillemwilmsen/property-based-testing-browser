import assert from "node:assert/strict";
import test from "node:test";
import { draftSkillPrompt, investigateSkillPrompt, skillCatalog } from "../lib/skills.ts";

test("the catalog lists vendored skills with descriptions and commits", () => {
  const catalog = skillCatalog();
  const ids = catalog.skills.map((skill) => skill.id);
  assert.deepEqual(ids, [
    "writing-bombadil-specifications",
    "investigating-bombadil-failures",
    "fuzzing-with-bombadil",
    "hegel",
    "hegel-review",
  ]);
  const hegel = catalog.skills.find((skill) => skill.id === "hegel");
  assert.match(hegel?.description ?? "", /property-based/i);
  assert.equal(hegel?.commit, "79258b750bd826287411b158261ecaea2f01ae1a");
  assert.match(catalog.note, /identical/i);
});

test("a drafting prompt includes enabled skill text and omits a disabled skill", () => {
  const enabled = draftSkillPrompt("propose properties");
  assert.ok(enabled.used.includes("writing-bombadil-specifications"));
  assert.ok(enabled.used.includes("hegel"));
  assert.match(enabled.text, /Ground every property in evidence/);
  assert.match(enabled.text, /Translate the application's contract/);
  assert.equal(enabled.used.includes("fuzzing-with-bombadil"), false);

  const fuzz = draftSkillPrompt("please fuzz this site");
  assert.ok(fuzz.used.includes("fuzzing-with-bombadil"));
});

test("investigating a failure loads that skill when it is enabled", () => {
  const prompt = investigateSkillPrompt();
  assert.deepEqual(prompt.used, ["investigating-bombadil-failures"]);
  assert.match(prompt.text, /reproduc/i);
});
