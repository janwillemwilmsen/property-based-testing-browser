import assert from "node:assert/strict";
import test from "node:test";
import { parseTimeLimit, propertyNames, validateSpec } from "../lib/validate.ts";

test("parseTimeLimit accepts a bounded duration", () => {
  assert.equal(parseTimeLimit("20s"), "20s");
  assert.equal(parseTimeLimit("2m"), "2m");
  assert.throws(() => parseTimeLimit("1s"), /between/);
  assert.throws(() => parseTimeLimit("11m"), /between/);
  assert.throws(() => parseTimeLimit("20"), /look like/);
});

test("validateSpec requires a Bombadil module and refuses Node APIs", () => {
  assert.equal(validateSpec(""), "The spec is empty");
  assert.match(validateSpec("export const x = 1") ?? "", /import/);
  assert.match(
    validateSpec(`import { always } from "@antithesishq/bombadil"\nexport const x = always(() => process.env.X)`),
    /Node/,
  );
  const ok = `import { always } from "@antithesishq/bombadil";\nexport const hasTitle = always(() => true);\n`;
  assert.equal(validateSpec(ok), null);
  assert.deepEqual(propertyNames(ok), ["hasTitle"]);
});
