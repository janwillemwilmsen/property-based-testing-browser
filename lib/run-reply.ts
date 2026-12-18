/**
 * What the model may answer to a question about a run.
 * Keep this file free of runtime imports, so that the tests can load it.
 */
export type Proposal = { label: string; request: string };
export type RunReply = { kind: "answer"; text: string; proposal: Proposal | null } | { kind: "look"; steps: number[] };

export const MAX_LOOK = 12;

export function parseRunReply(text: string): RunReply | null {
  const from = text.indexOf("{");
  const to = text.lastIndexOf("}");
  let raw: Record<string, unknown> | null = null;
  if (from >= 0 && to > from) {
    try {
      raw = JSON.parse(text.slice(from, to + 1)) as Record<string, unknown>;
    } catch {
      raw = null;
    }
  }
  if (!raw || typeof raw !== "object") {
    // Plain text is an answer as well. Broken JSON is not: nobody can read that.
    const plain = text.trim();
    return plain && !plain.startsWith("{") ? { kind: "answer", text: plain.slice(0, 8000), proposal: null } : null;
  }
  if (Array.isArray(raw.look)) {
    const steps = [...new Set(raw.look.filter((item): item is number => Number.isInteger(item) && (item as number) >= 0))].slice(0, MAX_LOOK);
    if (steps.length) return { kind: "look", steps };
  }
  if (typeof raw.answer !== "string" || !raw.answer.trim()) return null;
  const proposal = raw.proposal as Partial<Proposal> | null | undefined;
  const request = typeof proposal?.request === "string" ? proposal.request.trim().slice(0, 3000) : "";
  return {
    kind: "answer",
    text: raw.answer.trim().slice(0, 8000),
    proposal: request ? { label: (typeof proposal?.label === "string" && proposal.label.trim().slice(0, 60)) || "Change the script", request } : null,
  };
}

/** Every action in one line each. Runs of the same action are counted. */
export function actionList(steps: { index: number; action: string; failed: string[] }[], max = 500): string {
  const lines: { from: number; to: number; text: string }[] = [];
  for (const step of steps) {
    const text = `${step.action}${step.failed.length ? ` [failed: ${step.failed.join(", ")}]` : ""}`;
    const last = lines.at(-1);
    if (last && last.text === text) last.to = step.index;
    else lines.push({ from: step.index, to: step.index, text });
  }
  const shown = lines.slice(0, max).map((line) => `${line.from === line.to ? line.from : `${line.from}-${line.to}`}: ${line.text}`);
  if (lines.length > max) shown.push(`(${lines.length - max} more lines, up to step ${lines.at(-1)?.to}, are not shown)`);
  return shown.join("\n");
}
