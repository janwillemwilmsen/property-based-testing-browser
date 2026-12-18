import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { headlessFromStored, type UserAgentMode } from "./access";
import { allowPatterns, type Scope } from "./scope";
import type { Plan, PlanAnswers, PlanStatus } from "./intake";
import { emptySettings, type LlmSettings } from "./llm";
import type {
  Report,
  RunMessage,
  RunResults,
  ChatMessage,
  PageFacts,
  Project,
  Run,
  Script,
  Target,
  TraceState,
  Violation,
} from "./types";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS targets (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  origin_url TEXT NOT NULL,
  allow_url TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS scripts (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  intent TEXT NOT NULL DEFAULT '',
  code TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'proposed',
  source TEXT NOT NULL DEFAULT 'agent',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  script_id TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  target_id TEXT REFERENCES targets(id) ON DELETE SET NULL,
  script_id TEXT REFERENCES scripts(id) ON DELETE SET NULL,
  mode TEXT NOT NULL,
  status TEXT NOT NULL,
  exit_code INTEGER,
  time_limit TEXT NOT NULL,
  origin_url TEXT NOT NULL,
  allow_url TEXT NOT NULL,
  spec_snapshot TEXT NOT NULL,
  trace_path TEXT,
  log TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  state_count INTEGER NOT NULL DEFAULT 0,
  states_json TEXT NOT NULL DEFAULT '[]',
  parent_run_id TEXT,
  live_url TEXT NOT NULL DEFAULT '',
  started_at TEXT,
  finished_at TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS skill_toggles (
  skill_id TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS plans (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  target_id TEXT NOT NULL REFERENCES targets(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  plan_json TEXT NOT NULL,
  facts_json TEXT NOT NULL,
  answers_json TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS run_messages (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  proposal_json TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS violations (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  property_slug TEXT NOT NULL,
  state_index INTEGER NOT NULL,
  message TEXT NOT NULL,
  url TEXT NOT NULL DEFAULT '',
  screenshot TEXT NOT NULL DEFAULT ''
);
`;

type Store = { db?: Database.Database };
const globalStore = globalThis as typeof globalThis & { __benchDb?: Store };

function ensureColumn(db: Database.Database, table: string, column: string, ddl: string): void {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!columns.some((item) => item.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
  }
}

function jsonList<T>(value: unknown): T[] {
  try {
    const parsed = JSON.parse(String(value ?? "[]"));
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function database(): Database.Database {
  if (!globalStore.__benchDb) globalStore.__benchDb = {};
  if (!globalStore.__benchDb.db) {
    const dir = path.join(process.cwd(), "data");
    fs.mkdirSync(dir, { recursive: true });
    const db = new Database(path.join(dir, "app.db"));
    db.pragma("journal_mode = WAL");
    db.pragma("foreign_keys = ON");
    db.pragma("busy_timeout = 5000");
    db.exec(SCHEMA);
    ensureColumn(db, "projects", "headers_json", "TEXT NOT NULL DEFAULT '[]'");
    ensureColumn(db, "projects", "cookies_json", "TEXT NOT NULL DEFAULT '[]'");
    ensureColumn(db, "projects", "headless", "INTEGER NOT NULL DEFAULT 1");
    ensureColumn(db, "projects", "user_agent_mode", "TEXT NOT NULL DEFAULT 'chrome'");
    ensureColumn(db, "projects", "user_agent", "TEXT NOT NULL DEFAULT ''");
    // Saved URLs from before these columns get the safe choices as well.
    ensureColumn(db, "targets", "page_only", "INTEGER NOT NULL DEFAULT 1");
    ensureColumn(db, "targets", "allow_submit", "INTEGER NOT NULL DEFAULT 0");
    ensureColumn(db, "targets", "final_url", "TEXT NOT NULL DEFAULT ''");
    ensureColumn(db, "runs", "results_json", "TEXT NOT NULL DEFAULT ''");
    ensureColumn(db, "runs", "report_json", "TEXT NOT NULL DEFAULT ''");
    ensureColumn(db, "runs", "headers_json", "TEXT NOT NULL DEFAULT '[]'");
    ensureColumn(db, "runs", "cookies_json", "TEXT NOT NULL DEFAULT '[]'");
    ensureColumn(db, "runs", "headless", "INTEGER NOT NULL DEFAULT 1");
    ensureColumn(db, "runs", "user_agent_mode", "TEXT NOT NULL DEFAULT 'chrome'");
    ensureColumn(db, "runs", "user_agent", "TEXT NOT NULL DEFAULT ''");
    ensureColumn(db, "messages", "skills_json", "TEXT NOT NULL DEFAULT '[]'");
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE runs
       SET status = 'failed',
           summary = 'The server restarted before this run finished',
           finished_at = COALESCE(finished_at, ?)
       WHERE status IN ('queued', 'running')`,
    ).run(now);
    globalStore.__benchDb.db = db;
  }
  return globalStore.__benchDb.db;
}

export function uid(): string {
  return crypto.randomUUID();
}

function normalizeMode(value: unknown): UserAgentMode {
  if (value === "bombadil" || value === "custom") return value;
  return "chrome";
}

function mapProject(row: Record<string, unknown>): Project {
  return {
    id: String(row.id),
    name: String(row.name),
    description: String(row.description ?? ""),
    createdAt: String(row.created_at),
    headers: jsonList(row.headers_json),
    cookies: jsonList<string>(row.cookies_json),
    headless: headlessFromStored(row.headless),
    userAgentMode: normalizeMode(row.user_agent_mode),
    userAgent: String(row.user_agent ?? ""),
    targetCount: row.target_count === undefined ? undefined : Number(row.target_count),
    scriptCount: row.script_count === undefined ? undefined : Number(row.script_count),
    runCount: row.run_count === undefined ? undefined : Number(row.run_count),
  };
}

function mapTarget(row: Record<string, unknown>): Target {
  const pageOnly = Number(row.page_only ?? 1) !== 0;
  const finalUrl = String(row.final_url ?? "");
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    name: String(row.name),
    originUrl: String(row.origin_url),
    finalUrl,
    allowUrl: allowPatterns(String(row.origin_url), pageOnly, finalUrl),
    pageOnly,
    allowSubmit: Number(row.allow_submit ?? 0) !== 0,
    createdAt: String(row.created_at),
  };
}

function mapScript(row: Record<string, unknown>): Script {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    title: String(row.title),
    intent: String(row.intent ?? ""),
    code: String(row.code),
    status: row.status as Script["status"],
    source: row.source as Script["source"],
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapMessage(row: Record<string, unknown>): ChatMessage {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    role: row.role as ChatMessage["role"],
    content: String(row.content),
    scriptId: row.script_id ? String(row.script_id) : null,
    skills: jsonList<string>(row.skills_json),
    createdAt: String(row.created_at),
  };
}

function mapRun(row: Record<string, unknown>): Run {
  let states: TraceState[] = [];
  try {
    const parsed = JSON.parse(String(row.states_json ?? "[]"));
    if (Array.isArray(parsed)) states = parsed as TraceState[];
  } catch {
    states = [];
  }
  let report: Report | null = null;
  try {
    if (row.report_json) report = JSON.parse(String(row.report_json)) as Report;
  } catch {
    report = null;
  }
  let results: RunResults | null = null;
  try {
    if (row.results_json) results = JSON.parse(String(row.results_json)) as RunResults;
  } catch {
    results = null;
  }
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    targetId: row.target_id ? String(row.target_id) : null,
    scriptId: row.script_id ? String(row.script_id) : null,
    mode: row.mode as Run["mode"],
    status: row.status as Run["status"],
    exitCode: row.exit_code === null || row.exit_code === undefined ? null : Number(row.exit_code),
    timeLimit: String(row.time_limit),
    originUrl: String(row.origin_url),
    allowUrl: String(row.allow_url),
    specSnapshot: String(row.spec_snapshot ?? ""),
    tracePath: row.trace_path ? String(row.trace_path) : null,
    log: String(row.log ?? ""),
    summary: String(row.summary ?? ""),
    stateCount: Number(row.state_count ?? 0),
    parentRunId: row.parent_run_id ? String(row.parent_run_id) : null,
    liveUrl: String(row.live_url ?? ""),
    headers: jsonList(row.headers_json),
    cookies: jsonList<string>(row.cookies_json),
    headless: headlessFromStored(row.headless),
    userAgentMode: normalizeMode(row.user_agent_mode),
    userAgent: String(row.user_agent ?? ""),
    startedAt: row.started_at ? String(row.started_at) : null,
    finishedAt: row.finished_at ? String(row.finished_at) : null,
    createdAt: String(row.created_at),
    states,
    results,
    report,
  };
}

function mapViolation(row: Record<string, unknown>): Violation {
  return {
    id: String(row.id),
    runId: String(row.run_id),
    propertySlug: String(row.property_slug),
    stateIndex: Number(row.state_index),
    message: String(row.message),
    url: String(row.url ?? ""),
    screenshot: String(row.screenshot ?? ""),
  };
}

export function listProjects(): Project[] {
  const rows = database()
    .prepare(
      `SELECT p.*,
        (SELECT COUNT(*) FROM targets t WHERE t.project_id = p.id) AS target_count,
        (SELECT COUNT(*) FROM scripts s WHERE s.project_id = p.id) AS script_count,
        (SELECT COUNT(*) FROM runs r WHERE r.project_id = p.id) AS run_count
       FROM projects p
       ORDER BY p.created_at DESC`,
    )
    .all() as Record<string, unknown>[];
  return rows.map(mapProject);
}

export function getProject(id: string): Project | null {
  const row = database().prepare(`SELECT * FROM projects WHERE id = ?`).get(id) as
    | Record<string, unknown>
    | undefined;
  return row ? mapProject(row) : null;
}

export function createProject(input: { name: string; description: string }): Project {
  const row = {
    id: uid(),
    name: input.name,
    description: input.description,
    created_at: new Date().toISOString(),
  };
  database()
    .prepare(`INSERT INTO projects (id, name, description, created_at) VALUES (@id, @name, @description, @created_at)`)
    .run(row);
  return mapProject(row);
}

export function deleteProject(id: string): void {
  database().prepare(`DELETE FROM projects WHERE id = ?`).run(id);
}

export function listTargets(projectId: string): Target[] {
  const rows = database()
    .prepare(`SELECT * FROM targets WHERE project_id = ? ORDER BY created_at ASC`)
    .all(projectId) as Record<string, unknown>[];
  return rows.map(mapTarget);
}

export function getTarget(id: string): Target | null {
  const row = database().prepare(`SELECT * FROM targets WHERE id = ?`).get(id) as
    | Record<string, unknown>
    | undefined;
  return row ? mapTarget(row) : null;
}

export function createTarget(input: {
  projectId: string;
  name: string;
  originUrl: string;
  allowUrl: string;
}): Target {
  const row = {
    id: uid(),
    project_id: input.projectId,
    name: input.name,
    origin_url: input.originUrl,
    allow_url: input.allowUrl,
    created_at: new Date().toISOString(),
  };
  database()
    .prepare(
      `INSERT INTO targets (id, project_id, name, origin_url, allow_url, created_at)
       VALUES (@id, @project_id, @name, @origin_url, @allow_url, @created_at)`,
    )
    .run(row);
  return mapTarget(row);
}

export function updateTarget(
  projectId: string,
  id: string,
  patch: Partial<Scope> & { finalUrl?: string },
): Target | null {
  const current = getTarget(id);
  if (!current || current.projectId !== projectId) return null;
  database()
    .prepare(`UPDATE targets SET page_only = ?, allow_submit = ?, final_url = ? WHERE id = ?`)
    .run(
      (patch.pageOnly ?? current.pageOnly) ? 1 : 0,
      (patch.allowSubmit ?? current.allowSubmit) ? 1 : 0,
      patch.finalUrl ?? current.finalUrl,
      id,
    );
  return getTarget(id);
}

export function deleteTarget(projectId: string, id: string): void {
  database().prepare(`DELETE FROM targets WHERE project_id = ? AND id = ?`).run(projectId, id);
}

export function listScripts(projectId: string): Script[] {
  const rows = database()
    .prepare(`SELECT * FROM scripts WHERE project_id = ? ORDER BY updated_at DESC`)
    .all(projectId) as Record<string, unknown>[];
  return rows.map(mapScript);
}

export function getScript(id: string): Script | null {
  const row = database().prepare(`SELECT * FROM scripts WHERE id = ?`).get(id) as
    | Record<string, unknown>
    | undefined;
  return row ? mapScript(row) : null;
}

export function createScript(input: {
  projectId: string;
  title: string;
  intent: string;
  code: string;
  status: Script["status"];
  source: Script["source"];
}): Script {
  const now = new Date().toISOString();
  const row = {
    id: uid(),
    project_id: input.projectId,
    title: input.title,
    intent: input.intent,
    code: input.code,
    status: input.status,
    source: input.source,
    created_at: now,
    updated_at: now,
  };
  database()
    .prepare(
      `INSERT INTO scripts (id, project_id, title, intent, code, status, source, created_at, updated_at)
       VALUES (@id, @project_id, @title, @intent, @code, @status, @source, @created_at, @updated_at)`,
    )
    .run(row);
  return mapScript(row);
}

export function updateScript(
  projectId: string,
  id: string,
  patch: Partial<Pick<Script, "title" | "intent" | "code" | "status">>,
): Script | null {
  const current = getScript(id);
  if (!current || current.projectId !== projectId) return null;
  const next = {
    title: patch.title ?? current.title,
    intent: patch.intent ?? current.intent,
    code: patch.code ?? current.code,
    status: patch.status ?? current.status,
    updated_at: new Date().toISOString(),
    id,
  };
  database()
    .prepare(
      `UPDATE scripts SET title = @title, intent = @intent, code = @code, status = @status, updated_at = @updated_at WHERE id = @id`,
    )
    .run(next);
  return getScript(id);
}

export function deleteScript(projectId: string, id: string): void {
  database().prepare(`DELETE FROM scripts WHERE project_id = ? AND id = ?`).run(projectId, id);
}

export function listMessages(projectId: string): ChatMessage[] {
  const rows = database()
    .prepare(`SELECT * FROM messages WHERE project_id = ? ORDER BY created_at ASC`)
    .all(projectId) as Record<string, unknown>[];
  return rows.map(mapMessage);
}

export function recentMessages(projectId: string, limit: number): ChatMessage[] {
  const rows = database()
    .prepare(
      `SELECT * FROM messages WHERE project_id = ? ORDER BY created_at DESC LIMIT ?`,
    )
    .all(projectId, limit) as Record<string, unknown>[];
  return rows.map(mapMessage).reverse();
}

export function addMessage(input: {
  projectId: string;
  role: ChatMessage["role"];
  content: string;
  scriptId?: string | null;
  skills?: string[];
}): ChatMessage {
  const row = {
    id: uid(),
    project_id: input.projectId,
    role: input.role,
    content: input.content,
    script_id: input.scriptId ?? null,
    skills_json: JSON.stringify(input.skills ?? []),
    created_at: new Date().toISOString(),
  };
  database()
    .prepare(
      `INSERT INTO messages (id, project_id, role, content, script_id, skills_json, created_at)
       VALUES (@id, @project_id, @role, @content, @script_id, @skills_json, @created_at)`,
    )
    .run(row);
  return mapMessage(row);
}

export function updateProjectAccess(
  id: string,
  access: {
    headers: { name: string; value: string }[];
    cookies: string[];
    headless: boolean;
    userAgentMode: UserAgentMode;
    userAgent: string;
  },
): void {
  database()
    .prepare(
      `UPDATE projects SET headers_json = @headers_json, cookies_json = @cookies_json, headless = @headless,
        user_agent_mode = @user_agent_mode, user_agent = @user_agent WHERE id = @id`,
    )
    .run({
      id,
      headers_json: JSON.stringify(access.headers),
      cookies_json: JSON.stringify(access.cookies),
      headless: access.headless ? 1 : 0,
      user_agent_mode: access.userAgentMode,
      user_agent: access.userAgent,
    });
}

export function listSkillToggles(): Map<string, boolean> {
  const rows = database().prepare(`SELECT skill_id, enabled FROM skill_toggles`).all() as {
    skill_id: string;
    enabled: number;
  }[];
  return new Map(rows.map((row) => [row.skill_id, row.enabled !== 0]));
}

export function setSkillEnabled(skillId: string, enabled: boolean): void {
  database()
    .prepare(
      `INSERT INTO skill_toggles (skill_id, enabled) VALUES (?, ?)
       ON CONFLICT(skill_id) DO UPDATE SET enabled = excluded.enabled`,
    )
    .run(skillId, enabled ? 1 : 0);
}

export function listRuns(projectId: string): Run[] {
  const rows = database()
    .prepare(`SELECT * FROM runs WHERE project_id = ? ORDER BY created_at DESC`)
    .all(projectId) as Record<string, unknown>[];
  return rows.map(mapRun);
}

export function getRun(id: string): Run | null {
  const row = database().prepare(`SELECT * FROM runs WHERE id = ?`).get(id) as
    | Record<string, unknown>
    | undefined;
  return row ? mapRun(row) : null;
}

export function createRun(input: {
  projectId: string;
  targetId: string | null;
  scriptId: string | null;
  mode: Run["mode"];
  timeLimit: string;
  originUrl: string;
  allowUrl: string;
  specSnapshot: string;
  parentRunId: string | null;
  headers?: { name: string; value: string }[];
  cookies?: string[];
  headless?: boolean;
  userAgentMode?: UserAgentMode;
  userAgent?: string;
}): Run {
  const now = new Date().toISOString();
  const row = {
    id: uid(),
    project_id: input.projectId,
    target_id: input.targetId,
    script_id: input.scriptId,
    mode: input.mode,
    status: "running",
    exit_code: null,
    time_limit: input.timeLimit,
    origin_url: input.originUrl,
    allow_url: input.allowUrl,
    spec_snapshot: input.specSnapshot,
    trace_path: null,
    log: "",
    summary: "",
    state_count: 0,
    states_json: "[]",
    parent_run_id: input.parentRunId,
    live_url: "",
    headers_json: JSON.stringify(input.headers ?? []),
    cookies_json: JSON.stringify(input.cookies ?? []),
    headless: input.headless === false ? 0 : 1,
    user_agent_mode: input.userAgentMode === "bombadil" || input.userAgentMode === "custom" ? input.userAgentMode : "chrome",
    user_agent: input.userAgent ?? "",
    started_at: now,
    finished_at: null,
    created_at: now,
  };
  database()
    .prepare(
      `INSERT INTO runs (
        id, project_id, target_id, script_id, mode, status, exit_code, time_limit,
        origin_url, allow_url, spec_snapshot, trace_path, log, summary, state_count,
        states_json, parent_run_id, live_url, headers_json, cookies_json, headless, user_agent_mode, user_agent, started_at, finished_at, created_at
      ) VALUES (
        @id, @project_id, @target_id, @script_id, @mode, @status, @exit_code, @time_limit,
        @origin_url, @allow_url, @spec_snapshot, @trace_path, @log, @summary, @state_count,
        @states_json, @parent_run_id, @live_url, @headers_json, @cookies_json, @headless, @user_agent_mode, @user_agent, @started_at, @finished_at, @created_at
      )`,
    )
    .run(row);
  return mapRun(row);
}

const RUN_PATCH = new Set([
  "status",
  "exit_code",
  "trace_path",
  "log",
  "summary",
  "state_count",
  "states_json",
  "results_json",
  "report_json",
  "live_url",
  "finished_at",
]);

export function updateRun(id: string, patch: Record<string, string | number | null>): void {
  const keys = Object.keys(patch).filter((key) => RUN_PATCH.has(key));
  if (!keys.length) return;
  const assignments = keys.map((key) => `${key} = @${key}`).join(", ");
  database()
    .prepare(`UPDATE runs SET ${assignments} WHERE id = @id`)
    .run({ ...patch, id });
}

export function replaceViolations(
  runId: string,
  rows: { propertySlug: string; stateIndex: number; message: string; url: string; screenshot: string }[],
): void {
  const db = database();
  const insert = db.prepare(
    `INSERT INTO violations (id, run_id, property_slug, state_index, message, url, screenshot)
     VALUES (@id, @run_id, @property_slug, @state_index, @message, @url, @screenshot)`,
  );
  const tx = db.transaction(() => {
    db.prepare(`DELETE FROM violations WHERE run_id = ?`).run(runId);
    for (const row of rows) {
      insert.run({
        id: uid(),
        run_id: runId,
        property_slug: row.propertySlug,
        state_index: row.stateIndex,
        message: row.message,
        url: row.url,
        screenshot: row.screenshot,
      });
    }
  });
  tx();
}

const SETTING_FIELDS: [keyof LlmSettings, string][] = [
  ["provider", "llm_provider"],
  ["anthropicApiKey", "anthropic_api_key"],
  ["anthropicModel", "anthropic_model"],
  ["openaiApiKey", "openai_api_key"],
  ["openaiModel", "openai_model"],
  ["openaiBaseUrl", "openai_base_url"],
  ["compatibleBaseUrl", "compatible_base_url"],
  ["compatibleApiKey", "compatible_api_key"],
  ["compatibleModel", "compatible_model"],
];

export function readLlmSettings(): LlmSettings {
  const rows = database().prepare(`SELECT key, value FROM settings`).all() as { key: string; value: string }[];
  const map = new Map(rows.map((row) => [row.key, row.value]));
  const settings = emptySettings();
  for (const [field, key] of SETTING_FIELDS) {
    const value = map.get(key);
    if (value === undefined) continue;
    if (field === "provider" && !["", "local", "anthropic", "openai", "compatible"].includes(value)) continue;
    settings[field] = value as never;
  }
  return settings;
}

export function writeLlmSettings(settings: LlmSettings): void {
  const db = database();
  const upsert = db.prepare(
    `INSERT INTO settings (key, value) VALUES (@key, @value)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  );
  const tx = db.transaction(() => {
    for (const [field, key] of SETTING_FIELDS) {
      upsert.run({ key, value: settings[field] });
    }
  });
  tx();
}

export function listViolations(runId: string): Violation[] {
  const rows = database()
    .prepare(`SELECT * FROM violations WHERE run_id = ? ORDER BY state_index ASC`)
    .all(runId) as Record<string, unknown>[];
  return rows.map(mapViolation);
}

export function listRunMessages(runId: string): RunMessage[] {
  const rows = database().prepare(`SELECT * FROM run_messages WHERE run_id = ? ORDER BY rowid`).all(runId) as Record<string, unknown>[];
  return rows.map((row) => ({
    id: String(row.id),
    runId: String(row.run_id),
    role: row.role as RunMessage["role"],
    content: String(row.content),
    proposal: row.proposal_json ? (JSON.parse(String(row.proposal_json)) as RunMessage["proposal"]) : null,
    createdAt: String(row.created_at),
  }));
}

export function addRunMessage(input: Pick<RunMessage, "runId" | "role" | "content"> & { proposal?: RunMessage["proposal"] }): void {
  database()
    .prepare(`INSERT INTO run_messages (id, run_id, role, content, proposal_json, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(uid(), input.runId, input.role, input.content, input.proposal ? JSON.stringify(input.proposal) : "", new Date().toISOString());
}

type PlanContent = Omit<Plan, "id" | "status" | "answers" | "createdAt">;

function mapPlan(row: Record<string, unknown>): Plan {
  return {
    ...(JSON.parse(String(row.plan_json)) as PlanContent),
    id: String(row.id),
    status: row.status as PlanStatus,
    answers: row.answers_json ? (JSON.parse(String(row.answers_json)) as PlanAnswers) : null,
    createdAt: String(row.created_at),
  };
}

export function createPlan(content: PlanContent, facts: PageFacts): Plan {
  const id = uid();
  database()
    .prepare(`INSERT INTO plans (id, project_id, target_id, status, plan_json, facts_json, created_at) VALUES (?, ?, ?, 'open', ?, ?, ?)`)
    .run(id, content.projectId, content.targetId, JSON.stringify(content), JSON.stringify(facts), new Date().toISOString());
  return getPlan(id)!.plan;
}

/** A plan with what the inspection found when it was made. */
export function getPlan(id: string): { plan: Plan; facts: PageFacts } | null {
  const row = database().prepare(`SELECT * FROM plans WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
  return row ? { plan: mapPlan(row), facts: JSON.parse(String(row.facts_json)) as PageFacts } : null;
}

export function openPlan(projectId: string): Plan | null {
  const row = database()
    .prepare(`SELECT * FROM plans WHERE project_id = ? AND status = 'open' ORDER BY rowid DESC LIMIT 1`)
    .get(projectId) as Record<string, unknown> | undefined;
  return row ? mapPlan(row) : null;
}

export function updatePlan(id: string, patch: { status?: PlanStatus; answers?: PlanAnswers }): void {
  if (patch.status) database().prepare(`UPDATE plans SET status = ? WHERE id = ?`).run(patch.status, id);
  if (patch.answers) database().prepare(`UPDATE plans SET answers_json = ? WHERE id = ?`).run(JSON.stringify(patch.answers), id);
}
