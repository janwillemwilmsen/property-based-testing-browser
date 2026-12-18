"use client";

import { useEffect, useRef, useState } from "react";
import type { RunStep } from "@/lib/steps";

type Shown = RunStep & { screenshot: string };

/** One step of a run: what was done, the page after it, and its values. */
export default function StepViewer({ runId, step, onStep, onClose }: { runId: string; step: number; onStep: (step: number) => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [steps, setSteps] = useState<Shown[]>([]);
  const [total, setTotal] = useState(0);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);

  useEffect(() => {
    let stop = false;
    void (async () => {
      const response = await fetch(`/api/runs/${runId}/steps?from=${Math.max(0, step - 1)}&to=${step + 1}`);
      const body = (await response.json().catch(() => ({}))) as { total?: number; steps?: Shown[] };
      if (stop) return;
      setSteps(body.steps ?? []);
      setTotal(body.total ?? 0);
      setLoaded(true);
    })();
    return () => {
      stop = true;
    };
  }, [runId, step]);

  const shown = steps.find((item) => item.index === step);
  const before = steps.find((item) => item.index === step - 1);
  const changed = shown ? Object.entries(shown.values).filter(([name, value]) => JSON.stringify(before?.values[name]) !== JSON.stringify(value)) : [];

  return (
    <dialog ref={dialog} className="modal step-viewer" aria-label={`Step ${step}`} onClose={onClose}>
      <div className="modal-head">
        <h2>Step {step}</h2>
        <div className="row">
          <button className="btn" type="button" disabled={step <= 0} onClick={() => onStep(step - 1)}>Previous</button>
          <button className="btn" type="button" disabled={total > 0 && step >= total - 1} onClick={() => onStep(step + 1)}>Next</button>
          <button className="btn" type="button" onClick={() => dialog.current?.close()}>Close</button>
        </div>
      </div>
      {shown ? (
        <>
          <p><strong>{shown.action}</strong> <span className="meta">after {shown.at} seconds</span></p>
          {shown.messages.length ? <p>Messages on the page: {shown.messages.map((text) => `“${text}”`).join(", ")}</p> : null}
          {shown.screenshot ? <img src={`/api/runs/${runId}/shots/${shown.screenshot}`} alt={`The page after step ${step}`} /> : <p className="meta">There is no screenshot of this step.</p>}
          {shown.failed.length ? <p className="meta">Failed here: {shown.failed.join(", ")}</p> : null}
          <details>
            <summary>Values that the script read</summary>
            <pre className="preview">{(changed.length ? changed : Object.entries(shown.values)).map(([name, value]) => `${name}: ${JSON.stringify(value)}`).join("\n") || "None"}</pre>
            {changed.length ? <p className="meta">Only what changed in this step.</p> : null}
          </details>
        </>
      ) : (
        <p className="meta">{!loaded ? "Loading…" : total ? "This run has no such step." : "The steps of this run were not recorded. Run the script again to see them."}</p>
      )}
    </dialog>
  );
}
