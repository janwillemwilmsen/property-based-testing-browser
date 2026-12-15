import assert from "node:assert/strict";
import Database from "better-sqlite3";
import test from "node:test";
import { browserTestArgs, headlessFromStored, normalizeAccess } from "../lib/access.ts";

test("saving headless false persists, survives a reload, and the next run omits --headless", () => {
  const current = {
    headers: [] as { name: string; value: string }[],
    cookies: [] as string[],
    headless: true,
    userAgentMode: "chrome" as const,
    userAgent: "",
  };
  const saved = normalizeAccess({ headers: [], cookies: [], headless: false, userAgentMode: "chrome", userAgent: "" }, current);
  assert.equal(saved.headless, false);

  const db = new Database(":memory:");
  db.exec(`CREATE TABLE projects (
    id TEXT PRIMARY KEY,
    headless INTEGER NOT NULL DEFAULT 1,
    headers_json TEXT NOT NULL DEFAULT '[]',
    cookies_json TEXT NOT NULL DEFAULT '[]',
    user_agent_mode TEXT NOT NULL DEFAULT 'chrome',
    user_agent TEXT NOT NULL DEFAULT ''
  )`);
  db.prepare(`INSERT INTO projects (id) VALUES ('p')`).run();
  db.prepare(`UPDATE projects SET headless = ?, user_agent_mode = ?, user_agent = ? WHERE id = ?`).run(
    saved.headless ? 1 : 0,
    saved.userAgentMode,
    saved.userAgent,
    "p",
  );
  const reloaded = db.prepare(`SELECT headless, user_agent_mode, user_agent FROM projects WHERE id = ?`).get("p") as {
    headless: number;
    user_agent_mode: string;
    user_agent: string;
  };
  const headless = headlessFromStored(reloaded.headless);
  assert.equal(headless, false);
  assert.equal(reloaded.user_agent_mode, "chrome");

  const run = browserTestArgs({
    originUrl: "https://example.com/",
    allowUrl: "*://example.com/*",
    specPath: "/tmp/spec.ts",
    outputPath: "/tmp/trace.bin",
    timeLimit: "12s",
    reproduceFrom: null,
    access: { ...saved, headless },
  });
  assert.equal(run.args.includes("--headless"), false);
  assert.ok(run.args.includes("--chrome-variant"));

  const again = db.prepare(`SELECT headless FROM projects WHERE id = ?`).get("p") as { headless: number };
  assert.equal(headlessFromStored(again.headless), false);
});
