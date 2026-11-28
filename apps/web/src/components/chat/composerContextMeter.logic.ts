import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";

export type ContextMeterTone = "default" | "warning" | "error";

export interface ContextMeter {
  /** Whole percent of the window used, or null when the provider reports no window size. */
  readonly percent: number | null;
  readonly tone: ContextMeterTone;
}

/** Warns at the same 80% and 90% as the thread details row. */
export function resolveContextMeter(usage: ContextWindowSnapshot | null): ContextMeter | null {
  if (usage === null || !(usage.usedTokens > 0)) return null;
  const hasWindow = usage.maxTokens != null && usage.maxTokens > 0;
  const percent =
    hasWindow && usage.usedPercentage !== null
      ? Math.round(Math.max(0, Math.min(100, usage.usedPercentage)))
      : null;
  const tone: ContextMeterTone =
    percent === null ? "default" : percent >= 90 ? "error" : percent >= 80 ? "warning" : "default";
  return { percent, tone };
}
