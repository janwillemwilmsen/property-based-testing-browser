import fs from "node:fs";
import path from "node:path";
import type { TraceState } from "./types";

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function stringField(sources: Record<string, unknown>[], names: string[]): string {
  for (const source of sources) {
    for (const name of names) {
      const value = source[name];
      if (typeof value === "string" && value.trim()) return value;
    }
  }
  return "";
}

function summarizeViolation(record: Record<string, unknown>): { property: string; message: string } {
  const property = String(record.name ?? record.property ?? record.property_name ?? "property");
  const bits: string[] = [];
  const walk = (value: unknown): void => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const item of value) walk(item);
      return;
    }
    const node = value as Record<string, unknown>;
    if (typeof node.condition === "string") bits.push(node.condition);
    if (typeof node.name === "string" && "value" in node && "time" in node) {
      bits.push(`${node.name}=${JSON.stringify(node.value)}`);
    }
    for (const child of Object.values(node)) walk(child);
  };
  walk(record.violation ?? record);
  const message = [...new Set(bits)].slice(0, 6).join(" · ") || property;
  return { property, message: message.slice(0, 500) };
}

function violationItems(value: unknown): { property: string; message: string }[] {
  const list = Array.isArray(value) ? value : value ? [value] : [];
  const found: { property: string; message: string }[] = [];
  for (const item of list) {
    if (typeof item === "string" && item.trim()) {
      found.push({ property: item, message: item });
      continue;
    }
    const record = asRecord(item);
    if (!record) continue;
    found.push(summarizeViolation(record));
  }
  return found;
}

function actionLabel(value: unknown): string {
  if (!value) return "";
  if (typeof value === "string") return value;
  const record = asRecord(value);
  if (!record) return "";
  const keys = Object.keys(record);
  return keys.length === 1 ? keys[0] : keys.join(", ");
}

function violationsOf(state: Record<string, unknown>): { property: string; message: string }[] {
  const meta = asRecord(state.metadata) ?? {};
  const found: { property: string; message: string }[] = [];
  for (const source of [state, meta]) {
    for (const [key, value] of Object.entries(source)) {
      if (!/violat/i.test(key)) continue;
      found.push(...violationItems(value));
    }
  }
  return found;
}

function screenshotName(state: Record<string, unknown>, index: number, shotsDir: string): string {
  const meta = asRecord(state.metadata) ?? {};
  const raw =
    state.screenshot_file ?? state.screenshot ?? state.screenshot_path ?? meta.screenshot ?? meta.screenshot_path;
  if (typeof raw === "string" && raw.trim()) return path.basename(raw);
  for (const ext of ["png", "jpeg", "jpg", "webp"]) {
    const name = `${index}.${ext}`;
    if (fs.existsSync(path.join(shotsDir, name))) return name;
  }
  return "";
}

export function parseTraceStdout(stdout: string, shotsDir: string): TraceState[] {
  const states: TraceState[] = [];
  for (const line of stdout.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      continue;
    }
    const state = asRecord(parsed);
    if (!state) continue;
    const meta = asRecord(state.metadata) ?? {};
    const page = asRecord(meta.state) ?? {};
    const index = Number(state.index ?? state.state_index ?? states.length);
    const sources = [state, meta, page];
    states.push({
      index: Number.isFinite(index) ? index : states.length,
      url: stringField(sources, ["url", "location", "page_url", "pageUrl"]),
      action: actionLabel(meta.action) || stringField(sources, ["action", "action_name", "actionName", "transition"]),
      screenshot: screenshotName(state, Number.isFinite(index) ? index : states.length, shotsDir),
      violations: violationsOf(state),
    });
  }
  return states;
}
