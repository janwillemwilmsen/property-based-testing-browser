import type { Plan } from "./intake";
export type LlmMode = "anthropic" | "openai" | "compatible" | "stub";

export type UserAgentMode = "chrome" | "bombadil" | "custom";

export type HeaderPair = { name: string; value: string };

export type Project = {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  headers: HeaderPair[];
  cookies: string[];
  headless: boolean;
  userAgentMode: UserAgentMode;
  userAgent: string;
  userAgentChrome?: string;
  userAgentHeadless?: string;
  targetCount?: number;
  scriptCount?: number;
  runCount?: number;
};

export type Target = {
  id: string;
  projectId: string;
  name: string;
  originUrl: string;
  /** Where originUrl redirected to when it was last inspected, or "". */
  finalUrl: string;
  /** Derived from the URL and pageOnly. One or more patterns, space separated. */
  allowUrl: string;
  pageOnly: boolean;
  allowSubmit: boolean;
  createdAt: string;
};

export type Script = {
  id: string;
  projectId: string;
  title: string;
  intent: string;
  code: string;
  status: "proposed" | "accepted" | "rejected";
  source: "agent" | "stub" | "user";
  createdAt: string;
  updatedAt: string;
};

export type ChatMessage = {
  id: string;
  projectId: string;
  role: "user" | "assistant";
  content: string;
  scriptId: string | null;
  skills: string[];
  createdAt: string;
};

/** A question about a run, or the answer to it. */
export type RunMessage = {
  id: string;
  runId: string;
  role: "user" | "assistant";
  content: string;
  proposal: { label: string; request: string } | null;
  createdAt: string;
};

export type TraceState = {
  index: number;
  url: string;
  action: string;
  screenshot: string;
  violations: { property: string; message: string }[];
};

/** See lib/results.ts. */
export type CheckResult = {
  name: string;
  /** unmeasured: it did not fail, and the script does not say when it applies. */
  status: "failed" | "passed" | "untested" | "unmeasured";
  /** States in which the situation of the check was there, or null. */
  tested: number | null;
  /** How many different values those states had, or null. */
  situations: number | null;
  failures: number;
  firstState: number | null;
};

export type SkippedControl = { text: string; why: string };

export type RunResults = { checks: CheckResult[]; skipped: SkippedControl[] };

/** One failed check, told to a person. */
export type Finding = {
  check: string;
  title: string;
  what: string;
  expected: string;
  why: string;
  /** How to see it by hand. */
  tryIt: string[];
  /** page: probably a problem on the page. check: the check is probably wrong. */
  verdict: "page" | "check" | "unsure";
  reason: string;
};

export type Report = {
  headline: string;
  findings: Finding[];
  /** Title and, for what was not tested, the reason, by check name. */
  others: { check: string; title: string; note: string }[];
  /** model: written by the model. app: put together from the data alone. */
  source: "model" | "app";
  note: string;
};

export type Run = {
  id: string;
  projectId: string;
  targetId: string | null;
  scriptId: string | null;
  mode: "test" | "reproduce";
  status: "queued" | "running" | "done" | "failed" | "cancelled";
  exitCode: number | null;
  timeLimit: string;
  originUrl: string;
  allowUrl: string;
  specSnapshot: string;
  tracePath: string | null;
  log: string;
  summary: string;
  stateCount: number;
  parentRunId: string | null;
  liveUrl: string;
  headers: HeaderPair[];
  cookies: string[];
  headless: boolean;
  userAgentMode: UserAgentMode;
  userAgent: string;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  states: TraceState[];
  /** null for runs from before this existed. */
  results: RunResults | null;
  report: Report | null;
  hasFrame?: boolean;
};

export type Violation = {
  id: string;
  runId: string;
  propertySlug: string;
  stateIndex: number;
  message: string;
  url: string;
  screenshot: string;
};

export type FieldFact = {
  /** Index of the form on the page, or -1 for a field outside a form. */
  form: number;
  type: string;
  label: string;
  name: string;
  /** Empty when nothing on the field is stable enough. */
  selector: string;
  placeholder: string;
  required: boolean;
  maxLength: number | null;
  pattern: string;
  options: string[];
  visible: boolean;
  inShadowRoot: boolean;
};

/** What appeared after the inspector clicked a button. */
export type Revealed = {
  button: string;
  /** The button went to another page, so the app looked no further. */
  leavesPage: boolean;
  /** Heading or first text of a dialog that opened, or "". */
  dialog: string;
  fields: FieldFact[];
  buttons: string[];
  /** Those of the new buttons that submit a form. */
  submits?: string[];
};

export type PageFacts = {
  url: string;
  finalUrl: string;
  title: string;
  lang: string;
  h1s: string[];
  h1Count: number;
  bodyTextLength: number;
  bodySample: string;
  formCount: number;
  inputCount: number;
  linkCount: number;
  sameOriginLinks: number;
  buttonTexts: string[];
  fields: FieldFact[];
  submitTexts: string[];
  revealed: Revealed[];
  inspectedVia: "chrome" | "fetch" | "none";
  note: string;
  blocked?: boolean;
};

export type ProjectDetail = {
  project: Project;
  targets: Target[];
  scripts: Script[];
  messages: ChatMessage[];
  runs: Run[];
  /** A request that waits for answers. */
  plan: Plan | null;
};

export type Health = {
  ok: boolean;
  llm: LlmMode;
  llmLabel: string;
  model: string;
  bombadil: string;
  chrome: "up" | "down";
  debugPort: number;
};
