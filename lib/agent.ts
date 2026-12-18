import { addMessage, createScript, updateScript, createTarget, getProject, getPlan, getRun, getScript, listSkillToggles, listTargets, listViolations, readLlmSettings, recentMessages, updatePlan, updateTarget } from "./db";
import { parseAbout, readAbout, writeAbout, type About } from "./about";
import { explore } from "./explore";
import { inspectUrl } from "./inspect";
import { composeRequest, forbidden, parseAnswers } from "./intake";
import { resolveLlm, type LlmMode } from "./llm";
import { callModel, LIMITS } from "./llm-call";
import { beginJob } from "./progress";
import { systemPrompt } from "./prompt";
import { checkNames } from "./results";
import { reportPrompt } from "./report";
import { needsReview, parseVerdicts, removedChecks, reviewPrompt, trialReport, type Trial, type Verdict } from "./review";
import { hasActiveRun, readSteps } from "./runner";
import { describeScope, modelSpecProblem, readAvoid, readFocus, writeAvoid, writeFocus } from "./scope";
import { draftSkillPrompt } from "./skills";
import { evidenceLine, fieldLines, focusFor, generateSpec, unknownFocus } from "./specgen";
import { startTest, waitForRun } from "./start";
import type { PageFacts, Project, Script, Target } from "./types";
import { normalizeTarget } from "./urls";
import { validateSpec } from "./validate";

export function currentLlm() {
  return resolveLlm(readLlmSettings(), process.env);
}

export function llmMode(): LlmMode {
  return currentLlm().mode;
}

export function wantsDraft(message: string, hasUrl: boolean): boolean {
  if (hasUrl) return true;
  return /\b(propos|propert|test|inspect|look|check|spec|draft|explor|invariant|page|site|url|bombadil|hegel|run)\b/i.test(
    message,
  );
}

function urlIn(message: string): string | null {
  const match = message.match(/https?:\/\/[^\s)]+/i);
  return match ? match[0].replace(/[.,;]+$/, "") : null;
}

/** The saved URL that a message is about. A URL in the message is saved first. */
export function targetFor(projectId: string, message: string, targetId: string): { target: Target | null; named: boolean } {
  const found = urlIn(message);
  const targets = listTargets(projectId);
  if (found) {
    const normalized = normalizeTarget(found);
    return { target: targets.find((item) => item.originUrl === normalized.originUrl) ?? createTarget({ projectId, ...normalized }), named: true };
  }
  return { target: targets.find((item) => item.id === targetId) ?? targets[targets.length - 1] ?? null, named: false };
}

type Draft = { reply: string; title: string; intent: string; code: string; focus?: string[]; avoid?: string[]; about?: About[]; verdicts?: Verdict[] };

const texts = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.trim() !== "").slice(0, 30) : [];

const withLines = (draft: Draft): string => {
  const names = checkNames(draft.code);
  const about = (draft.about?.length ? draft.about : readAbout(draft.code)).filter((item) => names.includes(item.check));
  return writeFocus(writeAvoid(writeAbout(draft.code, about), draft.avoid ?? []), draft.focus ?? []);
};

const TRIAL_TIME = "45s";

/** Runs a saved script once and reads what came out of it. */
async function tryScript(project: Project, target: Target, script: Script, signal: AbortSignal): Promise<Trial> {
  const started = await startTest({ project, target, scriptId: script.id, code: script.code, timeLimit: TRIAL_TIME });
  const run = await waitForRun(started.id, signal);
  return {
    summary: run.summary,
    results: run.results,
    failures: listViolations(run.id).map((item) => ({ check: item.propertySlug, message: item.message, state: item.stateIndex })),
    error: run.status === "done" && run.results ? "" : `${run.summary}\n${run.log.slice(-1500)}`,
  };
}

function parseModel(text: string): Draft | null {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      const parsed = JSON.parse(candidate.slice(start, end + 1)) as Partial<Draft>;
      if (typeof parsed.code === "string") {
        return {
          reply: String(parsed.reply ?? "").slice(0, 4000),
          title: String(parsed.title ?? "Proposed properties").slice(0, 80),
          intent: String(parsed.intent ?? "").slice(0, 500),
          code: parsed.code,
          focus: texts(parsed.focus),
          avoid: texts(parsed.avoid),
          about: parseAbout(parsed.about),
          verdicts: parseVerdicts(parsed.verdicts),
        };
      }
    } catch {
      // try a typescript fence below
    }
  }
  const ts = text.match(/```(?:ts|typescript)\s*([\s\S]*?)```/);
  if (!ts) return null;
  return {
    reply: text.replace(/```[\s\S]*?```/g, "").trim().slice(0, 1500),
    title: "Proposed properties",
    intent: "",
    code: ts[1],
  };
}

type ChatResult = { script: Script | null; target: Target | null; llm: LlmMode };

/** `thorough`: explore the page first, then try the script and correct it once. */
export async function chat(projectId: string, message: string, targetId = "", thorough = false): Promise<ChatResult> {
  const job = beginJob(projectId);
  try {
    return await answer(projectId, message, targetId, thorough, job);
  } finally {
    job.end();
  }
}

// After this time the page may have changed, and it is inspected again.
const FACTS_AGE = 15 * 60_000;

/** Starts a plan with the answers of the person. They win over the model. */
export async function startPlan(projectId: string, planId: string, raw: unknown, thorough: boolean): Promise<ChatResult> {
  const found = getPlan(planId);
  if (!found || found.plan.projectId !== projectId) throw new Error("Unknown plan");
  const { plan, facts } = found;
  if (plan.status !== "open") throw new Error("These questions were already answered");
  const answers = parseAnswers(raw, plan);
  const job = beginJob(projectId);
  try {
    updatePlan(planId, { status: "started", answers });
    const target = listTargets(projectId).find((item) => item.id === plan.targetId);
    if (!target) throw new Error("The URL of this request was deleted");
    if (target.allowSubmit !== answers.allowSubmit) updateTarget(projectId, target.id, { allowSubmit: answers.allowSubmit });
    const fresh = facts.inspectedVia === "chrome" && !facts.blocked && Date.now() - Date.parse(plan.createdAt) < FACTS_AGE;
    return await answer(projectId, composeRequest(plan, answers), plan.targetId, thorough, job, { avoid: answers.avoid, facts: fresh ? facts : null });
  } catch (error) {
    updatePlan(planId, { status: "open" }); // the answers are kept for another try
    throw error;
  } finally {
    job.end();
  }
}

async function answer(
  projectId: string,
  message: string,
  targetId: string,
  thorough: boolean,
  job: ReturnType<typeof beginJob>,
  plan: { avoid: string[]; facts: PageFacts | null } | null = null,
): Promise<ChatResult> {
  const project = getProject(projectId);
  if (!project) throw new Error("Project not found");
  const trimmed = message.trim().slice(0, plan ? 20_000 : 4000);
  if (!trimmed) throw new Error("Write a message first");

  const about = plan ? { target: listTargets(projectId).find((item) => item.id === targetId) ?? null, named: true } : targetFor(projectId, trimmed, targetId);
  let target = about.target;
  addMessage({ projectId, role: "user", content: trimmed });

  if (!target || !wantsDraft(trimmed, about.named)) {
    const hint = target
      ? `This project already has ${target.originUrl}. Ask me to inspect it and propose properties.`
      : "Add a URL in the targets column, or paste one in the chat, and ask for properties.";
    addMessage({
      projectId,
      role: "assistant",
      content: `I can inspect a page, propose Bombadil properties, and leave them in the script editor for you to run.\n\n${hint}\n\nThe drafting rules come from the Hegel skill (property evidence, pinned values, reject checks). The scripts themselves are Bombadil specs, not Hegel library tests.`,
    });
    return { script: null, target, llm: llmMode() };
  }

  const never = plan?.avoid ?? [];
  const facts = plan?.facts ?? (await inspectUrl(target.originUrl, project, (button) => never.includes(button) || forbidden(trimmed, button)));
  if (facts.inspectedVia !== "none" && !facts.blocked && facts.finalUrl !== target.finalUrl) {
    target = updateTarget(projectId, target.id, { finalUrl: facts.finalUrl }) ?? target;
  }
  const scope = { pageOnly: target.pageOnly, allowSubmit: target.allowSubmit };
  const skills = draftSkillPrompt(trimmed, listSkillToggles());
  const local = generateSpec(facts, scope);
  const stopIfAsked = () => {
    if (job.signal.aborted) throw new Error("Stopped. Nothing was saved.");
  };
  stopIfAsked();
  const llm = currentLlm();
  const mode = llm.mode;
  let draft: Draft = {
    reply: "",
    title: local.title,
    intent: local.intent,
    code: writeFocus(writeAvoid(local.code, never), focusFor(facts, trimmed)),
  };
  let note = "";
  const extra: string[] = [];
  let review: { system: string; prompt: string; check: (draft: Draft | null) => string | null; llm: ReturnType<typeof currentLlm> } | null = null;

  if (mode === "stub") {
    note =
      "No model is configured, so this spec was written by the local Hegel-guided generator. Add a provider under Settings, or set ANTHROPIC_API_KEY or OPENAI_API_KEY.";
    draft.reply = [
      evidenceLine(facts),
      "",
      "I used that inspection as the evidence. Each export is one property: pin the values we actually saw when this host has no other path to visit, keep a weaker structural check otherwise, and reject a not-found landing.",
      "",
      note,
    ].join("\n");
  } else {
    const history = recentMessages(projectId, 6)
      .filter((item) => item.role === "user")
      .map((item) => item.content)
      .join("\n");
    let explored = "";
    if (thorough && !facts.blocked && facts.inspectedVia === "chrome" && !hasActiveRun()) {
      try {
        const exploration = await explore({
          url: target.originUrl,
          access: project,
          scope,
          avoid: never,
          request: history,
          llm,
          signal: job.signal,
          onProgress: job.report,
        });
        explored = exploration.log;
        extra.push(`Before writing, the model tried ${exploration.steps} steps on the page. ${exploration.note}`.trim());
      } catch (error) {
        stopIfAsked();
        extra.push(`Exploring the page failed (${error instanceof Error ? error.message : "unknown reason"}), so the script rests on the inspection alone.`);
      }
    }
    job.report("Writing the script. Waiting for the model.");
    const userPrompt = [
      `Project: ${project.name}`,
      `Target URL: ${target.originUrl}`,
      `Allow pattern: ${target.allowUrl}`,
      `Scope: ${describeScope(scope)}`,
      evidenceLine(facts),
      fieldLines(facts),
      facts.bodySample ? `Body sample: ${facts.bodySample}` : "",
      explored
        ? `What you did on the page before this, and what happened. The control numbers are only for this log: never use them in the spec.\n\n${explored}`
        : "",
      `Earlier user messages:\n${history}`,
      `Latest request: ${trimmed}`,
      "Write the JSON spec now.",
    ]
      .filter(Boolean)
      .join("\n\n");
    try {
      const system = `${systemPrompt(scope)}\n\n${skills.text}`;
      const check = (candidate: Draft | null) =>
        candidate
          ? validateSpec(candidate.code) ?? modelSpecProblem(candidate.code, scope) ?? (explored ? null : unknownFocus(facts, candidate.focus ?? []))
          : "The model did not return a spec";
      let parsed = parseModel(await callModel(llm, system, userPrompt, LIMITS, job.signal));
      let problem = check(parsed);
      if (problem) {
        // One more try with the reason, before falling back to the local spec.
        const retry = `${userPrompt}\n\nYour previous answer was refused: ${problem}. Write the complete JSON again without that problem.${parsed ? `\n\nPrevious code:\n${parsed.code}` : ""}`;
        parsed = parseModel(await callModel(llm, system, retry, LIMITS, job.signal));
        problem = check(parsed);
      }
      if (!parsed || problem) {
        note = `The model replied, but the spec was not usable (${problem}). Saved the local generator's spec instead.`;
        draft.reply = `${evidenceLine(facts)}\n\n${note}`;
      } else {
        // What the person said holds, also when the model forgets it.
        parsed.avoid = [...new Set([...never, ...(parsed.avoid ?? [])])];
        draft = { ...parsed, code: withLines(parsed) };
        review = { system, prompt: userPrompt, check, llm };
        draft.reply = `${evidenceLine(facts)}\n\n${parsed.reply}\n\nDrafted by ${llm.label}${llm.model ? ` (${llm.model})` : ""}.`;
      }
    } catch (error) {
      stopIfAsked();
      const reason = error instanceof Error ? error.message : "model request failed";
      note = `The model request failed (${reason}). Saved the local generator's spec instead.`;
      draft.reply = `${evidenceLine(facts)}\n\n${note}`;
    }
  }

  const problem = validateSpec(draft.code);
  if (problem) {
    review = null;
    draft.code = writeAvoid(local.code, never);
    draft.title = local.title;
    draft.intent = local.intent;
    draft.reply = `${evidenceLine(facts)}\n\nThe draft failed a check (${problem}). Saved the local generator's spec instead.`;
  }

  let script = createScript({
    projectId,
    title: draft.title || local.title,
    intent: draft.intent || local.intent,
    code: draft.code,
    status: "proposed",
    source: mode === "stub" || note ? "stub" : "agent",
  });

  if (review && thorough && !job.signal.aborted) {
    try {
      const trial = await tryAndCorrect({ project, target, script, draft, review, job });
      script = trial.script;
      extra.push(trial.report);
    } catch (error) {
      const reason = job.signal.aborted ? "you stopped it" : error instanceof Error ? error.message : "unknown reason";
      extra.push(`The trial run did not finish (${reason}). The script below was not corrected.`);
    }
  }

  const skillNote = skills.used.length
    ? `Skills used: ${skills.used.join(", ")}${mode === "stub" ? " (local generator; the skill files were not sent to a model)" : ""}.`
    : "Skills used: none. Disabled skills contributed only a one-line fallback.";
  if (facts.blocked) draft.reply = `${facts.note}\n\n${draft.reply}`;
  const opened = facts.revealed.map((item) => `"${item.button}"${item.leavesPage ? " (goes to another page)" : ""}`);
  if (opened.length) extra.push(`To find hidden fields, the inspection clicked: ${opened.join(", ")}.`);
  const focus = readFocus(script.code);
  extra.push(
    focus.length
      ? `Focus: the run only clicks and types in the part with ${focus.map((item) => `"${item}"`).join(", ")}, and in dialogs that open. Change the "// focus:" line in the script to change that.`
      : "Focus: the whole page. Ask for a specific form or part to limit the clicks to it.",
  );
  const avoid = readAvoid(script.code);
  if (avoid.length) extra.push(`Avoid: the run never clicks ${avoid.map((item) => `"${item}"`).join(", ")}. Change the "// avoid:" line in the script to change that.`);
  extra.push(`Scope of a run: ${describeScope(scope)}. The app enforces this. Change it under the URL.`, skillNote);

  addMessage({
    projectId,
    role: "assistant",
    content: [draft.reply, ...extra].join("\n\n"),
    scriptId: script.id,
    skills: skills.used,
  });
  return { script, target, llm: mode };
}

/**
 * Changes the script of a run as the person asks, with what that run showed.
 * The result is a new script. Without a usable answer, nothing changes.
 */
export async function revise(projectId: string, runId: string, message: string): Promise<ChatResult> {
  const job = beginJob(projectId);
  try {
    const project = getProject(projectId);
    const run = getRun(runId);
    const request = message.trim().slice(0, 4000);
    if (!request) throw new Error("Say what should change");
    if (!project || !run || run.projectId !== projectId) throw new Error("Unknown run");
    const old = run.scriptId ? getScript(run.scriptId) : null;
    if (!old) throw new Error("The script of this run was deleted, so it cannot be changed");
    const target = listTargets(projectId).find((item) => item.id === run.targetId);
    if (!target) throw new Error("The URL of this run was deleted, so the script cannot be tried");
    const llm = currentLlm();
    if (llm.mode === "stub") throw new Error("Changing a script needs a model. Add a provider under Settings.");
    addMessage({ projectId, role: "user", content: request });

    const scope = { pageOnly: target.pageOnly, allowSubmit: target.allowSubmit };
    const skills = draftSkillPrompt(request, listSkillToggles());
    const system = `${systemPrompt(scope)}\n\n${skills.text}`;
    const before: Draft = { reply: "", title: old.title, intent: old.intent, code: old.code, focus: readFocus(old.code), avoid: readAvoid(old.code), about: readAbout(old.code) };
    const say = (content: string, scriptId?: string) => addMessage({ projectId, role: "assistant", content, scriptId, skills: skills.used });
    const failed = (reason: string): ChatResult => {
      say(`The script was not changed, because ${reason}. "${old.title}" is still as it was.`);
      return { script: null, target, llm: llm.mode };
    };
    try {
      const facts = await inspectUrl(target.originUrl, project, (button) => before.avoid?.includes(button) || forbidden(request, button));
      job.report("Changing the script. Waiting for the model.");
      const prompt = [
        `Target URL: ${target.originUrl}`,
        `Scope: ${describeScope(scope)}`,
        evidenceLine(facts),
        fieldLines(facts),
        `You are changing an existing spec. This is it:\n${old.code}`,
        `What its last run showed:\n${reportPrompt({ run, violations: listViolations(run.id), steps: readSteps(run.id) }, request)}`,
        `The change that the person wants: ${request}`,
        "Make that change and keep everything else: the other checks, their names and their _tested companions, the typing, the focus and the avoid list. Never weaken another check to make it pass. If the old spec registers custom actions or its own clicks, it may keep those. Write the complete JSON spec now. In \"reply\", say what you changed.",
      ].filter(Boolean).join("\n\n");
      const check = (draft: Draft | null) =>
        draft ? validateSpec(draft.code) ?? modelSpecProblem(draft.code, scope, old.code) : "the model did not return a spec";
      let parsed = parseModel(await callModel(llm, system, prompt, LIMITS, job.signal));
      let problem = check(parsed);
      if (problem) {
        parsed = parseModel(await callModel(llm, system, `${prompt}\n\nYour previous answer was refused: ${problem}. Write the complete JSON again without that problem.`, LIMITS, job.signal));
        problem = check(parsed);
      }
      if (!parsed || problem) return failed(`the answer of the model was not usable (${problem})`);
      const draft = keepFrom(before, parsed);
      const script = createScript({
        projectId,
        title: `${old.title.replace(/ \(changed\)$/, "").slice(0, 70)} (changed)`,
        intent: draft.intent || old.intent,
        code: withLines(draft),
        status: "proposed",
        source: "agent",
      });
      let final = script;
      let tried: string;
      try {
        const trial = await tryAndCorrect({ project, target, script, draft, review: { system, prompt, check, llm }, job });
        final = trial.script;
        tried = trial.report;
      } catch (error) {
        tried = `The trial run did not finish (${job.signal.aborted ? "you stopped it" : error instanceof Error ? error.message : "unknown reason"}).`;
      }
      const gone = removedChecks(checkNames(old.code), checkNames(final.code));
      say(
        [
          parsed.reply,
          gone.length ? `Checks of the old script that are gone or renamed: ${gone.join(", ")}.` : "",
          tried,
          `This is a new script. "${old.title}" is still as it was.`,
        ].filter(Boolean).join("\n\n"),
        final.id,
      );
      return { script: final, target, llm: llm.mode };
    } catch (error) {
      return failed(job.signal.aborted ? "you stopped it" : `of a problem: ${error instanceof Error ? error.message : "unknown reason"}`);
    }
  } finally {
    job.end();
  }
}

/** The next version of a draft keeps what the model left out. The avoid list only grows. */
function keepFrom(old: Draft, next: Draft): Draft {
  return {
    ...next,
    focus: next.focus?.length ? next.focus : old.focus,
    avoid: [...new Set([...(old.avoid ?? []), ...(next.avoid ?? [])])],
    about: [...(next.about ?? []), ...(old.about ?? []).filter((item) => !next.about?.some((other) => other.check === item.check))],
  };
}

/** A trial run, one correction by the model, and a second run to see if it helped. */
async function tryAndCorrect(input: {
  project: Project;
  target: Target;
  script: Script;
  draft: Draft;
  review: { system: string; prompt: string; check: (draft: Draft | null) => string | null; llm: ReturnType<typeof currentLlm> };
  job: ReturnType<typeof beginJob>;
}): Promise<{ script: Script; report: string }> {
  const { project, target, script, draft, review, job } = input;
  job.report(`Trying the script for ${TRIAL_TIME}.`);
  const first = await tryScript(project, target, script, job.signal);
  const report = (rest: Partial<Parameters<typeof trialReport>[0]>) =>
    trialReport({ first, last: first, corrected: false, verdicts: [], removed: [], note: "", ...rest });
  if (!needsReview(first)) return { script, report: report({}) };

  job.report("Judging the results of the trial run. Waiting for the model.");
  let corrected: Draft | null;
  try {
    corrected = parseModel(await callModel(review.llm, review.system, `${review.prompt}\n\n${reviewPrompt(script.code, first)}`, LIMITS, job.signal));
  } catch (error) {
    if (job.signal.aborted) throw error;
    return { script, report: report({ note: `The correction failed (${error instanceof Error ? error.message : "unknown reason"}), so this is the first version.` }) };
  }
  const problem = corrected && !corrected.focus?.length ? review.check({ ...corrected, focus: draft.focus }) : review.check(corrected);
  if (!corrected || problem) return { script, report: report({ note: `The correction was not usable (${problem}), so this is the first version.` }) };
  const code = withLines(keepFrom(draft, corrected));
  const verdicts = corrected.verdicts ?? [];
  if (code === script.code) return { script, report: report({ verdicts }) };

  job.report(`Trying the corrected script for ${TRIAL_TIME}.`);
  const next = updateScript(project.id, script.id, { code }) ?? script;
  let last: Trial;
  try {
    last = await tryScript(project, target, next, job.signal);
  } catch (error) {
    return { script: next, report: report({ verdicts, note: `The script was corrected after this run, but the second run did not finish (${job.signal.aborted ? "you stopped it" : error instanceof Error ? error.message : "unknown reason"}).` }) };
  }
  if (last.error && !first.error) {
    const back = updateScript(project.id, script.id, { code: script.code }) ?? script;
    return { script: back, report: report({ note: "The corrected version did not run, so this is the first version." }) };
  }
  return {
    script: next,
    report: trialReport({ first, last, corrected: true, verdicts, removed: removedChecks(checkNames(script.code), checkNames(code)), note: "" }),
  };
}
