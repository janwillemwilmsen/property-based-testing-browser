import type { CheckResult, RunResults } from "./types";

/**
 * The text around a trial run: what the model is told, and what the person is
 * told. Keep this file free of runtime imports, so that the tests can load it.
 */
export type Verdict = { check: string; verdict: "page" | "check" | "unsure"; why: string };

export type Trial = {
  summary: string;
  results: RunResults | null;
  /** First failure of each check, with the values at that moment. */
  failures: { check: string; message: string; state: number }[];
  /** The end of the log when the spec did not load or the run broke. */
  error: string;
};

export function parseVerdicts(value: unknown): Verdict[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: Record<string, unknown>) =>
    item && typeof item.check === "string" && /^(page|check|unsure)$/.test(String(item.verdict))
      ? [{ check: item.check, verdict: item.verdict as Verdict["verdict"], why: String(item.why ?? "").slice(0, 400) }]
      : [],
  );
}

const line = (check: CheckResult) =>
  `- ${check.name}: ${check.status}${check.tested === null ? "" : `, tested in ${check.tested} steps`}${check.failures ? `, reported ${check.failures} times` : ""}`;

/** Checks of the script itself, without those that the app adds. */
const own = (results: RunResults) =>
  results.checks.filter((check) => !/^(noUncaughtExceptions|noUnhandledPromiseRejections|noHttpErrorCodes|noConsoleErrors)$/.test(check.name));

export function needsReview(trial: Trial): boolean {
  if (trial.error || !trial.results) return true;
  return own(trial.results).some((check) => check.status !== "passed");
}

export function reviewPrompt(code: string, trial: Trial): string {
  return [
    "Your spec had a trial run on the page. Correct it once, and judge every failure.",
    `Your spec:\n${code}`,
    trial.error ? `It did not run:\n${trial.error}` : `Result: ${trial.summary}`,
    trial.results ? `Checks:\n${own(trial.results).map(line).join("\n")}` : "",
    trial.failures.length
      ? `First failure of each check, with the values at that moment:\n${trial.failures.map((item) => `- ${item.check} at state ${item.state}: ${item.message}`).join("\n")}`
      : "",
    trial.results?.skipped.length
      ? `Controls that the settings kept out of the run:\n${trial.results.skipped.map((item) => `- ${item.text} (${item.why})`).join("\n")}`
      : "",
    `How to correct it:
- For each failure, decide from the evidence and the exploration whether the page is wrong or your check is. Compare the values with what you saw while exploring.
- The page is wrong ("page"): leave the check as it is, so that it keeps failing. Never weaken or remove a check only because it fails.
- The check is wrong ("check"): correct the assumption, not just this one value.
- You cannot tell ("unsure"): leave the check and say what a person should look at.
- "untested" means that the situation never came up. Make it come up with better typing or a better selector, or correct the _tested condition if that is what is wrong. If the settings kept the needed button out, leave the check and say so.
- "unmeasured" means that the _tested companion is missing. Add it.
- Keep everything that worked.

Reply with the same JSON object as before, with the complete corrected code, and one extra key:
"verdicts":[{"check":"name of a failed check","verdict":"page","why":"one or two sentences, with the value and what happened"}]`,
  ].filter(Boolean).join("\n\n");
}

/** Checks that were there before the correction and are not there now. */
export function removedChecks(before: string[], after: string[]): string[] {
  return before.filter((name) => !after.includes(name));
}

export function trialReport(input: {
  first: Trial;
  last: Trial;
  corrected: boolean;
  verdicts: Verdict[];
  removed: string[];
  note: string;
}): string {
  const { first, last, corrected, verdicts, removed } = input;
  const lines = [
    corrected
      ? `Trial run: ${first.error ? "the first version did not run" : first.summary}. After one correction: ${last.error ? "it did not run" : last.summary}.`
      : `Trial run: ${first.error ? "the script did not run" : first.summary}.`,
  ];
  const failed = (last.results?.checks ?? []).filter((check) => check.status === "failed");
  const names = { page: "the model thinks the page is wrong", check: "the model thought the check was wrong", unsure: "look at this yourself" };
  for (const check of failed) {
    const verdict = verdicts.find((item) => item.check === check.name);
    lines.push(`- ${check.name} failed: ${verdict ? `${names[verdict.verdict]}. ${verdict.why}` : "not judged yet, it failed only in the last run."}`);
  }
  for (const verdict of verdicts) {
    if (verdict.verdict === "check" && !failed.some((check) => check.name === verdict.check)) lines.push(`- ${verdict.check} failed at first and was corrected: ${verdict.why}`);
  }
  const untested = (last.results?.checks ?? []).filter((check) => check.status === "untested" || check.status === "unmeasured");
  if (untested.length) lines.push(`- Never tested, or not measured: ${untested.map((check) => check.name).join(", ")}.`);
  if (removed.length) lines.push(`- Removed in the correction: ${removed.join(", ")}.`);
  const skipped = last.results?.skipped.filter((item) => item.why !== "goes to another page") ?? [];
  if (skipped.length) lines.push(`- Not clicked because of the settings: ${skipped.map((item) => `"${item.text}" (${item.why})`).join(", ")}.`);
  if (input.note) lines.push(`- ${input.note}`);
  return lines.join("\n");
}
