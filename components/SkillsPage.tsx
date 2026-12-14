"use client";

import { useEffect, useState } from "react";
import Header from "@/components/Header";

type Skill = {
  id: string;
  name: string;
  description: string;
  sourceUrl: string;
  commit: string;
  upstreamUrl?: string;
  upstreamCommit?: string;
  enabled: boolean;
  files: string[];
};

export default function SkillsPage() {
  const [skills, setSkills] = useState<Skill[]>([]);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [reading, setReading] = useState<{ title: string; text: string } | null>(null);
  const [refresh, setRefresh] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    const response = await fetch("/api/skills", { cache: "no-store" });
    const body = await response.json();
    if (!response.ok) {
      setError(body.error ?? "Could not load skills");
      return;
    }
    setSkills(body.skills);
    setNote(body.note ?? "");
  }

  useEffect(() => {
    void load();
  }, []);

  async function toggle(skill: Skill) {
    const response = await fetch("/api/skills", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: skill.id, enabled: !skill.enabled }),
    });
    const body = await response.json();
    if (!response.ok) {
      setError(body.error ?? "Could not update the skill");
      return;
    }
    setSkills(body.skills);
  }

  async function openFile(skill: Skill, file: string) {
    const response = await fetch(`/api/skills/${skill.id}/file?path=${encodeURIComponent(file)}`);
    const body = await response.json();
    if (!response.ok) {
      setError(body.error ?? "Could not read the file");
      return;
    }
    setReading({ title: `${skill.name} · ${file}`, text: body.text });
  }

  async function refreshFromGitHub() {
    setBusy(true);
    setError("");
    setRefresh("");
    const response = await fetch("/api/skills/refresh", { method: "POST" });
    const body = await response.json();
    setBusy(false);
    if (!response.ok) {
      setError(body.error ?? "Refresh failed");
      return;
    }
    const changed = (body.changes as { skillId: string; path: string; status: string }[]).filter((item) => item.status !== "same");
    setRefresh(
      changed.length
        ? `Fetched ${body.commit.slice(0, 10)} into data/skills-refresh. Vendored copy is ${body.vendoredCommit.slice(0, 10)}. ${changed.length} file(s) differ: ${changed.map((item) => `${item.skillId}/${item.path} (${item.status})`).join("; ")}`
        : `Fetched ${body.commit.slice(0, 10)}. It matches the vendored copy ${body.vendoredCommit.slice(0, 10)}. Nothing was overwritten.`,
    );
  }

  return (
    <div className="shell">
      <Header />
      <main className="page">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h1>Skills</h1>
          <button className="btn" type="button" disabled={busy} onClick={() => void refreshFromGitHub()}>
            {busy ? "Fetching…" : "Refresh from GitHub"}
          </button>
        </div>
        <p className="lede">
          Enabled skills are added to the model prompt. The vendored copies stay in the repo. Refresh downloads the latest GitHub files into data/ and reports the diff.
        </p>
        {note ? <p className="meta">{note}</p> : null}
        {error ? <p className="alert">{error}</p> : null}
        {refresh ? <p className="meta">{refresh}</p> : null}
        <div className="stack">
          {skills.map((skill) => (
            <article className="card stack" key={skill.id}>
              <div className="row" style={{ justifyContent: "space-between" }}>
                <h2>{skill.name}</h2>
                <label className="check">
                  <input type="checkbox" checked={skill.enabled} onChange={() => void toggle(skill)} />
                  {skill.enabled ? "Enabled" : "Disabled"}
                </label>
              </div>
              <p>{skill.description}</p>
              <p className="meta">
                <a href={skill.sourceUrl}>{skill.commit.slice(0, 10)}</a>
                {skill.upstreamCommit ? ` · Hegel skill ${skill.upstreamCommit.slice(0, 10)}` : ""}
              </p>
              <div className="row">
                {skill.files.map((file) => (
                  <button className="btn" type="button" key={file} onClick={() => void openFile(skill, file)}>
                    {file}
                  </button>
                ))}
              </div>
            </article>
          ))}
        </div>
        {reading ? (
          <section className="card stack" style={{ marginTop: 16 }}>
            <h2>{reading.title}</h2>
            <pre className="preview" style={{ maxHeight: 480 }}>{reading.text}</pre>
          </section>
        ) : null}
      </main>
    </div>
  );
}
