# Plan: property-based website testing with Bombadil, driven by an Eve chat agent

## Status of the proof of concept (2026-12-14)

Bombadil in this tree is **0.8.1**. The first working slice is a Next.js app at the repo root (not `apps/web` yet) that runs on Linux without Docker.

Shipped:

- Projects, URLs, and one Bombadil spec per script, stored in SQLite via `better-sqlite3` (`data/app.db`). Drizzle is not wired up.
- A chat panel. It inspects the page in a Chrome the app starts (`CHROME_DEBUG_PORT`, default 9333), then writes a spec. Drafting follows the **Hegel skill** ([hegeldev/hegel-skill](https://github.com/hegeldev/hegel-skill)): ground each property in something observed, pin values when the page has no same-host link to another path, and include a reject check. The scripts are Bombadil, not `@hegeldev/hegel`. “heggel” in the original note is this Hegel skill. The library repo linked below is the engine; the skill is the agent guidance.
- If `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` is set, that model drafts the spec. Otherwise a local generator does, and the reply says so.
- Runs call `bombadil browser test --no-sandbox` (Bombadil starts Chrome). Headless is the default. The page shows the log and JPEG frames from that Chrome’s DevTools port. Results come from `bombadil trace --json --screenshots`. Reproduce uses `--reproduce` on the saved trace and the spec snapshot from that run, with the same headers, cookies, and headless choice.

Not shipped, on purpose, so the slice could actually run here:

- Eve. The plan’s scaffold wants Node >= 24. This environment is Node 22, and the product requirement allows a stub when no model key is configured.
- The Docker runner and agent-browser. Linux can run the binary directly. `test-external` against a Chrome we had already started failed immediately with `no actions available` on Chrome 157. A viewport of 1280×800 failed the same way; 1024×768 works.
- Per-property modules, the spec compiler, tags, shrink, fuzz, cookies/headers, approval gates, and Drizzle migrations. Editing a script overwrites it; each run stores the source it actually executed.

Also in this slice: a Settings page stores an Anthropic, OpenAI, or OpenAI-compatible key in SQLite (masked when read back; env vars remain the fallback). Finished runs can start `bombadil browser inspect --port 1073 --no-open` and embed that UI. `docker compose up --build` packages Node, Chrome, Bombadil, and Xvfb for Windows Docker Desktop; data stays in a named volume.

Follow-up on the same date: a Skills page vendors Bombadil’s `.agents/skills` (commit `79258b75`) and wires the enabled ones into drafting, failure explanations, and fuzz-shaped requests. Projects store extra headers and cookies (masked in the API and logs) and a Headless toggle. Headed runs use `--chrome-variant full` and, on Linux without a display, Xvfb. CloudFront or WAF challenge pages point at those access settings.

Later the same day: saving Headless unchecked stays unchecked. Projects default to a real Chrome User-Agent (`HeadlessChrome` replaced by `Chrome`), passed through Chrome’s `--user-agent` because Bombadil 0.8.1 has no flag for it. Bombadil still has no Windows binary, so headed mode in Docker stays on Xvfb.

The inspection Chrome profile moved out of the `bench-data` volume. A new container’s hostname no longer trips a stale `SingletonLock` left by the previous container. Stale Xvfb locks are cleared the same way.

Next: Eve or a kept-simple model loop on Node 24, then the property library and spec compiler from section 4, then shrink.

Date: 2026-11-23. Versions researched: Bombadil v0.8.0, Eve (beta, npm `eve`), agent-browser (Rust CLI, npm `agent-browser`, with a `@agent-browser/eve` extension). The proof of concept above uses Bombadil 0.8.1.

Heggel : It provides a core library, libhegel, that implements the property-based testing engine, and frontends that use that library to provide high quality and idiomatic property-based testing libraries for a variety of languages.
https://github.com/hegeldev/hegel 
https://github.com/hegeldev/hegel/tree/main/frontends/typescript
https://github.com/hegeldev/hegel/blob/main/AGENTS.md


Bombadil: Property-based testing for web and terminal UIs, autonomously exploring and validating correctness properties, finding harder bugs earlier.
https://antithesishq.github.io/bombadil/
https://github.com/antithesishq/bombadil

Eve: see below

Agent-browser: see below



## 1. What we are building

A local web app where you:

1. Create a **Project** (e.g. "Company website") and add one or more **Targets** (a URL plus
   exploration boundary, cookies/headers for login, viewport).
2. Chat with an agent: "Investigate https://example.com and propose properties."
   The agent browses the site (snapshot, click, read), then writes **property proposals**
   as Bombadil TypeScript, stored in SQLite with status `proposed`.
3. Review proposals as cards: accept, edit, reject. Accepted properties form the project's
   **property library**, reusable across runs and across targets of the same project.
4. Start a **Run** (test / fuzz / shrink / reproduce). The app compiles the accepted
   properties into a `specification.ts`, launches Bombadil against a Chrome you control,
   and streams the browser viewport live into the page while the log scrolls.
5. Inspect **Violations** with screenshots and state snapshots. The agent explains them,
   flags false positives, and suggests property fixes or a shrink run.

## 2. How the three tools fit together (verified from their docs)

### Bombadil (the test engine)

- Single Rust binary. The npm package `@antithesishq/bombadil` ships TypeScript **types only**
  plus a launcher that runs a bundled binary for `linux-x64`, `linux-arm64`, `darwin-arm64`.
  **There is no Windows binary**: on Windows the launcher exits with
  `bombadil: unsupported platform win32-x64`. Linux binary, Docker image
  (`antithesishq/bombadil:0.8.0`) and Nix flake are the supported routes.
- Specs are TypeScript modules. Every exported property / action generator is used:
  ```ts
  import { extract, always, now, next, eventually } from "@antithesishq/bombadil";
  export * from "@antithesishq/bombadil/browser/defaults"; // noUncaughtExceptions, noHttpErrorCodes, clicks, reload, ...
  const title = extract((state) => state.document.title || "");
  export const hasTitle = always(() => title.current !== "");
  ```
  Building blocks: `extract(state => json)` → `Cell<T>`; temporal operators `always`,
  `eventually`, `next`, `now`, with `.and/.or/.implies/.not()` and `.within(n, unit)`;
  `actions(() => [...])`, `weighted([...])`, `registerCustomAction(name, handler)`;
  relative imports and JSON/text fixture imports are allowed.
- **Attach to an external browser** (the key to live streaming):
  ```
  bombadil browser test-external --remote-debugger http://localhost:9222 --create-target \
    --time-limit 2m --output-path /traces/run-42.bin [--allow-url '*://*.example.com/*'] \
    [--cookie ...] [--header K=V] <ORIGIN> spec.ts
  ```
  Same options exist for `test`, `fuzz`, `shrink --trace <file> [--property name]`, and
  `--reproduce <trace>`. Exit codes: 0 ok, 1 error, **2 = violations found**.
- Results are a binary trace file with embedded screenshots. Machine-readable readout:
  `bombadil trace run-42.bin --json --screenshots ./shots` → one JSON object per state
  (index, metadata incl. action/URL/violations, screenshot file). `bombadil browser inspect`
  opens Bombadil's own web viewer; we can shell out to it as an "open in inspector" button.

### agent-browser (the agent's eyes during exploration)

- Rust CLI + daemon, controls Chrome over CDP. Attaches to an existing Chrome with
  `agent-browser --cdp 9222 --pin-tab --session explore <cmd>`; `--json` output for scripts.
  `snapshot -i` returns an accessibility tree with refs (`@e12`) that `click`, `fill`, `find`
  use. Also `read`, `screenshot`, `console`, `errors`, `network`, `vitals`, `react tree`.
- It has a built-in WebSocket viewport stream (`AGENT_BROWSER_STREAM_PORT`, frames as
  base64 JPEG + input injection). Its upgrade check requires the viewer page and the socket
  to share a `localhost:<port>` authority, so a Next.js page on :3000 cannot connect directly;
  server-side clients without an `Origin` header are allowed. It also only streams *its own
  session's tab*, not the tab Bombadil creates. Decision below.
- `@agent-browser/eve` exists and mounts all commands as Eve tools, but runs them inside
  Eve's sandbox with its own browser, which defeats the "watch one shared Chrome" goal.
  We write our own thin Eve tools instead (6 to 8 commands) that call the runner.

### Eve (chat agent + UI)

- Scaffold: `npx eve@latest init <name>` (Node >= 24; you have v24.15.0). Layout:
  `agent/instructions.md`, `agent/tools/*.ts` (file name = tool name), `agent/agent.ts`,
  optional Next.js app beside it with `eve/next` in `next.config.ts` so `/eve/v1/*` is served
  on the same origin. `eve add channel/web` generates a Next.js chat frontend.
- Tools: `defineTool({ description, inputSchema: z.object(...), execute(input, ctx) })` from
  `eve/tools`; `execute` may be an async generator to yield progress. Long jobs use
  `defineWorkflowTool` with `task(input, ctx)`, which returns a receipt immediately and
  delivers the result later. Approval gates via `eve/tools/approval` (`always()`, `once()`).
- React: `useEveAgent()` from `eve/react` gives `messages` (with `parts`: text, tool,
  interaction), `send`, `cancel`, `newSession`. Tool parts let us render property proposals
  and run status as custom components inside the chat.
- Local persistence of agent sessions: `.eve/.workflow-data`. Our domain data lives in our
  own SQLite file, not in Eve's store.
- Eve is beta; pin the version and expect to adjust imports at scaffold time.

## 3. Architecture

```
Windows host                                   Docker (Linux)  ── "runner" container
┌──────────────────────────────────────┐        ┌────────────────────────────────────────┐
│ Next.js app (apps/web)               │  HTTP  │ runner service (Node, Hono)  :4100     │
│  - projects / targets / properties   │◄──────►│  POST /runs, SSE /runs/:id/events      │
│  - run page: log + live viewport     │  WS    │  WS  /screencast?target=…  (CDP relay) │
│  - Eve chat (useEveAgent)            │◄──────►│  POST /explore  (agent-browser passthru)│
│                                      │        │  GET  /traces/:id/states, /shots/:n     │
│ Eve agent (agent/)                   │        ├────────────────────────────────────────┤
│  - tools call runner over HTTP       │        │ Chrome for Testing  --headless=new     │
│                                      │        │   --remote-debugging-port=9222         │
│ SQLite (data/app.db, Drizzle)        │        │ bombadil (linux-x64)  ◄─ test-external │
│ specs/<project>/<run>/… (generated)  │  bind  │ agent-browser --cdp 9222 --pin-tab      │
│ traces/ (bind-mounted into runner)   │◄──────►│ /work/specs, /work/traces (mounts)      │
└──────────────────────────────────────┘        └────────────────────────────────────────┘
```

Decisions and why:

- **Bombadil, Chrome and agent-browser live in one Linux container** (`runner/`). This is
  forced by "no Windows binary" and it also satisfies "don't mix resources with other
  folders": every third-party binary is installed in the image, nothing on the host.
  Alternative: a WSL2 Ubuntu distro running the same `runner/` code natively. Same code,
  different launcher. Docker Desktop is already installed (28.2.2); no Ubuntu distro is.
- **One shared Chrome** started by the runner. Bombadil attaches with `test-external
  --remote-debugger http://localhost:9222 --create-target`; agent-browser attaches with
  `--cdp 9222 --pin-tab`. Both tools see the same browser, so one viewer works for both.
- **Our own CDP screencast relay** instead of agent-browser's stream server. The runner
  opens `Page.startScreencast` on a chosen target (Bombadil's tab during a run, the explore
  session's tab during investigation) and re-broadcasts JPEG frames over its own WebSocket,
  which the Next.js page can reach without the origin restriction. Roughly 100 lines with
  `chrome-remote-interface`; we copy agent-browser's frame message shape so a future swap is
  easy. Input injection (clicking into the live view) is optional and comes later.
- **Runner exposes a small HTTP API** rather than the app calling `docker exec`. Keeps the
  Next.js side platform-neutral and the runner replaceable (Docker now, WSL2 or a remote VM
  later).
- **Properties are stored as TypeScript source in SQLite**, one module per property, with
  the natural-language intent and the extractors it needs. The spec compiler writes
  `specs/<project>/<run-id>/properties/<slug>.ts` plus an `index.ts` that re-exports the
  accepted ones and (optionally) `export * from ".../browser/defaults"`. One file per property
  avoids identifier collisions and lets a violation point at a file.

## 4. Data model (SQLite via Drizzle + better-sqlite3)

| Table | Key columns |
|---|---|
| `projects` | id, name, description, created_at |
| `targets` | id, project_id, name, origin_url, allow_url_patterns (json), headers (json), cookies (json), viewport_w/h, include_defaults (bool) |
| `properties` | id, project_id, slug, title, kind (`invariant` / `guarantee` / `transition` / `action` / `custom-action`), intent (NL text), code (TS module body), status (`proposed` / `accepted` / `rejected` / `disabled`), version, parent_id (for edits), source (`agent` / `user`), created_from_session_id |
| `property_tags` | property_id, tag (e.g. `forms`, `navigation`, `a11y`) |
| `runs` | id, project_id, target_id, mode (`test` / `fuzz` / `shrink` / `reproduce`), options (json), spec_dir, spec_hash, status (`queued` / `running` / `done` / `failed` / `cancelled`), exit_code, trace_path, started_at, finished_at, state_count |
| `run_properties` | run_id, property_id, property_version (what exactly was tested) |
| `violations` | id, run_id, property_slug, state_index, message, screenshot_path, triage (`open` / `bug` / `false-positive` / `fixed`), note |
| `chat_links` | eve_session_id, project_id (which project a chat belongs to) |

Reuse story: properties belong to a project, not to a run. A new run against any target of
the project picks all `accepted` properties (optionally filtered by tag). Editing a property
creates a new version so old runs still reference exactly what was tested.

## 5. Agent design

`agent/instructions.md` teaches the agent Bombadil's spec language (the manual's
"Language features" and the default properties/actions list, condensed) and the workflow:

1. Investigate: `browser_open`, `browser_snapshot`, `browser_read`, `browser_click`,
   `browser_fill`, `browser_screenshot`, `browser_console` (thin wrappers over
   `agent-browser --json` in the runner, pinned to an `explore` session).
2. Propose: `propose_properties({ projectId, properties: [{ title, kind, intent, code, tags }] })`
   inserts rows with status `proposed`. Before inserting, the tool type-checks each module
   with `tsc --noEmit` against `@antithesishq/bombadil` types and returns errors to the model
   so it can fix them.
3. Run: `start_run({ projectId, targetId, mode, timeLimit, propertyIds? })` is a
   `defineWorkflowTool` task: compiles the spec, calls the runner, returns a receipt; the
   result (exit code, violation summary) arrives when Bombadil finishes. The chat UI renders
   the tool part as a "Run #42: running, 00:48" card linking to the live run page.
4. Analyze: `get_run_results({ runId })` returns violations with the state's action, URL and
   a screenshot reference; the agent explains, proposes `shrink_run` or property edits
   (`update_property` creates a new version).

Guard rails: `start_run` and `shrink_run` use `approval: once()` so a run never starts
without a click. Exploration tools get `allowedDomains` from the target so the agent stays
on the site under test.

## 6. Repository layout

```
apps/web/            Next.js app (UI + Eve route via eve/next)
agent/               Eve agent: instructions.md, agent.ts, tools/, lib/
packages/db/         Drizzle schema, migrations, query helpers (shared by app and agent)
packages/spec/       spec compiler + tsc validation + Bombadil prompt snippets
runner/              Dockerfile, runner service (Hono + chrome-remote-interface), entrypoint
data/                app.db (gitignored)
specs/               generated spec dirs per run (gitignored, mounted read-only into runner)
traces/              Bombadil trace files + extracted screenshots (gitignored, mounted)
docs/                this plan, ADRs
docker-compose.yml   runner service, ports 4100 (API/WS) and 9222 (CDP, loopback only)
```

Runner image: `node:24-bookworm-slim` + Chrome for Testing (via
`npx @puppeteer/browsers install chrome@stable`, plus `chrome-headless-shell` for faster
fuzzing with `--chrome-variant headless-shell`) + `@antithesishq/bombadil` + `agent-browser`
+ `ffmpeg` (optional, for recordings). The entrypoint starts Chrome
(`--headless=new --remote-debugging-port=9222 --remote-debugging-address=0.0.0.0 --no-sandbox`)
and the runner service.

## 7. Milestones

**M0: prove the risky integration (1 to 2 days)**
- `runner/` container boots Chrome, Bombadil and agent-browser; `curl :4100/health` lists versions.
- Runner can start `bombadil browser test-external` against `https://en.wikipedia.org` with
  the default spec, stream the log over SSE, write a trace, and `bombadil trace --json` it.
- Next.js page with a `<canvas>` that shows the CDP screencast relay while the run is going.
- Exit criterion: watch Wikipedia being fuzzed live from the browser on Windows.

**M1: projects, targets, runs (2 to 3 days)**
- SQLite schema + Drizzle migrations; CRUD pages for projects and targets.
- Run page: options form, live log + viewport, then a results view listing states, actions,
  violations and screenshots; "open in Bombadil inspector" button; download trace.
- Reproduce and shrink from a finished run.

**M2: the agent and the property library (3 to 5 days)**
- `npx eve@latest init` into the repo, `eve add channel/web`, wire `eve/next`.
- Exploration tools over the runner; `propose_properties` with tsc validation.
- Property cards in chat and on a Properties page: accept / edit (Monaco editor with
  Bombadil types) / reject / tag; spec compiler picks accepted properties for runs.
- `start_run` as a workflow task with approval; results summarised back into chat.

**M3: iteration loop (2 to 3 days)**
- Violation triage (bug / false positive) and agent-assisted property fixes with versioning.
- Property reuse across targets; copy properties between projects.
- Export `specification.ts` + a ready `bombadil-action` GitHub workflow snippet for CI.

**M4: polish (ongoing)**
- Fuzz campaigns with `--swarm`, scheduled runs, viewport presets, auth recipes
  (cookie import, login as a custom action), input injection into the live view,
  multiple runner workers in parallel.

## 8. Risks and open questions

- **Windows**: everything Bombadil-related must run in Linux. Docker is the default; if the
  Docker Desktop WSL2 backend is awkward (file watching, volume speed), install an Ubuntu
  WSL2 distro and run the runner there instead. Same code either way.
- **Eve is beta**: tool and React APIs may shift between versions. Pin `eve` and keep our
  domain logic in `packages/*` so the agent layer stays thin.
- **Model access for Eve**: needs an Anthropic API key, a Vercel AI Gateway key, or a
  ChatGPT subscription. Anthropic key is the simplest for local use.
- **Bombadil shrink is experimental** in 0.8; treat shrink output as best-effort.
- **Chrome in Docker**: `--remote-debugging-address=0.0.0.0` plus publishing 9222 only on
  127.0.0.1; Chrome validates the `Host` header, and `localhost` passes.
- **Property quality**: the agent will write plausible-but-wrong extractors. The tsc check
  catches type errors; a 15-second "smoke run" of a new property before accepting it catches
  properties that fail on state one. Build that into `propose_properties` if cheap enough.
- **Spec resolution at runtime**: Bombadil resolves `@antithesishq/bombadil/*` imports itself;
  the npm package is types-only, so the runner needs the spec files but no `node_modules`.
  Verify in M0.

## 9. First commands (M0 kickoff)

```powershell
# Windows host
npx eve@latest init . --skip-git        # verify flags at run time; Eve is beta
npm i -D drizzle-orm better-sqlite3 drizzle-kit @antithesishq/bombadil   # types for the editor and tsc

# runner (built by compose)
docker compose up --build runner
curl http://localhost:4100/health
```

Sources: Bombadil manual v0.8.0 (antithesishq.github.io/bombadil/browser/bombadil-manual.txt),
npm `@antithesishq/bombadil@0.8.0` launcher, agent-browser docs (`docs/content/docs/*.mdx`:
cdp-mode, streaming, eve, react), Eve docs (eve.dev/docs: getting-started, tools,
guides/frontend, concepts/project-structure, concepts/execution-model-and-durability).
