import { releaseStaleInspectionProfile } from "./lib/chrome-launch";
import { clearStaleXvfbLock } from "./lib/display";

export function clearStaleRuntimeLocks(): void {
  releaseStaleInspectionProfile();
  clearStaleXvfbLock(process.env.BENCH_XVFB_DISPLAY || ":99");
}
