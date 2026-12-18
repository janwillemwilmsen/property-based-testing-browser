// Shared by the expressions below. All of it runs inside the page.
export const HELPERS = `
  const clean = (text, max) => (text || "").replace(/\\s+/g, " ").trim().slice(0, max);
  const controls = [];
  const visit = (root, shadow) => {
    for (const el of root.querySelectorAll("*")) {
      if (el.matches("input, textarea, select, button")) controls.push([el, shadow]);
      if (el.shadowRoot) visit(el.shadowRoot, true);
    }
  };
  visit(document, false);

  const TEST_ATTRIBUTES = ["data-testid", "data-test-id", "data-test", "data-cy", "data-qa", "data-automation-id"];
  const quote = (text) => '"' + text.replace(/["\\\\]/g, "\\\\$&") + '"';
  // A selector that should survive a reload. Ids with digits are often random.
  const selectorFor = (el) => {
    const tag = el.localName;
    for (const name of TEST_ATTRIBUTES) {
      const value = el.getAttribute(name);
      if (value) return tag + "[" + name + "=" + quote(value) + "]";
    }
    if (el.name) return tag + "[name=" + quote(el.name) + "]";
    if (/^[A-Za-z][A-Za-z_-]*$/.test(el.id)) return "#" + el.id;
    const typed = tag + (el.getAttribute("type") ? "[type=" + quote(el.type) + "]" : "");
    return document.querySelectorAll(typed).length === 1 ? typed : "";
  };
  const labelFor = (el) => {
    const by = (el.getAttribute("aria-labelledby") || "").split(" ").filter(Boolean)
      .map((id) => document.getElementById(id)?.textContent || "").join(" ");
    return clean(el.getAttribute("aria-label") || by || el.labels?.[0]?.innerText || el.title, 80);
  };
  const forms = [...document.forms];
  const isSubmit = (el) => Boolean(el.form) && /^(submit|image)$/.test(el.type);
  const fields = controls
    .filter(([el]) => el.localName !== "button" && !/^(hidden|submit|image|button|reset)$/.test(el.type))
    .slice(0, 60)
    .map(([el, shadow]) => ({
      form: forms.indexOf(el.form),
      type: el.localName === "input" ? el.type : el.localName,
      label: labelFor(el),
      name: el.name || "",
      selector: selectorFor(el),
      placeholder: clean(el.placeholder, 60),
      required: Boolean(el.required) || el.getAttribute("aria-required") === "true",
      maxLength: el.maxLength > 0 ? el.maxLength : null,
      pattern: clean(el.getAttribute("pattern"), 120),
      options: el.localName === "select" ? [...el.options].slice(0, 12).map((o) => clean(o.text, 40)) : [],
      visible: el.getClientRects().length > 0,
      inShadowRoot: shadow,
    }));
  // The text of a button. In a web component the text can sit on its host.
  const textOf = (el) => clean(el.innerText || el.getAttribute("aria-label") || el.getRootNode().host?.innerText || el.value || el.alt, 60);
  const shown = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
  const closest = (el, selector) => {
    for (let node = el; node; node = node.getRootNode().host) {
      const match = node.closest(selector);
      if (match) return match;
    }
    return null;
  };
  // Buttons that may be clicked to look around.
  const RISKY = /\\b(delete|remove|buy|pay|order|checkout|send|submit|cancel|log ?out|sign ?out|unsubscribe|accept|agree|confirm|verwijder|koop|betaal|bestel|verstuur|verzend|annuleer|uitloggen|afmelden|opzeggen|accepteer|akkoord|bevestig)/i;
  const lookAround = () => controls.map(([el]) => el).filter((el) =>
    el.localName === "button" && !el.disabled && !isSubmit(el) && shown(el) && !closest(el, "a[href]") &&
    textOf(el) && !RISKY.test(textOf(el)));
`;

/**
 * Runs inside the inspected page and returns PageFacts fields. It describes
 * any form: nothing in here knows about a particular site. It never returns
 * what is filled in, only what the fields are.
 */
export const FACTS_EXPRESSION = `(() => {
  const links = [...document.querySelectorAll("a[href]")];
  let sameOriginLinks = 0;
  for (const anchor of links) {
    try {
      const url = new URL(anchor.href, location.href);
      if (url.hostname === location.hostname && url.pathname !== location.pathname) sameOriginLinks += 1;
    } catch {}
  }
  ${HELPERS}
  const h1s = [...document.querySelectorAll("h1")]
    .map((el) => (el.textContent || "").trim())
    .filter(Boolean)
    .slice(0, 6);

  return {
    title: document.title || "",
    lang: document.documentElement.lang || "",
    h1s,
    h1Count: document.querySelectorAll("h1").length,
    bodyTextLength: (document.body && document.body.innerText ? document.body.innerText : "").trim().length,
    bodySample: (document.body && document.body.innerText ? document.body.innerText : "").trim().slice(0, 400),
    formCount: document.forms.length,
    inputCount: document.querySelectorAll("input, textarea, select").length,
    linkCount: links.length,
    sameOriginLinks,
    buttonTexts: [...new Set(controls.map(([el]) => el).filter((el) => el.localName === "button" && shown(el)).map(textOf))]
      .filter(Boolean)
      .slice(0, 20),
    fields,
    submitTexts: controls.filter(([el]) => isSubmit(el)).map(([el]) => textOf(el)).slice(0, 8),
    finalUrl: location.href,
  };
})()`;

/** Names of buttons that may show more fields: those in a form come first. */
export const REVEAL_CANDIDATES = `(() => {
  ${HELPERS}
  const score = (el) =>
    // A hero form often sits in a <header>, so being in a form with fields wins.
    (closest(el, "form")?.querySelector("input, select, textarea") ? 4 : 0) +
    (/^(dialog|true|menu)$/.test(el.getAttribute("aria-haspopup") || "") ? 1 : 0) +
    (closest(el, "main") ? 1 : 0) - (closest(el, "nav, header, footer") ? 3 : 0);
  const scored = lookAround().map((el) => [textOf(el), score(el)]).filter(([, value]) => value > 0);
  return [...new Set(scored.sort((a, b) => b[1] - a[1]).map(([text]) => text))].slice(0, 5);
})()`;

export function clickExpression(name: string): string {
  return `(() => {
  ${HELPERS}
  const el = lookAround().find((item) => textOf(item) === ${JSON.stringify(name)});
  if (el) el.click();
  return Boolean(el);
})()`;
}

export const pageStateExpression = `(() => {
  ${HELPERS}
  const open = [...document.querySelectorAll("*")].filter((el) =>
    (el.matches("dialog[open], [role=dialog], [role=alertdialog], [aria-modal=true]") || /(^|-)(dialog|modal)$/.test(el.localName)) &&
    clean(el.innerText, 80) && (shown(el) || [...el.querySelectorAll("*")].some(shown)));
  return {
    place: location.origin + location.pathname,
    dialogs: [...new Set(open.map((el) => clean((el.querySelector("h1, h2, h3") || el).innerText, 80)))],
    fields: fields.filter((field) => field.visible),
    buttons: [...new Set(controls.filter(([el]) => el.localName === "button" && shown(el)).map(([el]) => textOf(el)).filter(Boolean))],
    submits: controls.filter(([el]) => isSubmit(el) && shown(el)).map(([el]) => textOf(el)),
  };
})()`;
