export type NormalizedTarget = {
  originUrl: string;
  allowUrl: string;
  name: string;
};

export function normalizeTarget(input: string): NormalizedTarget {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new Error("Enter a full URL, including https://");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Only http and https URLs can be tested");
  }
  if (!url.hostname) throw new Error("URL needs a host");
  if (url.username || url.password) {
    throw new Error("Remove credentials from the URL. Bombadil can take cookies later; this proof of concept stores the URL only.");
  }
  url.hash = "";
  return {
    originUrl: url.toString(),
    allowUrl: `*://${url.hostname}/*`,
    name: url.hostname,
  };
}

export function hostOf(input: string): string {
  return new URL(input).hostname;
}
