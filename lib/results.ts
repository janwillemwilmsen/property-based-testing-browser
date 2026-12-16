import type { CheckResult, RunResults, SkippedControl, TraceState } from "./types";

/**
 * What a run says about every check. Bombadil only reports a check that fails,
 * so one that never met its situation looks the same as one that passed.
 *
 * A check `x` can therefore have a companion `x_tested`: a property that
 * "fails" in every state where the situation of `x` is there. It is not a
 * problem on the page. The app counts it here and hides it everywhere else.
 *
 * Keep this file free of runtime imports, so that the tests can load it.
 */
const COMPANION = /_tested$/;

export function isCompanion(name: string): boolean {
  return COMPANION.test(name);
}

/** Names of the checks in a spec, without companions and action generators. */
export function checkNames(code: string): string[] {
  const source = code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const names: string[] = [];
  for (const match of source.matchAll(/^export const (\w+)\s*(?::[^=\n]+)?=\s*(\w+)?/gm)) {
    if (/^(actions|weighted|appActions|appWeighted|\w*Actions|\w*Clicks)$/.test(match[2] ?? "")) continue;
    if (!isCompanion(match[1])) names.push(match[1]);
  }
  for (const match of source.matchAll(/^export\s*\{([^}]*)\}\s*from\s*["'][^"']*defaults[^"']*["']/gm)) {
    names.push(...match[1].split(",").map((name) => name.trim()).filter((name) => /^no[A-Z]/.test(name)));
  }
  return [...new Set(names)];
}

/** These look at every state by themselves, so they need no companion. */
const ALWAYS_TESTED = /^(no(UncaughtExceptions|UnhandledPromiseRejections|HttpErrorCodes|ConsoleErrors)|focusIsOnThePage)$/;

export function summarizeChecks(spec: string, states: TraceState[]): CheckResult[] {
  const failures = new Map<string, number[]>();
  const tested = new Map<string, { steps: number; values: Set<string> }>();
  for (const state of states) {
    for (const violation of state.violations) {
      if (isCompanion(violation.property)) {
        const name = violation.property.replace(COMPANION, "");
        const entry = tested.get(name) ?? { steps: 0, values: new Set<string>() };
        entry.steps += 1;
        entry.values.add(violation.message);
        tested.set(name, entry);
      } else {
        failures.set(violation.property, [...(failures.get(violation.property) ?? []), state.index]);
      }
    }
  }
  const measured = new Set(
    [...spec.matchAll(/^export const (\w+)_tested\b/gm)].map((match) => match[1]),
  );
  const names = [...new Set([...checkNames(spec), ...failures.keys()])];
  return names.map((name) => {
    const failed = failures.get(name) ?? [];
    const every = ALWAYS_TESTED.test(name);
    const steps = every ? states.length : measured.has(name) ? tested.get(name)?.steps ?? 0 : null;
    return {
      name,
      status: failed.length ? "failed" : steps === null ? "unmeasured" : steps === 0 ? "untested" : "passed",
      tested: steps,
      situations: every || steps === null ? null : tested.get(name)?.values.size ?? 0,
      failures: failed.length,
      firstState: failed[0] ?? null,
    };
  });
}

/** Buttons and links in view that the run did not use because of its settings. */
export function skippedControls(stdout: string): SkippedControl[] {
  const found = new Map<string, SkippedControl>();
  for (const line of stdout.split("\n")) {
    if (!line.includes('"appSkipped"')) continue;
    let record: unknown;
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }
    for (const value of snapshotValues(record, "appSkipped")) {
      if (!Array.isArray(value)) continue;
      for (const item of value as SkippedControl[]) {
        if (item && typeof item.text === "string" && typeof item.why === "string") found.set(`${item.why}|${item.text}`, { text: item.text, why: item.why });
      }
    }
  }
  return [...found.values()].slice(0, 60);
}

function snapshotValues(value: unknown, name: string): unknown[] {
  if (!value || typeof value !== "object") return [];
  if (Array.isArray(value)) return value.flatMap((item) => snapshotValues(item, name));
  const record = value as Record<string, unknown>;
  if (record.name === name && "value" in record) return [record.value];
  return Object.entries(record).flatMap(([key, child]) => (key === "value" ? [] : snapshotValues(child, name)));
}

export function summaryText(results: RunResults): string {
  const count = (status: CheckResult["status"]) => results.checks.filter((check) => check.status === status).length;
  const [failed, passed, untested, unmeasured] = [count("failed"), count("passed"), count("untested"), count("unmeasured")];
  const parts = [failed === 1 ? "1 check failed" : failed ? `${failed} checks failed` : "No check failed"];
  if (untested) parts.push(`${untested} never tested`);
  if (passed) parts.push(`${passed} passed`);
  if (unmeasured) parts.push(`${unmeasured} passed or never tested`);
  return parts.join(", ");
}

/** Leaves the reports of companions out of Bombadil's log. */
export function companionLogFilter(): { push: (chunk: string) => string; end: () => string } {
  let rest = "";
  let hiding = false;
  let hidden = false;
  const line = (text: string): string => {
    const report = /^(\w+) was violated:\s*$/.exec(text);
    if (report) {
      hiding = isCompanion(report[1]);
      hidden ||= hiding;
    } else if (hiding && /^(\d\d:\d\d\.\d+ |Test finished|\[\d{4}-)/.test(text)) hiding = false;
    if (hiding) return "";
    // Bombadil counts companions and every repeat.
    return `${hidden ? text.replace(/(Test finished[^,]*), finding \d+ violations?!?/, "$1.") : text}\n`;
  };
  return {
    push(chunk) {
      const lines = (rest + chunk).split("\n");
      rest = lines.pop() ?? "";
      return lines.map(line).join("");
    },
    end() {
      const last = rest ? line(rest) : "";
      rest = "";
      return last;
    },
  };
}
