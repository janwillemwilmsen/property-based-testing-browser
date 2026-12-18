/**
 * The steps of a run in plain words, with what the page was like after each.
 * Keep this file free of runtime imports, so that the tests can load it.
 */
export type RunStep = {
  index: number;
  /** Seconds since the start of the run. */
  at: number;
  action: string;
  url: string;
  /** The field that had the focus after this step. */
  active: string;
  /** Messages that looked like errors or status messages and were visible. */
  messages: string[];
  /** The values that the script read from the page. */
  values: Record<string, unknown>;
  failed: string[];
};

type Json = Record<string, unknown>;
const record = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {});

const KEYS: Record<number, string> = { 8: "Backspace", 9: "Tab", 13: "Enter", 27: "Escape", 32: "Space", 37: "Left", 38: "Up", 39: "Right", 40: "Down", 46: "Delete" };

const quote = (value: unknown) => `"${String(value).replace(/\s+/g, " ").slice(0, 80)}"`;

/** One action of the trace as a sentence. `active` is the focused field after it. */
export function sayAction(action: unknown, active = ""): string {
  if (!action) return "Opened the page";
  if (typeof action === "string") {
    return { Wait: "Waited", Reload: "Loaded the page again", Back: "Went back", Forward: "Went forward" }[action] ?? action;
  }
  const [kind, raw] = Object.entries(record(action))[0] ?? ["", null];
  const input = record(raw);
  const where = active ? ` in ${quote(active)}` : "";
  if (kind === "Click" || kind === "DoubleClick") {
    const print = record(input.fingerprint);
    const label = print.text_content ?? print.textContent ?? print.name_attr ?? print.nameAttr;
    const name = typeof label === "string" && label.trim() ? quote(label.trim()) : active ? quote(active) : `a ${String(print.input_type ?? print.tag ?? "control")}`;
    return `${kind === "Click" ? "Clicked" : "Double-clicked"} ${name}`;
  }
  if (kind === "TypeText") return `Typed ${quote(input.text)}${where}`;
  if (kind === "PressKey") return `Pressed ${KEYS[Number(input.code)] ?? `key ${String(input.code)}`}`;
  if (kind === "ScrollDown" || kind === "ScrollUp" || kind === "Scroll") return "Scrolled";
  if (kind === "SetFileInput" || kind === "SetFileInputFiles") return "Chose a file";
  if (kind === "Custom") {
    const list = Array.isArray(input.arguments) ? input.arguments : [];
    if (input.name === "clearField") return `Emptied the field${active ? ` ${quote(active)}` : ""}`;
    if (input.name === "chooseOption") return `Set a dropdown or date to ${quote(list[1])}`;
    if (input.name === "scrollToFocus") return "Scrolled";
    return `${String(input.name)} (${list.map(quote).join(", ")})`;
  }
  return kind.replace(/([a-z])([A-Z])/g, "$1 $2");
}

const small = (value: unknown): unknown => {
  const text = JSON.stringify(value);
  return text !== undefined && text.length > 500 ? `${text.slice(0, 500)}…` : value;
};

export function parseSteps(stdout: string): RunStep[] {
  const steps: RunStep[] = [];
  let start = 0;
  for (const line of stdout.split("\n")) {
    if (!line.startsWith("{")) continue;
    let state: Json;
    try {
      state = JSON.parse(line) as Json;
    } catch {
      continue;
    }
    const meta = record(state.metadata);
    const time = Number(meta.timestamp ?? 0) / 1e6;
    start ||= time;
    const values: Json = {};
    let active = "";
    let messages: string[] = [];
    for (const item of Array.isArray(state.snapshots) ? state.snapshots : []) {
      const { name, value } = record(item);
      if (typeof name !== "string") continue;
      if (name === "appActive") active = String(value ?? "");
      else if (name === "appMessages") messages = Array.isArray(value) ? value.map(String).slice(0, 8) : [];
      else if (!name.startsWith("app") && name !== "abstractLocation") values[name] = small(value);
    }
    const failed = new Set<string>();
    for (const source of [state, meta]) {
      for (const [key, list] of Object.entries(source)) {
        if (!/violat/i.test(key) || !Array.isArray(list)) continue;
        for (const item of list) {
          const name = typeof item === "string" ? item : String(record(item).name ?? record(item).property ?? "");
          if (name && !name.endsWith("_tested")) failed.add(name);
        }
      }
    }
    steps.push({
      index: Number(state.index ?? steps.length),
      at: Math.round((time - start) * 10) / 10,
      action: sayAction(meta.action, active),
      url: String(record(meta.state).url ?? ""),
      active,
      messages,
      values,
      failed: [...failed],
    });
  }
  return steps;
}

/** The steps around one, as text for a model. Values are given when they change. */
export function stepsAsText(steps: RunStep[], from: number, to: number): string {
  let before: Record<string, string> = {};
  const lines: string[] = [];
  for (const step of steps) {
    if (step.index < from || step.index > to) continue;
    const now = Object.fromEntries(Object.entries(step.values).map(([name, value]) => [name, JSON.stringify(value) ?? "undefined"]));
    const changed = Object.entries(now).filter(([name, value]) => before[name] !== value);
    lines.push(
      `Step ${step.index} (${step.at}s): ${step.action}`,
      ...(changed.length ? [`  ${lines.length ? "changed" : "values"}: ${changed.map(([name, value]) => `${name}=${value}`).join(" · ").slice(0, 2500)}`] : []),
      ...(step.messages.length ? [`  visible messages: ${step.messages.map(quote).join(", ")}`] : []),
      ...(step.failed.length ? [`  failed here: ${step.failed.join(", ")}`] : []),
    );
    before = now;
  }
  return lines.join("\n");
}
