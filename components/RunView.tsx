"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import Header from "@/components/Header";
import type { CheckResult, Run, SkippedControl, TraceState, Violation } from "@/lib/types";

type Payload = { run: Run; violations: Violation[] };

function sample(states: TraceState[]): TraceState[] {
  const withShot = states.filter((state) => state.screenshot);
  if (withShot.length <= 12) return withShot;
  const flagged = withShot.filter((state) => state.violations.length > 0);
  const stride = Math.ceil(withShot.length / 8);
  const picked = new Map<number, TraceState>();
  withShot.forEach((state, index) => {
    if (index % stride === 0) picked.set(state.index, state);
  });
  for (const state of flagged) picked.set(state.index, state);
  return [...picked.values()].sort((a, b) => a.index - b.index).slice(0, 16);
}

const ORDER: CheckResult["status"][] = ["failed", "untested", "unmeasured", "passed"];

function verdict(check: CheckResult): string {
  const steps = (count: number) => (count === 1 ? "1 step" : `${count} steps`);
  if (check.status === "failed") {
    return `Failed, first at state ${check.firstState}${check.failures > 1 ? ` (reported ${check.failures} times)` : ""}`;
  }
  if (check.status === "untested") return "Never tested: its situation did not come up in this run";
  if (check.status === "unmeasured") return "Did not fail. The script does not say when this check applies, so it may never have been tested";
  return `Passed, tested in ${steps(check.tested ?? 0)}${check.situations ? ` with ${check.situations} different ${check.situations === 1 ? "value" : "values"}` : ""}`;
}

function Checks({ checks }: { checks: CheckResult[] }) {
  const sorted = [...checks].sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status));
  return (
    <table className="checks">
      <thead><tr><th>Check</th><th>Result</th></tr></thead>
      <tbody>
        {sorted.map((check) => (
          <tr key={check.name} className={check.status}>
            <td><code>{check.name}</code></td>
            <td>{verdict(check)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Skipped({ items }: { items: SkippedControl[] }) {
  const reasons = [...new Set(items.map((item) => item.why))];
  return (
    <div>
      <h3>Not clicked because of the settings</h3>
      {reasons.map((why) => (
        <p key={why}>
          <strong>{why}:</strong>{" "}
          {items.filter((item) => item.why === why).map((item) => item.text).join(", ")}
        </p>
      ))}
    </div>
  );
}

export default function RunView({ projectId, runId }: { projectId: string; runId: string }) {
  const router = useRouter();
  const [payload, setPayload] = useState<Payload | null>(null);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  const [busy, setBusy] = useState(false);
  const [inspectBusy, setInspectBusy] = useState(false);
  const [viewerSrc, setViewerSrc] = useState("");
  const logRef = useRef<HTMLPreElement>(null);

  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function poll() {
      const response = await fetch(`/api/runs/${runId}`, { cache: "no-store" });
      const body = await response.json();
      if (stop) return;
      if (!response.ok) {
        setError(body.error ?? "Could not load the run");
        return;
      }
      setPayload(body);
      setTick((value) => value + 1);
      if (body.run.status === "running" || body.run.status === "queued") {
        timer = setTimeout(() => void poll(), 1000);
      }
    }
    void poll();
    return () => {
      stop = true;
      if (timer) clearTimeout(timer);
    };
  }, [runId]);

  useEffect(() => {
    const node = logRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [payload?.run.log]);

  async function reproduce() {
    setBusy(true);
    setError("");
    const response = await fetch(`/api/projects/${projectId}/runs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mode: "reproduce", parentRunId: runId }),
    });
    const body = await response.json();
    setBusy(false);
    if (!response.ok) {
      setError(body.error ?? "Could not reproduce the run");
      return;
    }
    router.push(`/projects/${projectId}/runs/${body.run.id}`);
  }

  async function cancel() {
    await fetch(`/api/runs/${runId}`, { method: "DELETE" });
  }

  function viewerUrl(port: number): string {
    return `${window.location.protocol}//${window.location.hostname}:${port}/`;
  }

  async function openInspect() {
    setInspectBusy(true);
    setError("");
    const response = await fetch(`/api/runs/${runId}/inspect`, { method: "POST" });
    const body = await response.json();
    setInspectBusy(false);
    if (!response.ok) {
      setError(body.error ?? "Could not start Bombadil Inspect");
      return;
    }
    setViewerSrc(viewerUrl(body.port));
  }

  const [explanation, setExplanation] = useState("");

  async function explain() {
    setError("");
    const response = await fetch(`/api/runs/${runId}/explain`, { method: "POST" });
    const body = await response.json();
    if (!response.ok) {
      setError(body.error ?? "Could not explain the run");
      return;
    }
    setExplanation(body.content ?? "");
  }

  async function closeInspect() {
    await fetch(`/api/runs/${runId}/inspect`, { method: "DELETE" });
    setViewerSrc("");
  }

  const run = payload?.run;
  const running = run?.status === "running" || run?.status === "queued";
  const shots = run ? sample(run.states) : [];
  const still = !running && shots.length ? shots[Math.min(shots.length - 1, 2)] : null;

  return (
    <div className="shell">
      <Header
        crumb={
          <>
            <Link href={`/projects/${projectId}`}>Project</Link>
            {" / "}
            <strong>{run ? (run.mode === "reproduce" ? "Replay" : "Run") : "Run"}</strong>
          </>
        }
      />
      <main className="run-page">
        <div className="run-top">
          <div>
            <p className="kicker">{run?.originUrl ?? ""}</p>
            <h1>{run?.summary || (running ? "Running" : "Run")}</h1>
            <p className="meta">
              {run ? `${run.mode} · ${run.headless === false ? "headed" : "headless"} · ${run.timeLimit} · exit ${run.exitCode ?? "—"} · ${run.stateCount} states` : "Loading"}
              {run?.parentRunId ? " · replay of a previous trace" : ""}
            </p>
          </div>
          <div className="row">
            {running ? (
              <button className="btn danger" type="button" onClick={() => void cancel()}>Cancel</button>
            ) : null}
            {run?.tracePath ? (
              <a className="btn" href={`/api/runs/${runId}/trace`}>Download trace</a>
            ) : null}
            {run && run.status !== "running" && run.tracePath ? (
              <button className="btn copper" type="button" disabled={busy} onClick={() => void reproduce()}>
                {busy ? "Starting…" : "Reproduce"}
              </button>
            ) : null}
            {run && !running ? (
              <button className="btn" type="button" onClick={() => void explain()}>Explain</button>
            ) : null}
            {run && !running && run.tracePath ? (
              viewerSrc ? (
                <button className="btn" type="button" onClick={() => void closeInspect()}>Stop Inspect</button>
              ) : (
                <button className="btn" type="button" disabled={inspectBusy} onClick={() => void openInspect()}>
                  {inspectBusy ? "Starting Inspect…" : "Bombadil Inspect"}
                </button>
              )
            ) : null}
          </div>
        </div>
        {error ? <p className="alert">{error}</p> : null}
        {explanation ? <pre className="preview">{explanation}</pre> : null}
        <div className="run-grid">
          <section className="viewport">
            <div className="chrome-bar">
              <span className="dots" aria-hidden="true"><i /><i /><i /></span>
              <span className="url">{run?.liveUrl || run?.originUrl || "about:blank"}</span>
              <span className={running ? "live-dot on" : "live-dot"} title={running ? "Live" : "Idle"} />
            </div>
            <div className="stage">
              {running && run?.hasFrame ? (
                <img src={`/api/runs/${runId}/frame?t=${tick}`} alt="Browser during the Bombadil run" />
              ) : still ? (
                <img src={`/api/runs/${runId}/shots/${still.screenshot}`} alt={`State ${still.index} from the trace`} />
              ) : run?.hasFrame ? (
                <img src={`/api/runs/${runId}/frame?t=${tick}`} alt="Browser during the Bombadil run" />
              ) : (
                <p className="waiting">
                  {running
                    ? "Waiting for a browser frame. Bombadil is starting Chrome."
                    : "No frame was captured for this run."}
                </p>
              )}
            </div>
          </section>
          <section className="log-panel">
            <div className="chrome-bar">Bombadil log</div>
            <pre ref={logRef}>{run?.log || (running ? "Starting…" : "")}</pre>
          </section>
        </div>
        {run && !running ? (
          <section className="results">
            <div className="card">
              <h2>Results</h2>
              <p>
                {run.summary || "No summary."}
              </p>
              {run.results?.checks.length ? <Checks checks={run.results.checks} /> : null}
              {run.results?.skipped.length ? <Skipped items={run.results.skipped} /> : null}
              {payload?.violations.length ? <h3>First state of each failed check</h3> : null}
              <div className="stack">
                {payload?.violations.map((violation) => (
                  <article className="violation" key={violation.id}>
                    {violation.screenshot ? (
                      <img
                        src={`/api/runs/${runId}/shots/${violation.screenshot}`}
                        alt=""
                      />
                    ) : (
                      <div />
                    )}
                    <div>
                      <h3>{violation.propertySlug}</h3>
                      <p className="meta">State {violation.stateIndex}{violation.url ? ` · ${violation.url}` : ""}</p>
                      <p>{violation.message}</p>
                    </div>
                  </article>
                ))}
              </div>
            </div>
            {viewerSrc ? (
              <div className="card stack">
                <h2>Bombadil Inspect</h2>
                <p className="meta">
                  Step through every action. Each row is the state before and after that action, with the screenshots and snapshots Bombadil stored in the trace.
                </p>
                <div className="row">
                  <a className="btn" href={viewerSrc} target="_blank" rel="noreferrer">Open in a new tab</a>
                </div>
                <iframe className="inspect-frame" src={viewerSrc} title="Bombadil Inspect" />
              </div>
            ) : null}
            {run.states.length ? (
              <div className="card">
                <h2>Steps</h2>
                <p className="meta">{run.stateCount} states in the trace. Bombadil Inspect shows the before and after of each one.</p>
                <ol className="steps">
                  {run.states.slice(0, 80).map((state) => (
                    <li key={state.index}>
                      <span>{state.index}</span>
                      <span>{state.action || "—"}</span>
                      <span>{state.url || ""}{state.violations.length ? ` · ${state.violations.length} violation` : ""}</span>
                    </li>
                  ))}
                </ol>
              </div>
            ) : null}
            {shots.length ? (
              <div className="card">
                <h2>States</h2>
                <div className="shot-strip">
                  {shots.map((state) => (
                    <a key={state.index} href={`/api/runs/${runId}/shots/${state.screenshot}`} title={state.url || `State ${state.index}`}>
                      <img src={`/api/runs/${runId}/shots/${state.screenshot}`} alt={`State ${state.index}`} />
                    </a>
                  ))}
                </div>
              </div>
            ) : null}
          </section>
        ) : null}
      </main>
    </div>
  );
}
