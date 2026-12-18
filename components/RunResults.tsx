"use client";

import { useState } from "react";
import { Line } from "@/components/Rich";
import type { CheckResult, Finding, Report, Run, Violation } from "@/lib/types";

const VERDICT: Record<Finding["verdict"], string> = {
  page: "Probably a problem on the page",
  check: "Probably a mistake in the check",
  unsure: "Look at this yourself",
};

function FindingCard({ runId, finding, violation, check, onStep }: {
  runId: string;
  finding: Finding;
  violation?: Violation;
  check?: CheckResult;
  onStep: (step: number) => void;
}) {
  const state = violation?.stateIndex ?? check?.firstState ?? null;
  return (
    <article className={`finding is-${finding.verdict}`}>
      <div className="finding-text">
        <p className={`verdict is-${finding.verdict}`}>{VERDICT[finding.verdict]}</p>
        <h3>{finding.title}</h3>
        <dl>
          <dt>What happened</dt>
          <dd><Line text={finding.what} onStep={onStep} /></dd>
          {finding.expected ? <><dt>Expected</dt><dd>{finding.expected}</dd></> : null}
          {finding.why ? <><dt>Why it matters</dt><dd>{finding.why}</dd></> : null}
          {finding.reason ? <><dt>How sure is this?</dt><dd><Line text={finding.reason} onStep={onStep} /></dd></> : null}
        </dl>
        {finding.tryIt.length ? (
          <>
            <p className="finding-label">Try it yourself</p>
            <ol>{finding.tryIt.map((step, index) => <li key={index}>{step}</li>)}</ol>
          </>
        ) : null}
        <details>
          <summary>Show details</summary>
          <p className="meta">
            Check <code>{finding.check}</code>
            {state !== null ? `, first failed at step ${state}` : ""}
            {check && check.failures > 1 ? `, reported ${check.failures} times` : ""}
            {check?.tested ? `, tested in ${check.tested} steps` : ""}
          </p>
          {violation ? <pre className="preview">{violation.message}</pre> : null}
        </details>
      </div>
      {state !== null ? (
        <button type="button" className="finding-shot" onClick={() => onStep(state)}>
          {violation?.screenshot ? <img src={`/api/runs/${runId}/shots/${violation.screenshot}`} alt={`The page at step ${state}`} /> : null}
          <span>See step {state}</span>
        </button>
      ) : null}
    </article>
  );
}

function Others({ report, checks, status, title, open }: { report: Report; checks: CheckResult[]; status: CheckResult["status"][]; title: string; open?: boolean }) {
  const list = report.others.filter((item) => status.includes(checks.find((check) => check.name === item.check)?.status ?? "passed"));
  if (!list.length) return null;
  return (
    <details className="others" open={open}>
      <summary>{title} ({list.length})</summary>
      <ul>
        {list.map((item) => (
          <li key={item.check} title={item.check}>
            <strong>{item.title}</strong>
            <span className="meta">{item.note}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

export default function RunResults({ run, violations, report, writing, error, onStep, onAgain }: {
  run: Run;
  violations: Violation[];
  report: Report | null;
  writing: boolean;
  error: string;
  onStep: (step: number) => void;
  onAgain: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const checks = run.results?.checks ?? [];
  const skipped = run.results?.skipped ?? [];

  async function copy() {
    if (!report) return;
    await navigator.clipboard.writeText(reportAsText(run, report));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="card">
      <div className="modal-head">
        <h2>Results</h2>
        {report ? (
          <div className="row">
            <button className="btn" type="button" onClick={() => void copy()}>{copied ? "Copied" : "Copy as text"}</button>
            {report.findings.length ? <button className="btn" type="button" disabled={writing} onClick={onAgain}>Explain again</button> : null}
          </div>
        ) : null}
      </div>
      {writing ? <p className="meta" role="status">Writing an explanation in plain words. This can take a minute.</p> : null}
      {error ? <p className="alert">{error}</p> : null}
      {report ? (
        <>
          <p className="headline">{report.headline}</p>
          {report.note ? <p className="meta">{report.note}</p> : null}
          <div className="stack">
            {report.findings.map((finding) => (
              <FindingCard
                key={finding.check}
                runId={run.id}
                finding={finding}
                violation={violations.find((item) => item.propertySlug === finding.check)}
                check={checks.find((check) => check.name === finding.check)}
                onStep={onStep}
              />
            ))}
          </div>
          <Others report={report} checks={checks} status={["untested", "unmeasured"]} title="Not tested, or not known" open />
          <Others report={report} checks={checks} status={["passed"]} title="No problem found" />
          {skipped.length ? (
            <details className="others">
              <summary>Left alone because of the settings ({skipped.length})</summary>
              <ul>{skipped.map((item) => <li key={item.why + item.text}><strong>{item.text}</strong><span className="meta">{item.why}</span></li>)}</ul>
            </details>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function reportAsText(run: Run, report: Report): string {
  return [
    `# Test of ${run.originUrl}`,
    report.headline,
    ...report.findings.map((item) => [
      `## ${item.title}`,
      `**${VERDICT[item.verdict]}**`,
      `**What happened:** ${item.what}`,
      item.expected ? `**Expected:** ${item.expected}` : "",
      item.why ? `**Why it matters:** ${item.why}` : "",
      item.tryIt.length ? `**Try it yourself:**\n${item.tryIt.map((step, index) => `${index + 1}. ${step}`).join("\n")}` : "",
    ].filter(Boolean).join("\n\n")),
    report.others.length ? `## Other checks\n${report.others.map((item) => `- ${item.title}: ${item.note}`).join("\n")}` : "",
  ].filter(Boolean).join("\n\n");
}
