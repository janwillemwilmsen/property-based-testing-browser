"use client";

import { blocks, inline, type Inline } from "@/lib/rich";

type OnStep = (step: number) => void;

function Parts({ parts, onStep }: { parts: Inline[]; onStep?: OnStep }) {
  return (
    <>
      {parts.map((part, index) => {
        if (part.kind === "bold") return <strong key={index}>{part.text}</strong>;
        if (part.kind === "code") return <code key={index}>{part.text}</code>;
        if (part.kind === "step") {
          return onStep ? (
            <button key={index} type="button" className="step-link" onClick={() => onStep(part.step)}>step {part.step}</button>
          ) : (
            <span key={index}>step {part.step}</span>
          );
        }
        return <span key={index}>{part.text}</span>;
      })}
    </>
  );
}

/** One line of text in which steps are links. */
export function Line({ text, onStep }: { text: string; onStep?: OnStep }) {
  return <Parts parts={inline(text)} onStep={onStep} />;
}

export default function Rich({ text, onStep }: { text: string; onStep?: OnStep }) {
  return (
    <div className="rich">
      {blocks(text).map((block, index) => {
        if (block.kind === "code") return <pre key={index} className="preview">{block.text}</pre>;
        if (block.kind === "heading") return <h4 key={index}><Parts parts={block.inline} onStep={onStep} /></h4>;
        if (block.kind === "list") {
          const items = block.items.map((item, at) => <li key={at}><Parts parts={item} onStep={onStep} /></li>);
          return block.ordered ? <ol key={index}>{items}</ol> : <ul key={index}>{items}</ul>;
        }
        return <p key={index}><Parts parts={block.inline} onStep={onStep} /></p>;
      })}
    </div>
  );
}
