import { HELPERS } from "./facts-expression";

/**
 * The part of exploring that runs inside the page. It gives every visible
 * control a number that stays the same until the page is loaded again.
 */
const EXPLORE = `
  ${HELPERS}
  const registry = (window.__benchExplore ??= { next: 1, byNumber: new Map(), numbers: new WeakMap() });
  const numberOf = (el) => {
    if (!registry.numbers.has(el)) {
      registry.numbers.set(el, registry.next);
      registry.byNumber.set(registry.next, el);
      registry.next += 1;
    }
    return registry.numbers.get(el);
  };
  const parentOf = (el) => el.parentElement || el.getRootNode().host || null;
  const inside = (el, root) => {
    for (let node = el; node; node = parentOf(node)) if (node === root) return true;
    return false;
  };
  const everything = [];
  const collect = (root) => {
    for (const el of root.querySelectorAll("*")) {
      everything.push(el);
      if (el.shadowRoot) collect(el.shadowRoot);
    }
  };
  collect(document);
  // How to find an element again: the nearest ancestor with a lasting name.
  const whereIs = (el) => {
    let node = el;
    for (let i = 0; node && i < 6; i += 1, node = parentOf(node)) {
      for (const name of TEST_ATTRIBUTES) {
        const value = node.getAttribute(name);
        if (value) return node.localName + "[" + name + "=" + quote(value) + "]";
      }
      if (/^[A-Za-z][A-Za-z._-]*$/.test(node.id)) return node.localName + "[id=" + quote(node.id) + "]";
      if (node.getAttribute("role") === "alert") return "[role=alert]";
      if (node.localName.includes("-")) return node.localName;
    }
    return el.localName;
  };
  const lasting = (el) => {
    const known = selectorFor(el);
    if (known) return known;
    if (/^[A-Za-z][A-Za-z._-]*$/.test(el.id)) return el.localName + "[id=" + quote(el.id) + "]";
    return "";
  };
  // Class names in which form libraries keep their verdict, and aria-invalid.
  const stateOf = (el) => [
    ...[...el.classList].filter((name) => /(^|[-_])(in)?valid$|(^|[-_])(un)?touched$|(^|[-_])(dirty|pristine|error|success)$/i.test(name)).slice(0, 6),
    ...(el.getAttribute("aria-invalid") ? ["aria-invalid=" + el.getAttribute("aria-invalid")] : []),
    ...(el.disabled ? ["disabled"] : []),
  ].join(" ");
`;

export const OBSERVE = `(() => {
  ${EXPLORE}
  const dialogs = everything
    .filter((el) => el.matches("dialog[open], [role=dialog], [role=alertdialog], [aria-modal=true]") || /(^|-)(dialog|modal)$/.test(el.localName))
    .map((el) => {
      // The outermost element that a script can find in the document itself.
      let root = el;
      while (root.getRootNode().host) root = root.getRootNode().host;
      return root;
    })
    .filter((el, index, list) => list.indexOf(el) === index && clean(el.innerText, 80))
    .filter((el) => shown(el) || [...el.querySelectorAll("*")].some(shown))
    .filter((el, _index, list) => !list.some((other) => other !== el && other.contains(el)))
    .slice(0, 6)
    .map((el) => ({
      text: clean((el.querySelector("h1, h2, h3") || el).innerText, 80),
      find: el.matches("dialog, [role=dialog], [role=alertdialog], [aria-modal=true]")
        ? el.localName + (el.getAttribute("role") ? "[role=" + el.getAttribute("role") + "]" : "")
        : el.localName + " (a web component: document.querySelector('dialog') and [role=dialog] do not find it)",
    }));
  const elements = everything
    .filter((el) => el.matches("input:not([type=hidden]), textarea, select, button, [role=button], [role=checkbox], [role=radio], [role=combobox]") && shown(el))
    .slice(0, 140)
    .map((el) => {
      const field = el.matches("input, textarea, select") && !/^(submit|button|image|reset)$/.test(el.type);
      const toggle = /^(checkbox|radio)$/.test(el.type);
      return {
        n: numberOf(el),
        kind: el.localName === "input" ? el.type : el.getAttribute("role") || el.localName,
        text: field ? labelFor(el) || clean(el.placeholder || el.name, 60) : textOf(el),
        find: field ? lasting(el) : "",
        value: toggle ? (el.checked ? "on" : "off") : el.localName === "select" ? clean(el.selectedOptions[0]?.text, 60) : el.type === "password" ? "" : field ? clean(el.value, 60) : "",
        state: stateOf(el),
        options: el.localName === "select" ? [...el.options].slice(0, 15).map((option) => clean(option.text, 50)) : [],
      };
    });
  const seen = new Set();
  const texts = [];
  for (const el of everything) {
    if (texts.length >= 500 || el.matches("script, style, noscript, option, textarea, title")) continue;
    const own = [...el.childNodes].filter((node) => node.nodeType === 3).map((node) => node.textContent).join(" ");
    const text = clean(own, 140);
    if (text.length < 2 || seen.has(text) || !shown(el)) continue;
    seen.add(text);
    texts.push({ text, at: whereIs(el) });
  }
  return { place: location.origin + location.pathname, elements, texts, dialogs };
})()`;

/** Scrolls to a control and says whether a visitor could use it. */
export function prepareExpression(n: number): string {
  return `(() => {
  ${EXPLORE}
  const el = registry.byNumber.get(${n});
  if (!el || !el.isConnected || !shown(el)) return { problem: "it is not on the page any more" };
  if (el.disabled) return { problem: "it is disabled" };
  el.scrollIntoView({ block: "center", behavior: "instant" });
  const box = el.getBoundingClientRect();
  const x = box.left + box.width / 2, y = box.top + box.height / 2;
  let hit = document.elementFromPoint(x, y);
  while (hit?.shadowRoot) {
    const inner = hit.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === hit) break;
    hit = inner;
  }
  const host = el.getRootNode().host;
  const label = el.labels?.[0];
  const reachable = hit && (inside(hit, el) || inside(el, hit) || (host && inside(hit, host)) || (label && inside(hit, label)) || parentOf(el) === parentOf(hit));
  const link = closest(el, "a[href]");
  const submits = /^(submit|image)$/.test(el.type || "") && (Boolean(el.form) || (Boolean(host) && (el.getAttribute("type") === "submit" || host.getAttribute("type") === "submit") && closest(el, "form") !== null));
  return {
    problem: reachable ? "" : "it is covered by something else" + (hit ? " (" + whereIs(hit) + ")" : ""),
    x, y, submits,
    leaves: Boolean(link) && link.href.split("#")[0] !== location.href.split("#")[0],
    risky: el.matches("button, [role=button], input[type=button]") && RISKY.test(textOf(el)),
    kind: el.localName === "input" ? el.type : el.localName,
  };
})()`;
}

/** Empties a field and puts the cursor in it, or sets it when typing cannot. */
export function fillExpression(n: number, value: string): string {
  return `(() => {
  const el = window.__benchExplore.byNumber.get(${n});
  const set = (text) => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value").set.call(el, text);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  };
  el.focus();
  const typed = el.localName === "textarea" || /^(text|search|tel|url|email|password|number)$/.test(el.type);
  set(typed ? "" : ${JSON.stringify(value)});
  if (!typed) el.dispatchEvent(new Event("change", { bubbles: true }));
  return typed;
})()`;
}

export function chooseExpression(n: number, option: string): string {
  return `(() => {
  const el = window.__benchExplore.byNumber.get(${n});
  if (el.localName !== "select") return "it is not a dropdown";
  const wanted = ${JSON.stringify(option.replace(/\s+/g, " ").trim().toLowerCase())};
  const index = [...el.options].findIndex((item) => item.text.replace(/\\s+/g, " ").trim().toLowerCase() === wanted || item.value.toLowerCase() === wanted);
  if (index < 0) return "it has no such option";
  el.focus();
  el.selectedIndex = index;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  el.blur();
  return "";
})()`;
}
