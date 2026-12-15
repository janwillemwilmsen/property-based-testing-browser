import { addMessage, createScript, createTarget, getProject, getRun, listSkillToggles, listTargets, listViolations, readLlmSettings, recentMessages } from "./db";
import { inspectUrl } from "./inspect";
import { completeWithLlm, resolveLlm, type LlmMode } from "./llm";
import { draftSkillPrompt, investigateSkillPrompt } from "./skills";
import { evidenceLine, generateSpec } from "./specgen";
import type { PageFacts, Script, Target } from "./types";
import { normalizeTarget } from "./urls";
import { validateSpec } from "./validate";

const SYSTEM = `You draft Bombadil browser specifications for a local workbench.

Bombadil (Antithesis) explores a website and checks temporal properties. You are not writing @hegeldev/hegel library tests and not Playwright tests. Follow the skill text appended after this message. Where a skill is disabled, follow only its one-line fallback.

Bombadil syntax you may use, and nothing else:
- import { always, eventually, now, next } from "@antithesishq/bombadil"
- import { extract } from "@antithesishq/bombadil/browser"
- export * from "@antithesishq/bombadil/browser/defaults"
- const title = extract((state) => state.document.title ?? "")
- Cells are read as title.current. state.document and state.window are available inside extract. Do not guess other state fields.
- export const hasTitle = always(() => eventually(() => title.current.trim() !== "").within(5, "seconds"))
- Pin an observed value the same way, so the first blank frame is not a violation: always(() => eventually(() => title.current.trim() === "Observed").within(5, "seconds"))
- eventually(() => bodyTextLength.current > 20).within(5, "seconds")
- now(() => condition).implies(...)
- Formula methods: .and .or .not .implies .within

Do not export raw cells, strings, or helpers. Do not export from "@antithesishq/bombadil/browser/defaults/actions" (that module exports cells Bombadil rejects). Do not import Node, Playwright, fast-check, or @hegeldev/hegel.

Reply with one JSON object and no markdown fence:
{"reply":"short explanation citing the evidence","title":"short script title","intent":"one sentence","code":"the full typescript module"}`;

export function currentLlm() {
  return resolveLlm(readLlmSettings(), process.env);
}

export function llmMode(): LlmMode {
  return currentLlm().mode;
}

function wantsDraft(message: string, hasUrl: boolean): boolean {
  if (hasUrl) return true;
  return /\b(propos|propert|test|inspect|look|check|spec|draft|explor|invariant|page|site|url|bombadil|hegel|run)\b/i.test(
    message,
  );
}

function urlIn(message: string): string | null {
  const match = message.match(/https?:\/\/[^\s)]+/i);
  return match ? match[0].replace(/[.,;]+$/, "") : null;
}

type Draft = { reply: string; title: string; intent: string; code: string };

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

export async function chat(projectId: string, message: string): Promise<{
  script: Script | null;
  target: Target | null;
  llm: LlmMode;
}> {
  const project = getProject(projectId);
  if (!project) throw new Error("Project not found");
  const trimmed = message.trim().slice(0, 4000);
  if (!trimmed) throw new Error("Write a message first");

  const found = urlIn(trimmed);
  const normalized = found ? normalizeTarget(found) : null;
  addMessage({ projectId, role: "user", content: trimmed });

  let target: Target | null = null;
  if (normalized) {
    const existing = listTargets(projectId).find((item) => item.originUrl === normalized.originUrl);
    target = existing ?? createTarget({ projectId, ...normalized });
  } else {
    const targets = listTargets(projectId);
    target = targets[targets.length - 1] ?? null;
  }

  if (!target || !wantsDraft(trimmed, Boolean(found))) {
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

  const facts = await inspectUrl(target.originUrl, {
    headers: project.headers,
    cookies: project.cookies,
    headless: project.headless,
    userAgentMode: project.userAgentMode,
    userAgent: project.userAgent,
  });
  const skills = draftSkillPrompt(trimmed, listSkillToggles());
  const local = generateSpec(facts);
  const llm = currentLlm();
  const mode = llm.mode;
  let draft: Draft = {
    reply: "",
    title: local.title,
    intent: local.intent,
    code: local.code,
  };
  let note = "";

  if (mode === "stub") {
    note =
      "No model is configured, so this spec was written by the local Hegel-guided generator. Add a provider under Settings, or set ANTHROPIC_API_KEY or OPENAI_API_KEY.";
    draft.reply = [
      evidenceLine(facts),
      "",
      "I used that inspection as the evidence. Each export is one property: pin the values we actually saw when this host has no other path to visit, keep a weaker structural check otherwise, and reject a not-found landing. Bombadil's default properties stay exported.",
      "",
      note,
    ].join("\n");
  } else {
    const history = recentMessages(projectId, 6)
      .filter((item) => item.role === "user")
      .map((item) => item.content)
      .join("\n");
    const userPrompt = [
      `Project: ${project.name}`,
      `Target URL: ${target.originUrl}`,
      `Allow pattern: ${target.allowUrl}`,
      evidenceLine(facts),
      facts.bodySample ? `Body sample: ${facts.bodySample}` : "",
      `Earlier user messages:\n${history}`,
      `Latest request: ${trimmed}`,
      "Write the JSON spec now.",
    ]
      .filter(Boolean)
      .join("\n\n");
    try {
      const raw = await completeWithLlm(llm, `${SYSTEM}\n\n${skills.text}`, userPrompt);
      const parsed = parseModel(raw);
      const problem = parsed ? validateSpec(parsed.code) : "The model did not return a spec";
      if (!parsed || problem) {
        note = `The model replied, but the spec was not usable (${problem}). Saved the local generator's spec instead.`;
        draft.reply = `${evidenceLine(facts)}\n\n${note}`;
      } else {
        draft = parsed;
        draft.reply = `${evidenceLine(facts)}\n\n${parsed.reply}\n\nDrafted by ${llm.label}${llm.model ? ` (${llm.model})` : ""}.`;
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : "model request failed";
      note = `The model request failed (${reason}). Saved the local generator's spec instead.`;
      draft.reply = `${evidenceLine(facts)}\n\n${note}`;
    }
  }

  const problem = validateSpec(draft.code);
  if (problem) {
    draft.code = local.code;
    draft.title = local.title;
    draft.intent = local.intent;
    draft.reply = `${evidenceLine(facts)}\n\nThe draft failed a check (${problem}). Saved the local generator's spec instead.`;
  }

  const skillNote = skills.used.length
    ? `Skills used: ${skills.used.join(", ")}${mode === "stub" ? " (local generator; the skill files were not sent to a model)" : ""}.`
    : "Skills used: none. Disabled skills contributed only a one-line fallback.";
  if (facts.blocked) draft.reply = `${facts.note}\n\n${draft.reply}`;
  draft.reply = `${draft.reply}\n\n${skillNote}`;

  const script = createScript({
    projectId,
    title: draft.title || local.title,
    intent: draft.intent || local.intent,
    code: draft.code,
    status: "proposed",
    source: mode === "stub" || note ? "stub" : "agent",
  });
  addMessage({ projectId, role: "assistant", content: draft.reply, scriptId: script.id, skills: skills.used });
  return { script, target, llm: mode };
}

export async function explainRun(runId: string): Promise<{ content: string; skills: string[] }> {
  const run = getRun(runId);
  if (!run) throw new Error("Unknown run");
  const violations = listViolations(runId);
  const skills = investigateSkillPrompt(listSkillToggles());
  const brief = [
    `Run ${run.id} ${run.mode} ${run.status} exit ${run.exitCode ?? "unknown"}.`,
    run.summary,
    run.originUrl,
    violations.map((item) => `${item.propertySlug} at state ${item.stateIndex}: ${item.message}`).join("\n") || "No parsed violations.",
    run.log.slice(-2000),
  ].join("\n");
  let content: string;
  const llm = currentLlm();
  if (llm.mode === "stub") {
    content = [
      skills.used.length
        ? "No model is configured, so this is a short reading of the run rather than the investigating skill applied by a model."
        : skills.text,
      brief,
      skills.used.length ? `Skills used: ${skills.used.join(", ")} (not sent to a model).` : "Skills used: none.",
    ].join("\n\n");
  } else {
    try {
      const answer = await completeWithLlm(
        llm,
        `Explain a Bombadil run for the person who owns the site. ${skills.text}`,
        brief,
      );
      content = `${answer}\n\nSkills used: ${skills.used.join(", ") || "none"}.`;
    } catch (error) {
      const reason = error instanceof Error ? error.message : "model request failed";
      content = `The model request failed (${reason}).\n\n${brief}\n\nSkills used: ${skills.used.join(", ") || "none"}.`;
    }
  }
  addMessage({ projectId: run.projectId, role: "assistant", content, skills: skills.used });
  return { content, skills: skills.used };
}
