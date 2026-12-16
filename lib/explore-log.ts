/**
 * The text side of exploring: what the model asks for, and what it gets back.
 * Keep this file free of runtime imports, so that the tests can load it.
 */
export type Step =
  | { do: "click"; n: number }
  | { do: "fill"; n: number; value: string }
  | { do: "choose"; n: number; option: string }
  | { do: "wait" }
  | { do: "reload" };

export type Seen = {
  n: number;
  kind: string;
  text: string;
  find: string;
  value: string;
  state: string;
  options: string[];
};

export type Observation = {
  place: string;
  elements: Seen[];
  texts: { text: string; at: string }[];
  dialogs: { text: string; find: string }[];
};

export type Turn = { note: string; steps: Step[]; done: boolean };

export function parseTurn(answer: string): Turn | null {
  const start = answer.indexOf("{");
  const end = answer.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let raw: { note?: unknown; steps?: unknown; done?: unknown };
  try {
    raw = JSON.parse(answer.slice(start, end + 1));
  } catch {
    return null;
  }
  const steps: Step[] = [];
  for (const item of Array.isArray(raw.steps) ? (raw.steps as Record<string, unknown>[]) : []) {
    const n = Number(item?.n);
    const numbered = Number.isInteger(n) && n > 0;
    if (item?.do === "click" && numbered) steps.push({ do: "click", n });
    else if (item?.do === "fill" && numbered) steps.push({ do: "fill", n, value: String(item.value ?? "").slice(0, 1000) });
    else if (item?.do === "choose" && numbered) steps.push({ do: "choose", n, option: String(item.option ?? "").slice(0, 200) });
    else if (item?.do === "wait" || item?.do === "reload") steps.push({ do: item.do });
  }
  return { note: String(raw.note ?? "").slice(0, 1500), steps, done: raw.done === true };
}

const q = (text: string) => JSON.stringify(text);

function control(item: Seen, masked: boolean): string {
  return [
    `#${item.n} ${item.kind} ${q(item.text)}`,
    item.find ? `selector ${item.find}` : "",
    // What was filled in before anything was done can be personal data.
    item.value ? (masked && !/^(on|off)$/.test(item.value) && !item.options.length ? "has a value" : `value ${q(item.value)}`) : "",
    item.state ? `state: ${item.state}` : "",
    item.options.length ? `options: ${item.options.map(q).join(", ")}` : "",
  ].filter(Boolean).join(" | ");
}

/** The page as it is, for the first turn and after a reload. */
export function describePage(seen: Observation): string {
  return [
    `Page: ${seen.place}`,
    ...seen.dialogs.map((dialog) => `Open dialog ${q(dialog.text)}, found as ${dialog.find}`),
    ...seen.elements.map((item) => control(item, true)),
  ].join("\n");
}

/** What a step changed, one fact per line. */
export function describeChange(before: Observation, after: Observation): string[] {
  const lines: string[] = [];
  if (after.place !== before.place) return [`went to another page: ${after.place}`];
  const was = new Map(before.elements.map((item) => [item.n, item]));
  const now = new Map(after.elements.map((item) => [item.n, item]));
  const key = (dialog: { text: string; find: string }) => `${dialog.find}|${dialog.text}`;
  const open = new Set(before.dialogs.map(key));
  const still = new Set(after.dialogs.map(key));
  for (const dialog of after.dialogs) if (!open.has(key(dialog))) lines.push(`dialog opened: ${q(dialog.text)}, found as ${dialog.find}`);
  for (const dialog of before.dialogs) if (!still.has(key(dialog))) lines.push(`dialog closed: ${q(dialog.text)}`);
  for (const item of after.elements) {
    const old = was.get(item.n);
    if (!old) {
      lines.push(`new: ${control(item, false)}`);
      continue;
    }
    const changes = [
      old.value !== item.value ? `value ${q(old.value)} -> ${q(item.value)}` : "",
      old.state !== item.state ? `state: ${item.state || "(none)"}` : "",
      old.text !== item.text ? `text is now ${q(item.text)}` : "",
      old.options.join("|") !== item.options.join("|") ? `options: ${item.options.map(q).join(", ")}` : "",
    ].filter(Boolean);
    if (changes.length) lines.push(`#${item.n} ${q(item.text)}: ${changes.join(" | ")}`);
  }
  const gone = before.elements.filter((item) => !now.has(item.n));
  if (gone.length) lines.push(`gone: ${gone.slice(0, 20).map((item) => `#${item.n} ${q(item.text)}`).join(", ")}`);
  const names = new Set(after.elements.map((item) => item.text));
  const oldTexts = new Set(before.texts.map((item) => item.text));
  const newTexts = new Set(after.texts.map((item) => item.text));
  for (const item of after.texts.filter((text) => !oldTexts.has(text.text) && !names.has(text.text)).slice(0, 10)) {
    lines.push(`new text ${q(item.text)} in ${item.at}`);
  }
  const lost = before.texts.filter((item) => !newTexts.has(item.text)).slice(0, 6);
  if (lost.length) lines.push(`text gone: ${lost.map((item) => q(item.text)).join(", ")}`);
  return lines.slice(0, 45);
}

export function describeStep(step: Step, seen: Observation): string {
  if (step.do === "wait" || step.do === "reload") return step.do;
  const name = q(seen.elements.find((item) => item.n === step.n)?.text ?? "?");
  if (step.do === "fill") return `fill #${step.n} ${name} with ${q(step.value)} and leave the field`;
  if (step.do === "choose") return `choose ${q(step.option)} in #${step.n} ${name}`;
  return `click #${step.n} ${name}`;
}
