"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import Header from "@/components/Header";
import IntakeDialog from "@/components/IntakeDialog";
import type { Plan, PlanAnswers } from "@/lib/intake";
import type { Project, ProjectDetail, Script, UserAgentMode } from "@/lib/types";
import { aboutCheck } from "@/lib/about";
import { checkNames } from "@/lib/results";

function shortTime(iso: string): string {
  return iso.replace("T", " ").slice(0, 16);
}

export default function Workspace({ projectId }: { projectId: string }) {
  const router = useRouter();
  const [data, setData] = useState<ProjectDetail | null>(null);
  const [error, setError] = useState("");
  const [url, setUrl] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [waited, setWaited] = useState(0);
  const [doing, setDoing] = useState("");
  const [thorough, setThorough] = useState(true);
  const [questions, setQuestions] = useState(true);
  const [hidden, setHidden] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [code, setCode] = useState("");
  const [loadedId, setLoadedId] = useState<string | null>(null);
  const [targetId, setTargetId] = useState("");
  const [timeLimit, setTimeLimit] = useState("20s");
  const [headless, setHeadless] = useState(true);
  const [uaMode, setUaMode] = useState<UserAgentMode>("chrome");
  const [uaCustom, setUaCustom] = useState("");
  const [uaChrome, setUaChrome] = useState("");
  const [uaHeadless, setUaHeadless] = useState("");
  const [headerRows, setHeaderRows] = useState<{ name: string; value: string; secret: boolean; hint: string }[]>([]);
  const [cookieRows, setCookieRows] = useState<{ hint: string; value: string }[]>([]);
  const [accessLoaded, setAccessLoaded] = useState("");
  const scroller = useRef<HTMLDivElement>(null);

  function applyAccess(project: Project) {
    const headers = project.headers as { name: string; value: string; secret?: boolean }[];
    setAccessLoaded(project.id);
    setHeadless(project.headless === false ? false : true);
    setUaMode(project.userAgentMode ?? "chrome");
    setUaCustom(project.userAgent ?? "");
    setUaChrome(project.userAgentChrome ?? "");
    setUaHeadless(project.userAgentHeadless ?? "");
    setHeaderRows(headers.map((header) => ({
      name: header.name,
      value: header.secret ? "" : header.value,
      secret: Boolean(header.secret),
      hint: header.value,
    })));
    setCookieRows((project.cookies ?? []).map((hint) => ({ hint, value: "" })));
  }

  async function load(selectScript?: string, refreshAccess = false) {
    const response = await fetch(`/api/projects/${projectId}`, { cache: "no-store" });
    const body = await response.json();
    if (!response.ok) {
      setError(body.error ?? "Could not load the project");
      return;
    }
    setData(body);
    if (refreshAccess) applyAccess(body.project);
    if (selectScript) setSelectedId(selectScript);
  }

  useEffect(() => {
    void load();
    // The project id is the only input; load closes over it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  useEffect(() => {
    // Also after a reload of this page: the agent goes on without it.
    let seen = false;
    let stopped = false;
    async function check() {
      const response = await fetch(`/api/projects/${projectId}/chat`, { cache: "no-store" }).catch(() => null);
      if (!response?.ok || stopped) return;
      const job = (await response.json()) as { busy: boolean; text: string; seconds: number };
      if (stopped) return;
      if (job.busy) {
        seen = true;
        setBusy(true);
        setDoing(job.text);
        setWaited(job.seconds);
      } else if (seen) {
        seen = false;
        setBusy(false);
        setSelectedId(null);
        void load();
      }
    }
    void check();
    const timer = setInterval(() => void check(), 1500);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  async function stop() {
    setDoing("Stopping.");
    await fetch(`/api/projects/${projectId}/chat`, { method: "DELETE" });
  }

  useEffect(() => {
    const node = scroller.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [data?.messages.length, busy]);

  const selected: Script | null = data?.scripts.find((script) => script.id === selectedId) ?? null;
  if (selected && selected.id !== loadedId) {
    setLoadedId(selected.id);
    setTitle(selected.title);
    setCode(selected.code);
  }
  if (!selectedId && data?.scripts[0]) setSelectedId(data.scripts[0].id);
  if (data && data.project.id !== accessLoaded) applyAccess(data.project);
  const targetOk = data?.targets.some((target) => target.id === targetId) ?? false;
  if (data && data.targets.length && !targetOk) setTargetId(data.targets[data.targets.length - 1].id);

  async function saveAccess() {
    setError("");
    const response = await fetch(`/api/projects/${projectId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        headless,
        userAgentMode: uaMode,
        userAgent: uaCustom,
        headers: headerRows.filter((row) => row.name.trim()).map((row) => (
          row.secret && !row.value ? { name: row.name, keep: true } : { name: row.name, value: row.value }
        )),
        cookies: cookieRows.map((row, index) => (
          row.value.trim() ? { value: row.value } : row.hint ? { keep: true, index } : { value: "" }
        )),
      }),
    });
    const body = await response.json();
    if (!response.ok) {
      setError(body.error ?? "Could not save access settings");
      return;
    }
    if (typeof body.project?.headless === "boolean") setHeadless(body.project.headless);
    await load(undefined, true);
  }

  async function addUrl(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    const response = await fetch(`/api/projects/${projectId}/targets`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url }),
    });
    const body = await response.json();
    if (!response.ok) {
      setError(body.error ?? "Could not add the URL");
      return;
    }
    setUrl("");
    setTargetId(body.target.id);
    await load();
  }

  async function setScope(patch: { pageOnly?: boolean; allowSubmit?: boolean }) {
    if (!targetId) return;
    setError("");
    const response = await fetch(`/api/projects/${projectId}/targets/${targetId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(patch),
    });
    const body = await response.json();
    if (!response.ok) {
      setError(body.error ?? "Could not change the scope");
      return;
    }
    await load();
  }

  /** Sends something that the agent works on for a while. Returns null after a problem. */
  async function ask(path: string, body: object) {
    setBusy(true);
    setDoing("Inspecting the page.");
    setWaited(0);
    setError("");
    const response = await fetch(`/api/projects/${projectId}/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }).catch(() => null);
    const answer = await response?.json().catch(() => null);
    setBusy(false);
    if (response?.ok) return answer;
    setError(answer?.error ?? "The agent could not answer");
    return null;
  }

  async function send(event?: React.FormEvent, details = false) {
    event?.preventDefault();
    if (!message.trim() || busy) return;
    const text = message;
    setMessage("");
    if (questions || details) {
      const planned = (await ask("plans", { message: text, targetId, always: details })) as { plan: Plan | null } | null;
      if (!planned) return setMessage(text);
      if (planned.plan) {
        if (planned.plan.asks) {
          setHidden("");
          return load();
        }
        // Nothing to ask, so go on at once.
        return start(planned.plan, null);
      }
    }
    const result = await ask("chat", { message: text, targetId, thorough });
    if (!result) return setMessage(text);
    await load(result.script?.id);
  }

  async function start(plan: Plan, answers: PlanAnswers | null) {
    setHidden(plan.id);
    const result = await ask(`plans/${plan.id}`, { thorough, answers: answers ?? { avoid: plan.suggestedAvoid, allowSubmit: plan.allowSubmit } });
    await load(result?.script?.id);
  }

  async function discard(plan: Plan) {
    setHidden(plan.id);
    await fetch(`/api/projects/${projectId}/plans/${plan.id}`, { method: "DELETE" });
    setMessage((old) => old || plan.message);
    await load();
  }

  async function save() {
    if (!selected) return;
    setError("");
    const response = await fetch(`/api/projects/${projectId}/scripts/${selected.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title, code }),
    });
    const body = await response.json();
    if (!response.ok) {
      setError(body.error ?? "Could not save the script");
      return;
    }
    await load(selected.id);
  }

  async function setStatus(status: Script["status"]) {
    if (!selected) return;
    setError("");
    const response = await fetch(`/api/projects/${projectId}/scripts/${selected.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status, title, code }),
    });
    const body = await response.json();
    if (!response.ok) {
      setError(body.error ?? "Could not update the script");
      return;
    }
    await load(selected.id);
  }

  async function run() {
    if (!selected || !targetId) return;
    setError("");
    const saved = await fetch(`/api/projects/${projectId}/scripts/${selected.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title, code }),
    });
    const savedBody = await saved.json();
    if (!saved.ok) {
      setError(savedBody.error ?? "Save the script before running it");
      return;
    }
    const response = await fetch(`/api/projects/${projectId}/runs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ targetId, scriptId: selected.id, timeLimit, mode: "test", headless }),
    });
    const body = await response.json();
    if (!response.ok) {
      setError(body.error ?? "Could not start the run");
      return;
    }
    router.push(`/projects/${projectId}/runs/${body.run.id}`);
  }

  async function newScript() {
    const response = await fetch(`/api/projects/${projectId}/scripts`, { method: "POST" });
    const body = await response.json();
    if (!response.ok) {
      setError(body.error ?? "Could not create a script");
      return;
    }
    await load(body.script.id);
  }

  async function removeProject() {
    if (!confirm("Delete this project and its scripts and runs?")) return;
    await fetch(`/api/projects/${projectId}`, { method: "DELETE" });
    router.push("/");
  }

  if (!data) {
    return (
      <div className="shell">
        <Header />
        <main className="page">{error ? <p className="alert">{error}</p> : <p>Loading project…</p>}</main>
      </div>
    );
  }

  const target = data.targets.find((item) => item.id === targetId);
  const dirty = selected ? title !== selected.title || code !== selected.code : false;

  return (
    <div className="shell">
      <Header
        crumb={
          <>
            <Link href="/">Projects</Link>
            {" / "}
            <strong>{data.project.name}</strong>
          </>
        }
      />
      {data.plan && !busy && hidden !== data.plan.id ? (
        <IntakeDialog
          key={data.plan.id}
          plan={data.plan}
          thorough={thorough}
          onStart={(answers) => void start(data.plan!, answers)}
          onHide={() => setHidden(data.plan!.id)}
          onDiscard={() => void discard(data.plan!)}
        />
      ) : null}
      <div className="workspace">
        <aside className="col">
          <h2>URLs</h2>
          <div className="list">
            {data.targets.map((target) => (
              <button
                key={target.id}
                type="button"
                className={target.id === targetId ? "item-btn selected" : "item-btn"}
                onClick={() => setTargetId(target.id)}
              >
                <span className="name">{target.name}</span>
                <span className="sub">{target.originUrl}</span>
              </button>
            ))}
            {data.targets.length === 0 ? <p className="meta">Add a page to test.</p> : null}
          </div>
          {target ? (
            <div className="stack">
              <label className="check">
                <input type="checkbox" checked={target.pageOnly} onChange={(event) => void setScope({ pageOnly: event.target.checked })} />
                This page only
              </label>
              <label className="check">
                <input type="checkbox" checked={target.allowSubmit} onChange={(event) => void setScope({ allowSubmit: event.target.checked })} />
                Allow form submits
              </label>
              <p className="hint">
                {target.allowSubmit
                  ? "A run can send real requests. Use this only on a site that you may test."
                  : "Links, submit buttons and Enter are skipped as set here. A button that navigates or sends data with its own script cannot be recognised."}
              </p>
            </div>
          ) : null}
          <form className="stack" onSubmit={addUrl}>
            <label>
              Add URL
              <input value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://example.com" required />
            </label>
            <button className="btn" type="submit">Save URL</button>
          </form>

          <h2>Access</h2>
          <p className="hint">{`The best fix for a CloudFront or WAF block is a rule from the site owner that allows a secret header. Otherwise paste an aws-waf-token cookie from a real browser. That cookie expires.`}</p>
          <label>
            User-Agent
            <select value={uaMode} onChange={(event) => setUaMode(event.target.value as UserAgentMode)}>
              <option value="chrome">Real Chrome (this install)</option>
              <option value="bombadil">Bombadil default</option>
              <option value="custom">Custom</option>
            </select>
          </label>
          {uaMode === "custom" ? (
            <textarea value={uaCustom} aria-label="Custom user agent" rows={3} onChange={(event) => setUaCustom(event.target.value)} placeholder="Mozilla/5.0 ..." />
          ) : (
            <p className="hint">{uaMode === "bombadil" ? (headless ? uaHeadless : uaChrome) : uaChrome}</p>
          )}
          <p className="hint">Headless Chrome sends HeadlessChrome in its User-Agent. The real Chrome preset replaces that token. Accept-Language stays en-US. sec-ch-ua already says Google Chrome; a custom string does not rewrite those client hints.</p>
          <label className="check">
            <input type="checkbox" checked={headless} onChange={(event) => setHeadless(event.target.checked)} />
            Headless
          </label>
          <p className="hint">In Docker this runs on a virtual display inside the container. No Chrome window opens on Windows. Watch the live view. Bombadil 0.8.1 has no Windows binary, so a native Windows run cannot open a real window either.</p>
          {headerRows.map((row, index) => (
            <div className="row" key={`h-${index}`}>
              <input value={row.name} aria-label="Header name" onChange={(event) => setHeaderRows((rows) => rows.map((item, i) => i === index ? { ...item, name: event.target.value } : item))} placeholder="Header" />
              <input type={row.secret ? "password" : "text"} value={row.value} placeholder={row.hint || "value"} aria-label="Header value" onChange={(event) => setHeaderRows((rows) => rows.map((item, i) => i === index ? { ...item, value: event.target.value, secret: false } : item))} />
            </div>
          ))}
          <button className="btn" type="button" onClick={() => setHeaderRows((rows) => [...rows, { name: "", value: "", secret: false, hint: "" }])}>Add header</button>
          {cookieRows.map((row, index) => (
            <input key={`c-${index}`} type="password" value={row.value} placeholder={row.hint || "name=value"} aria-label="Cookie" onChange={(event) => setCookieRows((rows) => rows.map((item, i) => i === index ? { ...item, value: event.target.value } : item))} />
          ))}
          <button className="btn" type="button" onClick={() => setCookieRows((rows) => [...rows, { hint: "", value: "" }])}>Add cookie</button>
          <button className="btn" type="button" onClick={() => void saveAccess()}>Save access</button>

          <h2>Scripts</h2>
          <div className="list">
            {data.scripts.map((script) => (
              <button
                key={script.id}
                type="button"
                className={script.id === selectedId ? "item-btn selected" : "item-btn"}
                onClick={() => setSelectedId(script.id)}
              >
                <span className="name">
                  {script.title}
                  <span className={`badge ${script.status}`}>{script.status}</span>
                </span>
                <span className="sub">{script.source} · {shortTime(script.updatedAt)}</span>
              </button>
            ))}
          </div>
          <button className="btn" type="button" onClick={() => void newScript()}>New script</button>

          <h2>Runs</h2>
          <div className="list">
            {data.runs.map((run) => (
              <Link key={run.id} href={`/projects/${projectId}/runs/${run.id}`} className="item">
                <span className="name">
                  {run.mode === "reproduce" ? "Replay" : "Test"}
                  <span className={`badge ${run.status}`}>{run.status}</span>
                </span>
                <span className="sub">{run.summary || run.originUrl}</span>
              </Link>
            ))}
            {data.runs.length === 0 ? <p className="meta">No runs yet.</p> : null}
          </div>
          <button className="btn quiet danger" type="button" onClick={() => void removeProject()}>
            Delete project
          </button>
        </aside>

        <section className="panel">
          <header>
            <h2>Agent</h2>
            <p className="hint">
              Ask it to inspect a saved URL and propose properties. It follows the Hegel skill’s rules and writes a Bombadil spec.
            </p>
          </header>
          <div className="messages" ref={scroller}>
            {data.messages.length === 0 ? (
              <p className="meta">Try: “Inspect the URL and propose properties worth testing.”</p>
            ) : null}
            {data.messages.map((item) => {
              const script = data.scripts.find((candidate) => candidate.id === item.scriptId);
              return (
                <div key={item.id} className={item.role === "user" ? "bubble user" : "bubble assistant"}>
                  {item.content}
                  {item.skills?.length ? (
                    <p className="meta">Skills: {item.skills.join(", ")}</p>
                  ) : null}
                  {script ? (
                    <div className="script-card">
                      <h3>{script.title}</h3>
                      <p className="meta">{script.intent}</p>
                      <div className="chips">
                        {checkNames(script.code).map((name) => (
                          <span className="chip" key={name} title={aboutCheck(script.code, name).expected || name}>{aboutCheck(script.code, name).title}</span>
                        ))}
                      </div>
                      <pre className="preview">{script.code}</pre>
                    </div>
                  ) : null}
                </div>
              );
            })}
            {busy ? <p className="meta">{`${doing || "Working."} (${Math.floor(waited / 60)}:${String(waited % 60).padStart(2, "0")})`}</p> : null}
          </div>
          <form className="composer" onSubmit={(event) => void send(event)}>
            {data.plan && !busy && hidden === data.plan.id ? (
              <div className="waiting-plan">
                <p>The questions about “{data.plan.message.slice(0, 80)}{data.plan.message.length > 80 ? "…" : ""}” are still open.</p>
                <div className="row">
                  <button className="btn copper" type="button" onClick={() => setHidden("")}>Answer them</button>
                  <button className="btn" type="button" onClick={() => void discard(data.plan!)}>Discard request</button>
                </div>
              </div>
            ) : null}
            {error ? <p className="alert">{error}</p> : null}
            <textarea
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                  event.preventDefault();
                  void send();
                }
              }}
              placeholder="Inspect the URL and propose properties"
            />
            <div className="row">
              <button className="btn primary" type="submit" disabled={busy}>
                {busy ? "Working…" : "Send"}
              </button>
              {busy ? <button className="btn danger" type="button" onClick={() => void stop()}>Stop</button> : null}
              {busy ? null : (
                <button className="btn" type="button" disabled={!message.trim()} onClick={() => void send(undefined, true)} title="Say what not to test, and give error messages, IDs or values">
                  Add details
                </button>
              )}
              <span className="hint">Ctrl+Enter to send</span>
            </div>
            <label className="check">
              <input type="checkbox" checked={questions} disabled={busy} onChange={(event) => setQuestions(event.target.checked)} />
              Ask me first if something is unclear
            </label>
            <label className="check">
              <input type="checkbox" checked={thorough} disabled={busy} onChange={(event) => setThorough(event.target.checked)} />
              Explore the page first and try the script
            </label>
            <p className="hint">
              {thorough
                ? "The model tries up to 30 steps on the page, writes the script, and corrects it once after a trial run. This takes several minutes, uses more tokens, and fills in made-up values on the site."
                : "The model writes the script from one look at the page."}
            </p>
          </form>
        </section>

        <section className="panel">
          <header>
            <h2>Script</h2>
            <p className="hint">Edit the TypeScript, then run it against the selected URL.</p>
          </header>
          {selected ? (
            <>
              <div className="editor">
                <label>
                  Title
                  <input value={title} onChange={(event) => setTitle(event.target.value)} />
                </label>
                <textarea className="code" value={code} onChange={(event) => setCode(event.target.value)} spellCheck={false} />
              </div>
              <div className="editor-bar stack">
                <div className="row">
                  <label>
                    Time limit
                    <input value={timeLimit} onChange={(event) => setTimeLimit(event.target.value)} style={{ width: 80 }} />
                  </label>
                  <button className="btn" type="button" onClick={() => void save()} disabled={!dirty}>
                    Save
                  </button>
                  <button className="btn copper" type="button" onClick={() => void run()} disabled={!targetId}>
                    Run
                  </button>
                </div>
                <div className="row">
                  <button className="btn" type="button" onClick={() => void setStatus("accepted")}>Accept</button>
                  <button className="btn" type="button" onClick={() => void setStatus("rejected")}>Reject</button>
                  <span className={`badge ${selected.status}`}>{selected.status}</span>
                </div>
              </div>
            </>
          ) : (
            <p className="meta" style={{ padding: 14 }}>No script yet. Ask the agent, or create a blank one.</p>
          )}
        </section>
      </div>
    </div>
  );
}
