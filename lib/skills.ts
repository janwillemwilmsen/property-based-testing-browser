import fs from "node:fs";
import path from "node:path";

export type SkillMeta = {
  id: string;
  sourceUrl: string;
  commit: string;
  guideUrl?: string;
  upstreamUrl?: string;
  upstreamCommit?: string;
  defaultEnabled: boolean;
};

type Manifest = {
  bombadilCommit: string;
  hegelSkillCommit: string;
  hegelUpstreamNote: string;
  skills: SkillMeta[];
};

export type SkillSummary = SkillMeta & {
  name: string;
  description: string;
  enabled: boolean;
  files: string[];
};

const FALLBACKS: Record<string, string> = {
  hegel: "Ground each property in evidence from the page. Pin an observed value only when the page has no same-host link to another path. Include one accept check and one reject check. One property per export.",
  "writing-bombadil-specifications": "Export Bombadil formulas only. Do not re-export the browser defaults: the app adds the actions and crash checks. Use extract, always, and eventually().within so the first blank frame is not a failure. Do not export helper cells.",
  "investigating-bombadil-failures": "Read the action, URL, and property message on the failing state. A missing trace is a run error, not a product bug.",
  "fuzzing-with-bombadil": "A short browser test is one sample. A fuzz campaign needs a longer time limit with the same spec and allow-url.",
  "hegel-review": "Check that a property can fail, that it is not a single example, and that the oracle pins a value rather than only a shape.",
};

export function skillsRoot(): string {
  return path.join(process.cwd(), "skills", "bombadil");
}

function manifest(): Manifest {
  return JSON.parse(fs.readFileSync(path.join(skillsRoot(), "SOURCES.json"), "utf8")) as Manifest;
}

function frontmatter(markdown: string): { name: string; description: string; body: string } {
  if (!markdown.startsWith("---")) return { name: "", description: "", body: markdown };
  const end = markdown.indexOf("\n---", 3);
  if (end === -1) return { name: "", description: "", body: markdown };
  const raw = markdown.slice(3, end);
  const body = markdown.slice(end + 4).replace(/^\n/, "");
  const name = /^name:\s*(.+)$/m.exec(raw)?.[1]?.trim() ?? "";
  let description = "";
  const folded = raw.match(/description:\s*>\s*([\s\S]*?)(?:\n[a-z]|\nmetadata:|\n---|$)/);
  if (folded) {
    description = folded[1].replace(/\n\s*/g, " ").trim();
  } else {
    description = /^description:\s*(.+)$/m.exec(raw)?.[1]?.trim() ?? "";
  }
  return { name, description, body };
}

function listFiles(dir: string, prefix = ""): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...listFiles(path.join(dir, entry.name), rel));
    else out.push(rel);
  }
  return out.sort();
}

export function skillCatalog(toggles: Map<string, boolean> = new Map()): { note: string; skills: SkillSummary[] } {
  const source = manifest();
  const skills = source.skills.map((skill) => {
    const dir = path.join(skillsRoot(), skill.id);
    const skillMd = fs.readFileSync(path.join(dir, "SKILL.md"), "utf8");
    const meta = frontmatter(skillMd);
    const enabled = toggles.has(skill.id) ? toggles.get(skill.id)! : skill.defaultEnabled;
    return {
      ...skill,
      name: meta.name || skill.id,
      description: meta.description,
      enabled,
      files: listFiles(dir).filter((file) => file !== "LICENSE"),
    };
  });
  return { note: source.hegelUpstreamNote, skills };
}

export function readSkillFile(skillId: string, relativePath: string): string {
  const skill = manifest().skills.find((item) => item.id === skillId);
  if (!skill) throw new Error("Unknown skill");
  const root = path.resolve(skillsRoot(), skillId);
  const full = path.resolve(root, relativePath);
  if (full !== root && !full.startsWith(root + path.sep)) throw new Error("That file is outside the skill");
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) throw new Error("File not found");
  return fs.readFileSync(full, "utf8");
}

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}\n\n[truncated]`;
}

function readIf(skillId: string, relativePath: string): string {
  const full = path.join(skillsRoot(), skillId, relativePath);
  if (!fs.existsSync(full)) return "";
  return fs.readFileSync(full, "utf8");
}

export function enabledSet(toggles: Map<string, boolean> = new Map()): Set<string> {
  return new Set(skillCatalog(toggles).skills.filter((skill) => skill.enabled).map((skill) => skill.id));
}

function section(id: string, enabled: Set<string>, body: string): { text: string; used: boolean } {
  if (!enabled.has(id)) return { text: `Skill ${id} is disabled. ${FALLBACKS[id] ?? ""}`, used: false };
  return { text: body, used: true };
}

export function draftSkillPrompt(message: string, toggles: Map<string, boolean> = new Map()): { text: string; used: string[] } {
  const enabled = enabledSet(toggles);
  const parts: string[] = [];
  const used: string[] = [];
  const writing = section(
    "writing-bombadil-specifications",
    enabled,
    `${readIf("writing-bombadil-specifications", "SKILL.md")}\n\n${readIf("writing-bombadil-specifications", "references/writing-specifications.md")}`,
  );
  parts.push(clip(writing.text, 9000));
  if (writing.used) used.push("writing-bombadil-specifications");

  const hegelBody = [
    readIf("hegel", "SKILL.md"),
    readIf("hegel", "techniques/directions.md"),
  ].filter(Boolean).join("\n\n");
  const hegel = section("hegel", enabled, hegelBody);
  parts.push(clip(hegel.text, 6000));
  if (hegel.used) used.push("hegel");

  if (enabled.has("hegel-review") && /\breview\b/i.test(message)) {
    parts.push(clip(readIf("hegel-review", "SKILL.md"), 3000));
    used.push("hegel-review");
  }
  if (enabled.has("fuzzing-with-bombadil") && /\bfuzz|campaign|longer run|search for bugs\b/i.test(message)) {
    parts.push(clip(`${readIf("fuzzing-with-bombadil", "SKILL.md")}\n\n${readIf("fuzzing-with-bombadil", "references/fuzzing.md")}`, 4000));
    used.push("fuzzing-with-bombadil");
  }
  return { text: parts.join("\n\n"), used };
}

export function investigateSkillPrompt(toggles: Map<string, boolean> = new Map()): { text: string; used: string[] } {
  const enabled = enabledSet(toggles);
  const block = section(
    "investigating-bombadil-failures",
    enabled,
    `${readIf("investigating-bombadil-failures", "SKILL.md")}\n\n${readIf("investigating-bombadil-failures", "references/investigating-failures.md")}`,
  );
  return {
    text: clip(block.text, 6000),
    used: block.used ? ["investigating-bombadil-failures"] : [],
  };
}

export function knownSkill(skillId: string): boolean {
  return manifest().skills.some((skill) => skill.id === skillId);
}

export async function refreshSkillsFromGitHub(): Promise<{
  commit: string;
  vendoredCommit: string;
  directory: string;
  changes: { skillId: string; path: string; status: "added" | "modified" | "same" }[];
}> {
  const source = manifest();
  const head = await fetch("https://api.github.com/repos/antithesishq/bombadil/commits/main", {
    headers: { accept: "application/vnd.github+json", "user-agent": "bench-skills" },
    signal: AbortSignal.timeout(20_000),
  });
  if (!head.ok) throw new Error(`GitHub returned ${head.status} for Bombadil main`);
  const commit = ((await head.json()) as { sha: string }).sha;
  const root = path.join(process.cwd(), "data", "skills-refresh", commit);
  const changes: { skillId: string; path: string; status: "added" | "modified" | "same" }[] = [];
  for (const skill of source.skills) {
    const api = `https://api.github.com/repos/antithesishq/bombadil/contents/.agents/skills/${skill.id}?ref=${commit}`;
    await downloadTree(api, path.join(root, skill.id), skill.id, "", changes);
  }
  return { commit, vendoredCommit: source.bombadilCommit, directory: root, changes };
}

async function downloadTree(
  apiUrl: string,
  dest: string,
  skillId: string,
  prefix: string,
  changes: { skillId: string; path: string; status: "added" | "modified" | "same" }[],
): Promise<void> {
  const response = await fetch(apiUrl, {
    headers: { accept: "application/vnd.github+json", "user-agent": "bench-skills" },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`GitHub returned ${response.status} for ${skillId}`);
  const items = (await response.json()) as { type: string; name: string; url: string; download_url: string | null }[];
  fs.mkdirSync(dest, { recursive: true });
  for (const item of items) {
    const rel = prefix ? `${prefix}/${item.name}` : item.name;
    if (item.type === "dir") {
      await downloadTree(item.url, path.join(dest, item.name), skillId, rel, changes);
      continue;
    }
    if (!item.download_url) continue;
    const file = await fetch(item.download_url, { signal: AbortSignal.timeout(20_000) });
    if (!file.ok) throw new Error(`GitHub returned ${file.status} for ${rel}`);
    const text = await file.text();
    fs.mkdirSync(path.dirname(path.join(dest, item.name)), { recursive: true });
    fs.writeFileSync(path.join(dest, item.name), text);
    const vendored = path.join(skillsRoot(), skillId, rel);
    let status: "added" | "modified" | "same" = "added";
    if (fs.existsSync(vendored)) {
      status = fs.readFileSync(vendored, "utf8") === text ? "same" : "modified";
    }
    changes.push({ skillId, path: rel, status });
  }
}
