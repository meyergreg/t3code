import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import { describe, expect, it } from "vite-plus/test";

import { resolveContextMeter } from "./composerContextMeter.logic";

const usage = (overrides: Partial<ContextWindowSnapshot>): ContextWindowSnapshot =>
  ({
    usedTokens: 142_000,
    maxTokens: 200_000,
    usedPercentage: 71,
    remainingTokens: 58_000,
    remainingPercentage: 29,
    updatedAt: "2026-11-28T12:00:00.000Z",
    ...overrides,
  }) as ContextWindowSnapshot;

describe("resolveContextMeter", () => {
  it("shows nothing until the provider reports usage", () => {
    expect(resolveContextMeter(null)).toBeNull();
    expect(resolveContextMeter(usage({ usedTokens: 0 }))).toBeNull();
  });

  it("rounds the percentage and warns at 80% and 90%", () => {
    expect(resolveContextMeter(usage({ usedPercentage: 71.4 }))).toEqual({
      percent: 71,
      tone: "default",
    });
    expect(resolveContextMeter(usage({ usedPercentage: 80 }))?.tone).toBe("warning");
    expect(resolveContextMeter(usage({ usedPercentage: 89.6 }))?.tone).toBe("error");
    expect(resolveContextMeter(usage({ usedPercentage: 140 }))).toEqual({
      percent: 100,
      tone: "error",
    });
  });

  it("keeps the token count when the window size is unknown", () => {
    expect(resolveContextMeter(usage({ maxTokens: null, usedPercentage: null }))).toEqual({
      percent: null,
      tone: "default",
    });
  });
});
