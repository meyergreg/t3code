import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import { useGT, useLocale, useMessages } from "gt-react";

import { formatContextWindowTokens } from "~/lib/contextWindow";
import { cn } from "~/lib/utils";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { formatContextWindowCompactionMessage } from "./compaction.logic";
import { resolveContextMeter } from "./composerContextMeter.logic";

const RING_RADIUS = 6;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

/** How full the context window is, always in view beside the send button. */
export function ComposerContextMeter({ usage }: { readonly usage: ContextWindowSnapshot | null }) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const meter = resolveContextMeter(usage);
  if (usage === null || meter === null) return null;

  const { percent, tone } = meter;
  const usedTokens = formatContextWindowTokens(usage.usedTokens);
  const threshold = usage.autoCompactThreshold ?? null;
  const summary =
    percent !== null
      ? gt("Context: {used}% used", { used: percent })
      : gt("Context: {usedTokens} tokens used", { usedTokens });
  return (
    <SharedTooltipTrigger
      render={
        <span
          role="img"
          aria-label={summary}
          data-chat-composer-context-meter={tone}
          className={cn(
            "inline-flex h-7 shrink-0 cursor-default items-center gap-1 rounded-md px-1.5 text-xs tabular-nums",
            tone === "error"
              ? "text-destructive-foreground"
              : tone === "warning"
                ? "text-warning-foreground"
                : "text-muted-foreground",
          )}
        />
      }
      label={
        <span className="flex flex-col">
          <span className="text-foreground">{summary}</span>
          {usage.maxTokens != null ? (
            <span className="text-muted-foreground">
              {gt("{used} of {max} tokens", {
                used: usage.usedTokens.toLocaleString(locale),
                max: usage.maxTokens.toLocaleString(locale),
              })}
            </span>
          ) : null}
          {threshold !== null && threshold > 0 ? (
            <span className="text-muted-foreground">
              {formatContextWindowCompactionMessage(threshold, m)}
            </span>
          ) : null}
        </span>
      }
    >
      {percent !== null ? (
        <svg aria-hidden viewBox="0 0 16 16" className="size-3.5 -rotate-90">
          <circle
            cx="8"
            cy="8"
            r={RING_RADIUS}
            fill="none"
            stroke="currentColor"
            strokeOpacity="0.25"
            strokeWidth="2"
          />
          <circle
            cx="8"
            cy="8"
            r={RING_RADIUS}
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeDasharray={`${(RING_LENGTH * percent) / 100} ${RING_LENGTH}`}
          />
        </svg>
      ) : null}
      <span aria-hidden>{percent !== null ? `${percent}%` : usedTokens}</span>
    </SharedTooltipTrigger>
  );
}
