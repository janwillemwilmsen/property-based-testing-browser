"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import Rich from "@/components/Rich";
import type { RunMessage } from "@/lib/types";

const FIRST = ["What should I look at first?", "Is this a real problem, or a mistake in the check?", "What was not tested, and why?", "Write a bug report"];

/** A change of the script, that the person can edit before it is made. */
function ProposalCard({ projectId, runId, label, request }: { projectId: string; runId: string; label: string; request: string }) {
  const router = useRouter();
  const [text, setText] = useState(request);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function apply() {
    setBusy(true);
    setError("");
    const sent = fetch(`/api/projects/${projectId}/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: text, reviseRunId: runId }),
    }).then(async (response) => (response.ok ? "" : String((await response.json().catch(() => null))?.error ?? "The change could not start")), () => "The app could not be reached");
    // The work takes minutes, and the project page shows it. A refusal comes at once.
    const refused = await Promise.race([sent, new Promise<string>((resolve) => setTimeout(() => resolve(""), 1500))]);
    if (!refused) return router.push(`/projects/${projectId}`);
    setBusy(false);
    setError(refused);
  }

  return (
    <div className="proposal">
      <label>
        Proposed change of the script. You can edit it.
        <textarea value={text} rows={Math.min(10, Math.max(3, Math.ceil(text.length / 80)))} onChange={(event) => setText(event.target.value)} />
      </label>
      {error ? <p className="alert">{error}</p> : null}
      <button className="btn copper" type="button" disabled={busy || !text.trim()} onClick={() => void apply()}>{busy ? "Starting…" : label}</button>
      <p className="hint">This makes a new version of the script and tries it on the page for 45 seconds. Your current script stays as it is.</p>
    </div>
  );
}

export default function RunChat({ projectId, runId, hasModel, onStep }: { projectId: string; runId: string; hasModel: boolean; onStep: (step: number) => void }) {
  const [messages, setMessages] = useState<RunMessage[]>([]);
  const [question, setQuestion] = useState("");
  const [asked, setAsked] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Also after a reload of this page: the answer comes without it.
    async function load() {
      const response = await fetch(`/api/runs/${runId}/chat`, { cache: "no-store" }).catch(() => null);
      if (!response?.ok || stop) return;
      const body = (await response.json()) as { messages: RunMessage[]; busy: boolean };
      if (stop) return;
      setMessages(body.messages);
      setBusy(body.busy);
      if (body.busy) timer = setTimeout(() => void load(), 1500);
    }
    void load();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [runId]);

  async function ask(text: string) {
    if (!text.trim() || busy) return;
    setBusy(true);
    setError("");
    setAsked(text);
    setQuestion("");
    const response = await fetch(`/api/runs/${runId}/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ question: text }),
    }).catch(() => null);
    const body = await response?.json().catch(() => null);
    setBusy(false);
    setAsked("");
    if (response?.ok) return setMessages(body.messages);
    setQuestion(text);
    setError(body?.error ?? "The app could not be reached");
  }

  return (
    <div className="card run-chat">
      <h2>Ask about these results</h2>
      {!hasModel ? <p className="meta">Questions need a model. Add a provider under Settings.</p> : null}
      <div className="run-messages" aria-live="polite">
        {messages.map((item) => (
          <div key={item.id} className={`bubble ${item.role}`}>
            {item.role === "user" ? item.content : <Rich text={item.content} onStep={onStep} />}
            {item.proposal ? <ProposalCard projectId={projectId} runId={runId} {...item.proposal} /> : null}
          </div>
        ))}
        {asked ? <div className="bubble user">{asked}</div> : null}
        {busy ? <p className="meta" role="status">Looking at the run. This can take a minute.</p> : null}
      </div>
      {hasModel ? (
        <>
          {messages.length === 0 && !busy ? (
            <div className="row">
              {FIRST.map((text) => <button key={text} type="button" className="btn" onClick={() => void ask(text)}>{text}</button>)}
            </div>
          ) : null}
          {error ? <p className="alert">{error}</p> : null}
          <form className="stack" onSubmit={(event) => { event.preventDefault(); void ask(question); }}>
            <textarea
              aria-label="Your question"
              rows={2}
              value={question}
              placeholder="Why did this fail? What happened at step 40?"
              onChange={(event) => setQuestion(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                  event.preventDefault();
                  void ask(question);
                }
              }}
            />
            <div className="row">
              <button className="btn primary" type="submit" disabled={busy || !question.trim()}>Ask</button>
              <span className="hint">Ctrl+Enter to send</span>
            </div>
          </form>
        </>
      ) : null}
    </div>
  );
}
