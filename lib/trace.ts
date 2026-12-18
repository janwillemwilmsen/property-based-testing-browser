import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { bombadilBin } from "./bombadil";
import { skippedControls } from "./results";
import { parseSteps, type RunStep } from "./steps";
import { parseTraceStdout } from "./trace-parse";
import type { SkippedControl } from "./types";

export { parseTraceStdout } from "./trace-parse";

export function readTrace(tracePath: string, shotsDir: string): {
  states: ReturnType<typeof parseTraceStdout>;
  skipped: SkippedControl[];
  steps: RunStep[];
  error: string;
} {
  fs.mkdirSync(shotsDir, { recursive: true });
  const result = spawnSync(
    bombadilBin(),
    ["trace", tracePath, "--json", "--screenshots", shotsDir],
    { encoding: "utf8", maxBuffer: 512 * 1024 * 1024 },
  );
  if (result.error) {
    return { states: [], skipped: [], steps: [], error: result.error.message };
  }
  const states = parseTraceStdout(result.stdout || "", shotsDir);
  if (result.status !== 0 && states.length === 0) {
    return {
      states,
      skipped: [],
      steps: [],
      error: (result.stderr || result.stdout || `bombadil trace exited ${result.status}`).trim(),
    };
  }
  return { states, skipped: skippedControls(result.stdout || ""), steps: parseSteps(result.stdout || ""), error: "" };
}
