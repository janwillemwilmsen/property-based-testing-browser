# Bench

A local workbench for property-based testing of websites with [Bombadil](https://antithesishq.github.io/bombadil/) (Antithesis). Run it on Linux directly, or on Windows with Docker Desktop.

You create a project, save one or more URLs, and chat with an agent about them. The agent opens the page, then drafts a Bombadil spec using the judgment in the [Hegel skill](https://github.com/hegeldev/hegel-skill) (see below). You edit the spec, run it, watch Chrome while Bombadil explores, read the trace, and reproduce a finished run from that trace.

## Hegel, not “heggel”

The note in `docs/PLAN.md` and the owner’s “heggel skill” both point at Hegel. Two different things share that name:

- **[hegeldev/hegel](https://github.com/hegeldev/hegel)** is the property-based testing engine (`libhegel`) and its language frontends, including `@hegeldev/hegel` for TypeScript.
- **[hegeldev/hegel-skill](https://github.com/hegeldev/hegel-skill)** is the agent skill named `hegel`. It tells an agent how to choose properties: ground each one in evidence, pin values instead of only checking shape, cover both what must happen and what must not, and keep one property per test.

This app uses the **skill** as the drafting rules. The scripts it writes are **Bombadil** specs, not `@hegeldev/hegel` tests. Bombadil is what actually drives the browser.

## Requirements

On Linux, without Docker:

- Linux x86_64 (Bombadil 0.8.1 publishes `linux-x64` and `linux-arm64` binaries, and no Windows binary)
- Node.js 22 or newer
- Google Chrome or Chromium. The app looks for `google-chrome-stable`, `google-chrome`, or `chromium`, or you set `CHROME` to the binary.
- Build tools for `better-sqlite3` (`python3`, `make`, `g++`) if a prebuilt binary is not available

On Windows, use Docker Desktop. You do not install Node, Chrome, or Bombadil on the host. See [Windows](#windows-docker-desktop) below.

## Run

```bash
npm install
npm test
npm run dev
```

Open http://127.0.0.1:3000 . The dev and start scripts bind to loopback on purpose: the server fetches and browses whatever URL you add, and it launches Chrome on this machine.

`npm run build && npm start` serves the production build the same way.

A hand-written spec for essent.nl still lives at `specs/essent.ts`. It is not loaded by the app. `npm run typecheck:specs` typechecks that folder against Bombadil’s types.

## Environment

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `ANTHROPIC_API_KEY` | no | | Fallback Anthropic key when Settings has not saved one. |
| `ANTHROPIC_MODEL` | no | `claude-sonnet-4-5` | Fallback model id. |
| `ANTHROPIC_BASE_URL` | no | `https://api.anthropic.com/v1/messages` | Anthropic endpoint. |
| `OPENAI_API_KEY` | no | | Fallback OpenAI key when Settings has not saved one and Anthropic is not selected. |
| `OPENAI_MODEL` | no | `gpt-4o-mini` | Fallback model id. |
| `OPENAI_BASE_URL` | no | `https://api.openai.com/v1` | Fallback OpenAI base URL. |
| `CHROME` | no | first Chrome/Chromium binary found | Browser Bombadil launches, and the browser used to inspect a page before drafting. |
| `CHROME_DEBUG_PORT` | no | `9333` | DevTools port for the inspection Chrome. Bombadil’s own Chrome uses a port it chooses; the app attaches to that for the live view. |
| `BOMBADIL_INSPECT_PORT` | no | `1073` | Port for `bombadil browser inspect`. The run page embeds `http://<the-page-host>:<port>/`. |
| `BENCH_XVFB_DISPLAY` | no | `:99` | X display the app starts for headed Chrome when no display is trusted. |
| `BENCH_TRUST_DISPLAY` | no | unset | Set to `1` to use the existing `DISPLAY` instead of starting Xvfb. |

Settings (the page linked from the header) is the place to pick the active provider and paste a key. Keys are stored in `data/app.db`. The browser only ever receives a masked hint (`••••` plus the last four characters, and only when the key is at least 8 characters). An empty key field on save keeps the stored key. Environment variables are used when that provider has no saved key. Choosing “Local generator” ignores the environment and drafts without a model.

An OpenAI-compatible row takes a base URL ending in `/v1`, a model name, and an optional key. That covers OpenRouter, Groq, and Ollama (`http://127.0.0.1:11434/v1`, or `http://host.docker.internal:11434/v1` from the container).

With nothing configured, the chat still inspects the page and saves a spec from the local Hegel-guided generator. The reply says so.

## What this proof of concept does

- Projects, saved URLs, and Bombadil specs in SQLite (`data/app.db`, gitignored).
- Chat that inspects the page in Chrome (or with a plain HTTP fetch if Chrome is busy) and saves a spec you can edit, accept, or reject.
- Each saved URL has two settings. **This page only** (on by default) skips every link and limits Bombadil to that exact page with `--allow-url`. **Allow form submits** (off by default) decides whether a run clicks submit buttons and presses Enter. `lib/scope.ts` applies them when a run starts, to every script, so they hold whatever the model wrote. It removes `export *` from Bombadil’s defaults and adds a filtered version of the default actions. URLs and scripts that were saved earlier get the same treatment. A script that defines its own `Click` actions keeps those, and the app then adds no actions. A button that navigates or sends data from its own script cannot be recognised as a link or a submit. Bombadil returns to the page after such a navigation.
- Page inspection lists every field (label, type, selector, required, maximum length, options) but not what is filled in, so the model can write properties about the form. It also clicks up to five buttons, one at a time, to find fields in dialogs and later steps. It skips links, submit buttons and buttons that sound like they buy, send, delete or sign out, and the reply names the buttons that showed something.
- When you ask for one part of a page, the script starts with a `// focus: [...]` line with labels, button texts or selectors. The run then only clicks and types in the form around them and in dialogs that block the page. Menus, search and chat are left alone. Edit or remove the line to change that. The property `focusIsOnThePage` fails when nothing on the page matches it.
- With **Ask me first if something is unclear** on, the app looks at the page and lets the model decide whether your request is clear: which part to test, what to leave alone, and what counts as wrong. If not, a window asks at most five questions, with answers taken from the page. A clear request goes straight on. In the same window you can tick buttons that must never be clicked, allow form submits, and give what not to test, known error messages, IDs or selectors, and values. **Add details** opens it for any request. The app itself enforces the buttons and the submits, while exploring and in every run; the rest goes to the model. Open questions are kept until you answer or discard them. Without a model, the app asks general questions from what it found on the page.
- A button that your message says not to click (“do not click …”) is left alone from the first look at the page. That works on the exact text of the button, in a handful of languages.
- With **Explore the page first and try the script** on, the model works in four stages. It tries up to 30 steps on the page in at most 10 model calls (`lib/explore.ts`), and sees what each one changes: values, field states, messages, dialogs. It writes the script from that. The app runs the script for 45 seconds. The model judges every failure, corrects the script once, and the app runs it again. The reply says what failed, how the model judged it, what was never tested, and which checks the correction removed. The same limits hold while exploring: no links on “This page only”, no submits unless allowed, and never a button that sounds like it buys, sends, deletes or accepts. **Stop** ends it at any moment.
- A script can have a line `// avoid: ["Button text"]`. The run never clicks those buttons. It is meant for buttons that send something from their own script, which the app cannot recognise as a submit.
- The result of a run lists every check once: failed, passed with the number of steps in which it was tested, or never tested. For that, a check `x` can have a companion `export const x_tested = always(() => !situation())`. Bombadil reports it in every state where the situation of `x` is there; the app counts those reports and hides them. Without a companion, a check that did not fail is shown as “did not fail, may never have been tested”. The result also lists the buttons and links that the run skipped because of the settings on the URL.
- The results of a run are written for people. Each failed check becomes a card: what happened, what was expected, why it matters, how to see it yourself, and whether it is probably a problem on the page or a mistake in the check. The model writes that once per run from the steps, the values and up to two screenshots, and the app keeps it. **Explain again** asks for a new one. Nothing is sent when no check failed. Without a model, the app puts the cards together from the data. Names of checks and raw values are under **Show details**.
- A script can describe its checks with lines such as `// about: {"check":"emailNeedsAt","title":"A mail address needs an @","expected":"…","why":"…"}`. The model writes them, and you can edit them. Without such a line the app uses the name of the check and the comment above it.
- **Ask about these results** on the page of a run answers questions such as “Is this a real problem?”, “What was not tested?” or “Write a bug report”. The model gets the steps, values, script and screenshots of that run, and can look closer at certain steps before it answers. Steps in an answer are links. The conversation is kept with the run. When the script should change, the answer has a proposal that you can edit. It makes a new version of the script, with what the run showed, and tries it once. The old script stays.
- Every step of a run can be opened, with the action in plain words, the messages on the page, the screenshot and the values that changed.
- Model answers are streamed. A request stops after three minutes of silence, not after a fixed minute. An overloaded or rate-limited model is tried three times, and the reply says which of these it was.
- A run starts `bombadil browser test --no-sandbox` against the saved URL and the saved spec. Headless is the default (`--headless`). Uncheck Headless to omit that flag and pass `--chrome-variant full`. The log streams into the page. While the run is going, the app polls Chrome’s DevTools port and shows JPEG frames. Live view works in both modes.
- Extra HTTP headers (`Name=value`) and cookies (`name=value` or a full `Set-Cookie` line) are stored per project and passed as `--header` and `--cookie`, including on reproduce. Page inspection sends the same values, both through Chrome DevTools and through the fetch fallback. Secret-looking header values and every cookie are masked in the UI and in the logged command.
- Each project has a User-Agent preset: real Chrome for this install (the default), Bombadil’s own Chrome string, or a custom string. Bombadil 0.8.1 has no user-agent flag, so the app passes Chrome’s `--user-agent` through `scripts/chrome-wrapper.sh` for both headless and headed runs. That changes `navigator.userAgent` as well as the HTTP header. The run log prints the effective string. Accept-Language stays `en-US,en;q=0.9`. `sec-ch-ua` already names Google Chrome in both modes; a custom string does not rewrite those client hints.
- After the run, `bombadil trace --json` fills in states, screenshots, and violations. Exit code 2 is “violations found”, not a crash.
- Reproduce reruns Bombadil with `--reproduce` on that trace and the same spec snapshot, including the headers, cookies, and headless choice from that run.
- A Skills page lists the vendored Bombadil skills. Each reply names the skills that were added to the prompt. The local generator still writes a spec when no model is configured, and says the skill files were not sent to a model.
- **Bombadil Inspect** (`bombadil browser inspect --port 1073 --no-open <trace>`) can be started from a finished run. The page embeds that UI and lists the trace steps beside it. Stop Inspect from the same button. It also has “Open in a new tab”.

## What it does not do yet

The longer design is in `docs/PLAN.md`. Not in this slice:

- Eve as the chat runtime (it wants Node 24). The chat calls Anthropic, OpenAI, or an OpenAI-compatible endpoint, or the local generator.
- A separate runner container. Docker here packages the whole app, Chrome, and Bombadil together.
- Drizzle. The schema is applied with `better-sqlite3`.
- One module per property, tags, shrink, a separate fuzz runner, or typing into the live view. The fuzzing skill is prompt guidance when a message asks for a longer search.
- Attaching Bombadil to a Chrome the app already started (`test-external`). On Chrome 157 that returned `no actions available` immediately. Bombadil launches Chrome itself, which works. A viewport of 1280×800 also returned `no actions available` here; runs use 1024×768.
- Guaranteed replay. Bombadil’s `--reproduce` is best-effort and can diverge. Shrink is not wired up.

Do not expose this server beyond your own machine. The settings page will call whatever base URL you save, and runs browse the URLs you add.

## Skills

The Skills page is linked from the header, next to Settings. It lists five skills vendored from [Bombadil `.agents/skills`](https://github.com/antithesishq/bombadil/tree/79258b750bd826287411b158261ecaea2f01ae1a/.agents/skills) at commit `79258b750bd826287411b158261ecaea2f01ae1a`:

- `writing-bombadil-specifications` and `hegel` are appended when the chat drafts a spec.
- `investigating-bombadil-failures` is appended when you ask a question about a run.
- `fuzzing-with-bombadil` is appended when the message asks for a fuzz or a longer search.
- `hegel-review` is off by default and is appended only when it is enabled and the message is a review.

Each card shows the name, the description from `SKILL.md` frontmatter, the source commit, and an enabled toggle. The toggles are stored in `data/app.db`. Buttons on the card open `SKILL.md` and the reference files. The prompt loads `SKILL.md` and pulls a reference file in only when that skill is the one being used, so the request stays smaller than the whole tree.

The three Bombadil stubs point at `bombadil skill show …`, which 0.8.1 does not ship. The real guides from `lib/bombadil-cli/src/skills/` are copied into each skill’s `references/` directory. Source URLs and commits are in `skills/bombadil/SOURCES.json`.

[hegeldev/hegel-skill](https://github.com/hegeldev/hegel-skill) at `88dc42e0751539d8c68208a8210f70f34f3e275d` was compared with Bombadil’s `hegel` skill. `SKILL.md` and `techniques/` are the same files. Bombadil’s copy also has `LICENSE`. Nothing extra was vendored from the Hegel repo.

Refresh from GitHub downloads the current `main` tree into `data/skills-refresh/<sha>/` and lists added or changed files. It does not overwrite `skills/bombadil/`.

When a skill is disabled, the prompt keeps a one-line fallback instead of the file. The hand-written Hegel checklist is no longer pasted in full.

## Headers, cookies, and WAF blocks

Project settings has an Access section: any number of headers (`Name=value`, up to 20) and cookies (`name=value` or a `Set-Cookie` line, up to 20), plus the Headless checkbox. Save them before a run. A blank secret field on save keeps the stored value.

The best fix for a CloudFront or WAF block is a rule from the site owner that allows a secret header. The second option is an `aws-waf-token` cookie copied from a real browser. That cookie expires. If inspection or a run comes back as a CloudFront 403 or a challenge page, the message includes the User-Agent, headers, and cookies that were sent. Header and cookie values are masked.

Headless Chrome puts `HeadlessChrome/<major>.0.0.0` in both the HTTP header and `navigator.userAgent`. Headed Chrome uses `Chrome/` in that same spot. On Chrome 157, those strings were `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/157.0.0.0 Safari/537.36` and the same line with `Chrome/157.0.0.0`. The fetch fallback used to send `Bench/0.1 (Bombadil property workbench)`. New and existing projects default to the real Chrome string, with `HeadlessChrome` replaced by `Chrome`. The inspection browser is headless; the preset is applied with `Network.setUserAgentOverride` so `navigator.userAgent` matches. Bombadil default leaves each browser’s own string in place.

## Headed Chrome

Headless stays on unless you uncheck it for the project or for that run. Headed runs do not pass `--headless`. They pass `--chrome-variant full`.

On Linux with no display, the app starts Xvfb (`Xvfb :99 -screen 0 1280x1024x24`) and sets `DISPLAY` for that Bombadil process. Install `xvfb` on the host (`apt install xvfb`). The Docker image already includes it. `BENCH_TRUST_DISPLAY=1` uses your current `DISPLAY` instead. `BENCH_XVFB_DISPLAY` picks a different screen number.

Bombadil waits until Chrome prints `DevTools listening on …` on stderr. Headed Chrome on Xvfb does not print that line unless it uses the X11 ozone platform and skips the first-run dialog. `scripts/chrome-wrapper.sh` is the `CHROME` binary for every run. It execs the real Chrome, adds `--user-agent` when a preset asks for one, and on Linux headed runs adds `--ozone-platform=x11`, `--disable-gpu`, `--no-first-run`, and `--no-default-browser-check`. Xvfb is started only on Linux. Live view and Inspect use the same DevTools port and the saved trace, in both modes.

In Docker, headed Chrome draws on Xvfb inside the container. No window appears on the Windows desktop. Use the live view on the run page.

## Windows (Docker Desktop)

`@antithesishq/bombadil` 0.8.1 ships `linux-x64`, `linux-arm64`, and `darwin-arm64` only. The launcher exits with `bombadil: unsupported platform win32-x64` on Windows. There is no native `npm install` / `npm run dev` path that can open a real Chrome window on the Windows desktop, including with Node 24. Docker Desktop runs the Linux image, including Node, Google Chrome, Bombadil, and Xvfb.

1. Install [Docker Desktop](https://docs.docker.com/desktop/setup/install/windows-install/) and turn on the WSL2 backend. Start Docker Desktop and wait until it says it is running.
2. Clone the repo. Prefer cloning inside WSL (`~/src/...`) so Git keeps LF line endings. If you clone with Git for Windows, this repo’s `.gitattributes` forces LF for text files. If a build fails with a script error that mentions `^M` or `/bin/sh`, run `git config core.autocrlf input`, delete the checkout, and clone again.
3. The image is `linux/amd64` because the Chrome package used here is the amd64 `.deb`, and that matches Bombadil’s `linux-x64` binary. On a Windows ARM machine, Docker Desktop runs that image through emulation. You do not need a separate arm64 build.

From PowerShell, Command Prompt, or a WSL shell, in the repo directory:

```bash
docker compose up --build
```

Then open http://localhost:3000 .

- The app listens on `0.0.0.0:3000` inside the container. Docker Desktop publishes it as `localhost:3000` on Windows.
- Bombadil Inspect listens on `0.0.0.0:1073` inside the container and is published as `localhost:1073`. The run page embeds that address. If the frame is empty, use “Open in a new tab”.
- The database, saved keys, specs, traces, and skill toggles live in the `bench-data` volume, mounted at `/app/data`. The vendored skills are in the image under `/app/skills`. A GitHub refresh writes into the volume at `/app/data/skills-refresh`.
- The inspection Chrome profile is a throwaway directory under the container’s `/tmp` (`bench-chrome-profile`), not in the volume. A recreated container used to keep `SingletonLock` from the previous hostname and Chrome exited with code 21. On startup, and again before launch, the app removes that lock when it names another host, a dead PID, or a Chrome this process did not start. If Chrome still exits 21, the app clears the lock and retries once. Bombadil’s own Chrome profile is a temporary directory it deletes when the run ends. A stale Xvfb lock such as `/tmp/.X99-lock` is removed on startup when the recorded PID is not running.
- Headed Chrome does not open a window on the Windows desktop. The image includes Xvfb, and the app starts it when Headless is off. Watch the browser in the live view. The checkbox in project settings says the same thing.

Stop the app with `Ctrl+C`, then:

```bash
docker compose down
```

`docker compose down` keeps the volume. `docker compose down -v` deletes the database, keys, and traces.

To point the container at Ollama on the Windows host, use base URL `http://host.docker.internal:11434/v1`.

## Linux with Docker

The same Compose file works on Linux. Chrome inside the container needs a larger `/dev/shm`; Compose sets `shm_size: 1gb`. The image includes `xvfb`, so headed runs work without a host display.

Docker Desktop sets up container networking for you. A Linux Docker engine whose user-defined bridges have no NAT will time out when Bombadil loads a page; that is the engine, not this image.

```bash
docker compose up --build
```

Open http://localhost:3000 . Inspect is at http://localhost:1073 while a replay viewer is running.

Screenshots of a run against https://example.com are in `docs/screenshots/`.
