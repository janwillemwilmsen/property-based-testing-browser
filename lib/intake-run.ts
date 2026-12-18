import { currentLlm, targetFor, wantsDraft } from "./agent";
import { createPlan, getProject, listScripts, openPlan, updatePlan } from "./db";
import { inspectUrl } from "./inspect";
import { buttonsOf, forbidden, INTAKE_SYSTEM, parseIntake, plainIntake, type Intake, type Plan } from "./intake";
import { callModel, LIMITS } from "./llm-call";
import { beginJob } from "./progress";
import { describeScope, readAvoid } from "./scope";
import { evidenceLine, fieldLines } from "./specgen";

/**
 * Looks at the page and decides what is unclear in a request. `always` gives
 * the person the form with details, also when nothing is unclear. Returns null
 * when the message does not ask for a test.
 */
export async function makePlan(projectId: string, message: string, targetId: string, always: boolean): Promise<Plan | null> {
  const project = getProject(projectId);
  if (!project) throw new Error("Project not found");
  const text = message.trim().slice(0, 4000);
  if (!text) throw new Error("Write a message first");
  const { target, named } = targetFor(projectId, text, targetId);
  if (!target || (!always && !wantsDraft(text, named))) return null;
  const job = beginJob(projectId);
  try {
    job.report("Looking at the page, to see what is unclear.");
    const avoided = listScripts(projectId).flatMap((script) => readAvoid(script.code));
    const facts = await inspectUrl(target.originUrl, project, (button) => forbidden(text, button) || avoided.includes(button));
    const buttons = buttonsOf(facts);
    const llm = currentLlm();
    let intake: Intake | null = null;
    let note = "";
    if (facts.blocked || facts.inspectedVia === "none") note = `The page could not be read well, so these questions are general. ${facts.note}`;
    if (llm.mode !== "stub") {
      job.report("Checking if the request is clear. Waiting for the model.");
      try {
        const prompt = [
          `The request: ${text}`,
          `URL: ${target.originUrl}`,
          `Scope: ${describeScope(target)}`,
          evidenceLine(facts),
          fieldLines(facts),
          facts.h1s.length ? `Headings: ${JSON.stringify(facts.h1s)}` : "",
          facts.bodySample ? `Body sample: ${facts.bodySample}` : "",
        ].filter(Boolean).join("\n\n");
        intake = parseIntake(await callModel(llm, INTAKE_SYSTEM, prompt, LIMITS, job.signal), buttons);
        if (!intake) note ||= "The questions of the model could not be read, so these are general.";
      } catch (error) {
        if (!job.signal.aborted) note ||= `The model could not say what is unclear (${error instanceof Error ? error.message : "unknown reason"}), so these questions are general.`;
      }
    }
    if (job.signal.aborted) throw new Error("Stopped. Nothing was tested.");
    intake ??= plainIntake(text, facts);
    const old = openPlan(projectId);
    if (old) updatePlan(old.id, { status: "discarded" });
    return createPlan(
      {
        projectId,
        targetId: target.id,
        message: text,
        asks: always || intake.questions.length > 0,
        understood: intake.understood,
        questions: intake.questions,
        buttons,
        submits: [...new Set([...facts.submitTexts, ...facts.revealed.flatMap((item) => item.submits ?? [])])].filter(Boolean),
        suggestedAvoid: [...new Set([...intake.avoid, ...buttons.filter((button) => forbidden(text, button) || avoided.includes(button))])],
        allowSubmit: target.allowSubmit,
        note,
      },
      facts,
    );
  } finally {
    job.end();
  }
}
