import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export function bombadilBin(): string {
  const bin = path.join(process.cwd(), "node_modules", ".bin", "bombadil");
  if (!fs.existsSync(bin)) {
    throw new Error("Bombadil is not installed. From the repo root, run npm install.");
  }
  return bin;
}

let cachedVersion: string | null = null;

export function bombadilVersion(): string {
  if (cachedVersion) return cachedVersion;
  try {
    const result = spawnSync(bombadilBin(), ["--version"], { encoding: "utf8" });
    cachedVersion = (result.stdout || result.stderr || "unknown").trim() || "unknown";
  } catch (error) {
    cachedVersion = error instanceof Error ? error.message : "unknown";
  }
  return cachedVersion;
}
