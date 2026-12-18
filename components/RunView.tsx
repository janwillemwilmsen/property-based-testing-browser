"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import Header from "@/components/Header";
import RunChat from "@/components/RunChat";
import RunResults from "@/components/RunResults";
import StepViewer from "@/components/StepViewer";
import type { Report, Run, TraceState, Violation } from "@/lib/types";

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

export default function RunView({ projectId, runId }: { projectId: string; runId: string }) {
  const router = useRouter();
  const [payload, setPayload] = useState<Payload | null>(null);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  const [busy, setBusy] = useState(false);
  const [inspectBusy, setInspectBusy] = useState(false);
  const [viewerSrc, setViewerSrc] = useState("");
  const [report, setReport] = useState<Report | null>(null);
  const [writing, setWriting] = useState(false);
  const [reportError, setReportError] = useState("");
  const [step, setStep] = useState<number | null>(null);
  const [hasModel, setHasModel] = useState<boolean | null>(null);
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

  async function explainResults(again = false) {
    setWriting(true);
    setReportError("");
    const response = await fetch(`/api/runs/${runId}/report`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ again }),
    }).catch(() => null);
    const body = await response?.json().catch(() => null);
    setWriting(false);
    if (!response?.ok) setReportError(body?.error ?? "Could not write the report");
    else setReport(body.report);
  }

  const ended = payload ? payload.run.status !== "running" && payload.run.status !== "queued" : false;
  useEffect(() => {
    if (ended) void explainResults();
    // Once, when the run has ended. The server keeps the report.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ended, runId]);

  useEffect(() => {
    void fetch("/api/health")
      .then((response) => response.json())
      .then((health: { llm?: string }) => setHasModel(health.llm !== "stub"), () => setHasModel(true));
  }, []);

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
            <RunResults
              run={run}
              violations={payload?.violations ?? []}
              report={report}
              writing={writing}
              error={reportError}
              onStep={setStep}
              onAgain={() => void explainResults(true)}
            />
            {hasModel !== null ? <RunChat projectId={projectId} runId={runId} hasModel={hasModel} onStep={setStep} /> : null}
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
                <p className="meta">{run.stateCount > 300 ? `The first 300 of ${run.stateCount} steps.` : `${run.stateCount} steps.`} Click a number to see the page after that step.</p>
                <ol className="run-steps">
                  {run.states.slice(0, 300).map((state) => (
                    <li key={state.index}>
                      <button type="button" className="step-link" onClick={() => setStep(state.index)}>{state.index}</button>
                      <span>{state.action || "—"}{state.violations.length ? ` · failed: ${state.violations.map((item) => item.property).join(", ")}` : ""}</span>
                    </li>
                  ))}
                </ol>
              </div>
            ) : null}
            {shots.length ? (
              <div className="card">
                <h2>Screenshots</h2>
                <div className="shot-strip">
                  {shots.map((state) => (
                    <button key={state.index} type="button" onClick={() => setStep(state.index)} title={state.action || `Step ${state.index}`}>
                      <img src={`/api/runs/${runId}/shots/${state.screenshot}`} alt={`The page at step ${state.index}`} />
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </section>
        ) : null}
        {step !== null ? <StepViewer runId={runId} step={step} onStep={setStep} onClose={() => setStep(null)} /> : null}
      </main>
    </div>
  );
}
