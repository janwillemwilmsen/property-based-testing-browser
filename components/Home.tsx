"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import Header from "@/components/Header";
import type { Project } from "@/lib/types";

export default function Home() {
  const router = useRouter();
  const [projects, setProjects] = useState<Project[]>([]);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch("/api/projects", { cache: "no-store" })
      .then((response) => response.json())
      .then((body: { projects: Project[] }) => setProjects(body.projects))
      .catch(() => setError("Could not load projects"));
  }, []);

  async function create(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const response = await fetch("/api/projects", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, description, url }),
    });
    const body = await response.json();
    setBusy(false);
    if (!response.ok) {
      setError(body.error ?? "Could not create the project");
      return;
    }
    router.push(`/projects/${body.project.id}`);
  }

  return (
    <div className="shell">
      <Header />
      <main className="page">
        <section className="hero">
          <h1>Test what should always be true.</h1>
          <p className="lede">
            Bench keeps a project, a few URLs, and Bombadil specs. An agent inspects a page and proposes properties. You edit them, run them, and watch the browser while Bombadil explores.
          </p>
          <ol className="steps">
            <li><strong>1. Project</strong> Name the site and save its URL.</li>
            <li><strong>2. Properties</strong> Chat, then keep or edit the spec.</li>
            <li><strong>3. Run</strong> Watch Chrome, then read the trace.</li>
            <li><strong>4. Replay</strong> Reproduce a finished run from its trace.</li>
          </ol>
        </section>
        <div className="grid">
          <form className="card stack" onSubmit={create}>
            <h2>New project</h2>
            <label>
              Name
              <input value={name} onChange={(event) => setName(event.target.value)} required placeholder="Company website" />
            </label>
            <label>
              Description
              <input value={description} onChange={(event) => setDescription(event.target.value)} placeholder="What you want to hold invariant" />
            </label>
            <label>
              First URL
              <input value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://example.com" />
            </label>
            {error ? <p className="alert">{error}</p> : null}
            <div>
              <button className="btn primary" type="submit" disabled={busy}>
                {busy ? "Creating…" : "Create project"}
              </button>
            </div>
          </form>
          <section className="stack">
            <h2>Projects</h2>
            {projects.length === 0 ? <p className="meta">No projects yet.</p> : null}
            <div className="project-list">
              {projects.map((project) => (
                <a className="project-link" key={project.id} href={`/projects/${project.id}`}>
                  <h3>{project.name}</h3>
                  {project.description ? <p className="meta">{project.description}</p> : null}
                  <p className="meta">
                    {project.targetCount ?? 0} URLs · {project.scriptCount ?? 0} scripts · {project.runCount ?? 0} runs
                  </p>
                </a>
              ))}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
