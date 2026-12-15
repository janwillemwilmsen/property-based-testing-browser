export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME && process.env.NEXT_RUNTIME !== "nodejs") return;
  const { releaseStaleInspectionProfile } = await import("./lib/chrome-launch");
  const { clearStaleXvfbLock } = await import("./lib/display");
  releaseStaleInspectionProfile();
  clearStaleXvfbLock(process.env.BENCH_XVFB_DISPLAY || ":99");
}
