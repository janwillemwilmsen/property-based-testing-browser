import assert from "node:assert/strict";
import test from "node:test";
import { parseTraceStdout } from "../lib/trace-parse.ts";

test("parseTraceStdout reads Bombadil's state, action, and violation shape", () => {
  const line = JSON.stringify({
    index: 5,
    metadata: {
      action: { ScrollUp: { origin: { x: 1, y: 2 }, distance: 19 } },
      state: { url: "https://example.com/" },
      violations: [
        {
          name: "h1MatchesInspection",
          violation: {
            Always: {
              violation: {
                False: {
                  condition: "() => h1Text.current === \"Example Domain\"",
                  snapshots: [{ name: "h1Text", value: "", time: 1 }],
                },
              },
            },
          },
        },
      ],
    },
    screenshot_file: "/tmp/shots/5.jpeg",
  });
  const states = parseTraceStdout(`${line}\n`, "/tmp/shots");
  assert.equal(states.length, 1);
  assert.equal(states[0].index, 5);
  assert.equal(states[0].url, "https://example.com/");
  assert.equal(states[0].action, "ScrollUp");
  assert.equal(states[0].screenshot, "5.jpeg");
  assert.equal(states[0].violations[0].property, "h1MatchesInspection");
  assert.match(states[0].violations[0].message, /h1Text=""/);
});
