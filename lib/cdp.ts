export type CdpTarget = {
  id: string;
  type: string;
  url: string;
  webSocketDebuggerUrl?: string;
};

export function debugPort(): number {
  const raw = process.env.CHROME_DEBUG_PORT ?? "9333";
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("CHROME_DEBUG_PORT must be an integer port");
  }
  return port;
}

export function debuggerBase(): string {
  return `http://127.0.0.1:${debugPort()}`;
}

export async function debuggerUp(): Promise<boolean> {
  try {
    const response = await fetch(`${debuggerBase()}/json/version`, {
      signal: AbortSignal.timeout(700),
    });
    return response.ok;
  } catch {
    return false;
  }
}

export async function listTargets(base = debuggerBase()): Promise<CdpTarget[]> {
  const response = await fetch(`${base}/json/list`, {
    signal: AbortSignal.timeout(2000),
  });
  if (!response.ok) throw new Error(`Chrome DevTools list failed (${response.status})`);
  return (await response.json()) as CdpTarget[];
}

export function pickPage(list: CdpTarget[], host: string): CdpTarget | undefined {
  const pages = list.filter((target) => target.type === "page" && target.webSocketDebuggerUrl);
  const hostMatch = pages.filter((target) => {
    try {
      return new URL(target.url).hostname === host;
    } catch {
      return false;
    }
  });
  if (hostMatch.length) return hostMatch[hostMatch.length - 1];
  const real = pages.filter((target) => {
    if (!target.url || target.url === "about:blank") return false;
    if (target.url.startsWith("chrome://") || target.url.startsWith("devtools://")) return false;
    return true;
  });
  if (real.length) return real[real.length - 1];
  return pages[pages.length - 1];
}

async function messageText(data: unknown): Promise<string> {
  if (typeof data === "string") return data;
  if (data instanceof Blob) return data.text();
  return String(data);
}

export class CdpPage {
  private ws: WebSocket | null = null;
  private next = 1;
  private pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();

  async connect(url: string): Promise<void> {
    this.close();
    const ws = new WebSocket(url);
    this.ws = ws;
    ws.addEventListener("message", (event) => {
      void this.onMessage(event.data);
    });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("CDP socket timed out")), 4000);
      ws.addEventListener("open", () => {
        clearTimeout(timer);
        resolve();
      });
      ws.addEventListener("error", () => {
        clearTimeout(timer);
        reject(new Error("CDP socket failed"));
      });
    });
  }

  private async onMessage(data: unknown): Promise<void> {
    let msg: { id?: number; result?: unknown; error?: { message?: string } };
    try {
      msg = JSON.parse(await messageText(data));
    } catch {
      return;
    }
    if (!msg.id) return;
    const waiter = this.pending.get(msg.id);
    if (!waiter) return;
    this.pending.delete(msg.id);
    if (msg.error) waiter.reject(new Error(msg.error.message || "CDP error"));
    else waiter.resolve(msg.result);
  }

  send(method: string, params?: object): Promise<unknown> {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error("CDP socket is closed"));
    }
    const id = this.next++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, 5000);
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }

  close(): void {
    this.ws?.close();
    this.ws = null;
    for (const waiter of this.pending.values()) waiter.reject(new Error("CDP socket closed"));
    this.pending.clear();
  }
}
