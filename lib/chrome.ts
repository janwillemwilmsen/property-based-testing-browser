import { debuggerUp } from "./cdp";
import { launchInspectionChrome } from "./chrome-launch";

export { chromePath, launchInspectionChrome, releaseStaleInspectionProfile } from "./chrome-launch";

const globalChrome = globalThis as typeof globalThis & {
  __benchChromeStart?: Promise<void> | null;
};

export function ensureChrome(): Promise<void> {
  if (!globalChrome.__benchChromeStart) {
    globalChrome.__benchChromeStart = (async () => {
      if (await debuggerUp()) return;
      await launchInspectionChrome();
      if (!(await debuggerUp())) {
        throw new Error("Chrome launched but the DevTools port is not answering. The app tried to clear a stale profile lock before launch.");
      }
    })().finally(() => {
      globalChrome.__benchChromeStart = null;
    });
  }
  return globalChrome.__benchChromeStart;
}
