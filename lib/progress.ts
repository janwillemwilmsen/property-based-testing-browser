/** What the agent is doing for a project, for the page to show and to stop. */
type Job = { text: string; startedAt: number; abort: AbortController };

const store = globalThis as typeof globalThis & { __benchJobs?: Map<string, Job> };
const jobs = () => (store.__benchJobs ??= new Map());

export function beginJob(projectId: string): { signal: AbortSignal; report: (text: string) => void; end: () => void } {
  if (jobs().has(projectId)) throw new Error("The agent is still working on your previous message. Wait for it, or stop it.");
  const job: Job = { text: "Inspecting the page.", startedAt: Date.now(), abort: new AbortController() };
  jobs().set(projectId, job);
  return {
    signal: job.abort.signal,
    report: (text) => {
      job.text = text;
    },
    end: () => void jobs().delete(projectId),
  };
}

export function jobStatus(projectId: string): { busy: boolean; text: string; seconds: number } {
  const job = jobs().get(projectId);
  if (!job) return { busy: false, text: "", seconds: 0 };
  return { busy: true, text: job.abort.signal.aborted ? "Stopping." : job.text, seconds: Math.round((Date.now() - job.startedAt) / 1000) };
}

export function stopJob(projectId: string): boolean {
  const job = jobs().get(projectId);
  job?.abort.abort();
  return Boolean(job);
}
