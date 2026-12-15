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
  allowUrl: string;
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

export type TraceState = {
  index: number;
  url: string;
  action: string;
  screenshot: string;
  violations: { property: string; message: string }[];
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
