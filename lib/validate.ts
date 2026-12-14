const TIME = /^(\d{1,4})(s|m)$/;

export function isId(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export function parseTimeLimit(input: string): string {
  const match = TIME.exec(input.trim());
  if (!match) throw new Error("Time limit must look like 25s or 2m");
  const amount = Number(match[1]);
  const seconds = match[2] === "m" ? amount * 60 : amount;
  if (seconds < 5 || seconds > 600) {
    throw new Error("Time limit must be between 5s and 10m");
  }
  return `${amount}${match[2]}`;
}

export function timeLimitMs(limit: string): number {
  const normalized = parseTimeLimit(limit);
  const match = TIME.exec(normalized);
  if (!match) throw new Error("Invalid time limit");
  const amount = Number(match[1]);
  return match[2] === "m" ? amount * 60_000 : amount * 1000;
}

export function validateSpec(code: string): string | null {
  if (!code.trim()) return "The spec is empty";
  if (code.length > 40_000) return "The spec is longer than 40,000 characters";
  if (!code.includes("@antithesishq/bombadil")) {
    return "The spec must import @antithesishq/bombadil";
  }
  if (!/export\s+(const|function|\*)/.test(code)) {
    return "The spec must export at least one property";
  }
  if (/\b(child_process|node:fs|node:child_process|process\.env|require\s*\()/.test(code)) {
    return "The spec looks like it is trying to reach Node APIs. Bombadil specs run in Bombadil's runtime.";
  }
  return null;
}

export function propertyNames(code: string): string[] {
  return [...code.matchAll(/^export const (\w+)/gm)].map((match) => match[1]);
}
