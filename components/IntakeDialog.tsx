"use client";

import { useEffect, useRef, useState } from "react";
import type { Answer, Plan, PlanAnswers, Question } from "@/lib/intake";

function QuestionField({ question, answer, onChange }: { question: Question; answer: Answer; onChange: (answer: Answer) => void }) {
  const pick = (option: string, on: boolean) =>
    onChange({ ...answer, chosen: question.kind === "one" ? (on ? [option] : []) : on ? [...answer.chosen, option] : answer.chosen.filter((item) => item !== option) });
  return (
    <fieldset className="question">
      <legend>{question.text}</legend>
      {question.why ? <p className="hint">{question.why}</p> : null}
      {question.options.map((option) => (
        <label className="check" key={option}>
          <input
            type={question.kind === "one" ? "radio" : "checkbox"}
            name={question.id}
            checked={answer.chosen.includes(option)}
            onChange={(event) => pick(option, event.target.checked)}
          />
          {option}
        </label>
      ))}
      <textarea
        rows={question.kind === "text" ? 3 : 1}
        aria-label={question.kind === "text" ? question.text : `Your own answer: ${question.text}`}
        placeholder={question.kind === "text" ? "Your answer" : "Something else, or more about this"}
        value={answer.text}
        onChange={(event) => onChange({ ...answer, text: event.target.value })}
      />
    </fieldset>
  );
}

const DETAILS: { key: "notTest" | "errors" | "ids" | "values"; label: string; hint: string; example: string }[] = [
  { key: "notTest", label: "What should not be tested", hint: "Parts of the page that the checks can leave out.", example: "The menu and the newsletter" },
  { key: "errors", label: "Known error messages and states", hint: "What should the page show, and when? One per line. The class or attribute of a wrong field helps too.", example: "Empty e-mail: “Enter your e-mail address”\nA wrong field gets the class is-invalid" },
  { key: "ids", label: "IDs or selectors", hint: "One per line, with what it is. The model checks them on the page.", example: "#email is the e-mail field\n[data-testid=total] is the total price" },
  { key: "values", label: "Values to use", hint: "Values that should be accepted or refused, and limits. No real personal data.", example: "Accepted: SAVE10. Refused: OLD5\nAt most 10 items" },
];

export default function IntakeDialog({ plan, thorough, onStart, onHide, onDiscard }: {
  plan: Plan;
  thorough: boolean;
  onStart: (answers: PlanAnswers) => void;
  onHide: () => void;
  onDiscard: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [answers, setAnswers] = useState<PlanAnswers>(
    () =>
      plan.answers ?? {
        questions: {},
        avoid: plan.suggestedAvoid,
        allowSubmit: plan.allowSubmit,
        notTest: "",
        errors: "",
        ids: "",
        values: "",
      },
  );
  const [extra, setExtra] = useState("");
  const set = (patch: Partial<PlanAnswers>) => setAnswers((old) => ({ ...old, ...patch }));

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);

  // What the app suggests comes first; after that the order of the page.
  const buttons = [...new Set([...plan.suggestedAvoid, ...answers.avoid.filter((item) => !plan.buttons.includes(item)), ...plan.buttons])];
  const start = (withAnswers: boolean) =>
    onStart({
      ...answers,
      questions: withAnswers ? answers.questions : {},
      avoid: [...new Set([...answers.avoid, ...extra.split("\n").map((line) => line.trim()).filter(Boolean)])],
    });

  return (
    <dialog ref={dialog} className="modal" aria-labelledby="intake-title" onCancel={(event) => { event.preventDefault(); onHide(); }}>
      <form onSubmit={(event) => { event.preventDefault(); start(true); }} className="intake">
        <div className="modal-head">
          <h2 id="intake-title">{plan.questions.length ? "A few questions first" : "Details for this test"}</h2>
          <button className="btn" type="button" onClick={onHide}>Close</button>
        </div>
        <p className="meta">Your request: “{plan.message}”</p>
        {plan.note ? <p className="meta">{plan.note}</p> : null}
        {plan.understood ? <p><strong>What I understand:</strong> {plan.understood}</p> : null}
        {plan.questions.length ? <p className="meta">Answer what you can. You can leave questions open.</p> : null}

        {plan.questions.map((question) => (
          <QuestionField
            key={question.id}
            question={question}
            answer={answers.questions[question.id] ?? { chosen: [], text: "" }}
            onChange={(answer) => set({ questions: { ...answers.questions, [question.id]: answer } })}
          />
        ))}

        <fieldset className="question">
          <legend>What may the test do?</legend>
          <label className="check">
            <input type="checkbox" checked={answers.allowSubmit} onChange={(event) => set({ allowSubmit: event.target.checked })} />
            Submit forms
          </label>
          <p className="hint">
            {plan.submits.length ? `Buttons that submit a form here: ${plan.submits.map((text) => `“${text}”`).join(", ")}. ` : ""}
            A submit can send real requests. Use it only on a site that you may test. This also changes the setting of the URL.
          </p>
          <p className="field-label">Never click these buttons</p>
          {buttons.length ? (
            <div className="button-list">
              {buttons.map((button) => (
                <label className="check" key={button}>
                  <input
                    type="checkbox"
                    checked={answers.avoid.includes(button)}
                    onChange={(event) => set({ avoid: event.target.checked ? [...answers.avoid, button] : answers.avoid.filter((item) => item !== button) })}
                  />
                  {button}
                </label>
              ))}
            </div>
          ) : null}
          <label>
            Other buttons, one per line, with the exact text
            <textarea rows={1} value={extra} onChange={(event) => setExtra(event.target.value)} />
          </label>
        </fieldset>

        <details open={!plan.questions.length || DETAILS.some(({ key }) => answers[key])}>
          <summary>More details: what not to test, error messages, IDs, values</summary>
          <div className="stack">
            {DETAILS.map(({ key, label, hint, example }) => (
              <label key={key}>
                <span className="field-label">{label}</span>
                <span className="hint">{hint}</span>
                <textarea rows={2} value={answers[key]} placeholder={example} onChange={(event) => set({ [key]: event.target.value })} />
              </label>
            ))}
          </div>
        </details>

        <div className="row intake-actions">
          <button className="btn primary" type="submit">{thorough ? "Start exploring and testing" : "Write the script"}</button>
          {plan.questions.length ? <button className="btn" type="button" onClick={() => start(false)}>Skip the questions</button> : null}
          <button className="btn quiet danger" type="button" onClick={onDiscard}>Discard request</button>
        </div>
      </form>
    </dialog>
  );
}
