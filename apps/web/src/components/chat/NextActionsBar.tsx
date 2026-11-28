import type { MessageId } from "@t3tools/contracts";
import type { NextAction } from "@t3tools/shared/nextActions";
import { workspaceRelativeFilePath } from "@t3tools/shared/path";
import { useGT } from "gt-react";
import {
  CheckIcon,
  CircleCheckIcon,
  EllipsisIcon,
  FileIcon,
  LightbulbIcon,
  ShieldCheckIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { use, useState, type MouseEvent } from "react";

import { requestConfirmDialog } from "../../confirmDialog";
import { useClientSettings } from "../../hooks/useSettings";
import { useRightPanelStore } from "../../rightPanelStore";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useEnvironmentQuery } from "../../state/query";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";
import { HiddenThreadContext } from "./backgroundThread";
import { TimelineRowActivityCtx, TimelineRowCtx } from "./timelineRowContext";

// Sent to the agent, so it stays English.
const PROOF_PROMPT =
  "Show me it works: run the app, use what you just changed the way a user would, record a short video and show it in your reply. If there is nothing to see on screen, show the output of a real run instead. Answer in the language of this thread.";

const LANGUAGE = "Answer in the language of this thread.";
const PROMPTS = {
  review: `Get a second opinion: have a model from another provider review the work in this thread, without giving it your reasoning. Report what it found and what you agree with. ${LANGUAGE}`,
  sideThread: `Pick the side topic from this thread that deserves its own thread and start it there with a self-contained brief. If there is none, say so. ${LANGUAGE}`,
  recap: `Recap where we are: what is done, what is left, and the next step you recommend. ${LANGUAGE}`,
  later: `Schedule a check-in on what is worth verifying again from this thread. Say what you will check and when. ${LANGUAGE}`,
  cleanUp: `Clean up after this thread: list the servers, temporary files and worktrees you created, then stop or remove only those. ${LANGUAGE}`,
  lesson: `Turn what went wrong or surprised us in this thread into a lasting rule. Show me the wording and where you would save it before saving. ${LANGUAGE}`,
  measure: `Name the riskiest assumption behind the next decision and test it cheaply before we choose. Ask before anything that costs money. ${LANGUAGE}`,
} as const;

const TIER_STYLE = {
  consolidate: { variant: "info-outline", Icon: ShieldCheckIcon },
  close: { variant: "success-outline", Icon: CircleCheckIcon },
  innovate: { variant: "idea-outline", Icon: LightbulbIcon },
} as const;

// The server applies the same floor; asking below it would only cost a round trip.
const SUGGESTION_MIN_CHARS = 600;

const nextActionKey = (action: NextAction): string =>
  action.action.kind === "prompt"
    ? `prompt:${action.label}:${action.action.prompt}`
    : `open_file:${action.label}:${action.action.path}:${action.action.line ?? ""}`;

/**
 * The buttons under an agent's reply: the ones it ends with, plus the app's own request for
 * proof after changed files. Prompt actions go stale once a newer run starts, so only the
 * latest finished reply can send; opening a file never goes stale.
 */
export function NextActionsBar({
  actions,
  runId,
  finalReply,
  messageId,
  replyLength,
}: {
  actions: ReadonlyArray<NextAction>;
  runId: string | null;
  finalReply: boolean;
  messageId: MessageId;
  replyLength: number;
}) {
  const ctx = use(TimelineRowCtx);
  // Read here, not in the row, so only replies that can show buttons follow activity changes.
  const { isWorking, latestRunId, provableRunId } = use(TimelineRowActivityCtx);
  const gt = useGT();
  const [clicked, setClicked] = useState<number | null>(null);
  const [showMore, setShowMore] = useState(false);
  const current = runId !== null && runId === latestRunId && !isWorking;

  const send = async (action: NextAction, index: number, event: MouseEvent) => {
    if (action.action.kind === "open_file") {
      if (!ctx.threadRef) return;
      // The panel reads paths relative to the thread's folder; others open by their host path.
      const path =
        workspaceRelativeFilePath(action.action.path, ctx.markdownCwd) ?? action.action.path;
      useRightPanelStore.getState().openFile(ctx.threadRef, path, action.action.line);
      setClicked(index);
      return;
    }
    const prompt = action.action.prompt;
    // Shift+click puts the prompt in the composer to adjust; nothing is sent, so no confirmation.
    if (event.shiftKey && ctx.onInsertComposerText) {
      ctx.onInsertComposerText(prompt);
      return;
    }
    if (!ctx.onSendAppMessage) return;
    if (action.risk === "confirm") {
      const confirmed = await requestConfirmDialog(
        gt("Send this message?\n\n{prompt}", { prompt }),
      );
      if (confirmed !== true) return;
    }
    setClicked(index);
    try {
      await ctx.onSendAppMessage(prompt);
    } catch (error) {
      setClicked(null);
      toastManager.add({
        type: "error",
        title: gt("Could not send the message"),
        description: error instanceof Error ? error.message : undefined,
      });
    }
  };

  // Only a thread on screen asks: each new answer costs a model call.
  const enabled = useClientSettings((settings) => settings.suggestedNextActions);
  const hidden = use(HiddenThreadContext);
  const suggests =
    enabled &&
    !hidden &&
    finalReply &&
    current &&
    actions.length === 0 &&
    replyLength >= SUGGESTION_MIN_CHARS &&
    ctx.threadRef !== null &&
    ctx.onSendAppMessage !== undefined;
  const suggestions = useEnvironmentQuery(
    suggests && ctx.threadRef
      ? orchestrationEnvironment.nextActionSuggestions({
          environmentId: ctx.threadRef.environmentId,
          input: { threadId: ctx.threadRef.threadId, messageId },
        })
      : null,
  );
  const suggested: ReadonlyArray<NextAction> = (suggestions.data?.actions ?? []).map((action) => ({
    label: action.label,
    action: { kind: "prompt", prompt: action.prompt },
    tier: action.tier,
    ...(action.confirm ? { risk: "confirm" as const } : {}),
  }));

  const proof: NextAction | null =
    finalReply && current && runId === provableRunId && ctx.onSendAppMessage
      ? {
          label: gt("Show me it works"),
          action: {
            kind: "prompt",
            prompt: PROOF_PROMPT,
          },
          tier: "close",
        }
      : null;
  const offersMore = finalReply && current && ctx.onSendAppMessage !== undefined;
  const standing = (
    label: string,
    key: keyof typeof PROMPTS,
    tier: keyof typeof TIER_STYLE,
  ): NextAction => ({ label, action: { kind: "prompt", prompt: PROMPTS[key] }, tier });
  const more: ReadonlyArray<NextAction> =
    offersMore && showMore
      ? [
          standing(gt("Second opinion"), "review", "consolidate"),
          standing(gt("Open a side thread"), "sideThread", "consolidate"),
          standing(gt("Where were we?"), "recap", "consolidate"),
          standing(gt("Ask me again later"), "later", "close"),
          { ...standing(gt("Clean up after yourself"), "cleanUp", "close"), risk: "confirm" },
          standing(gt("Save the lesson"), "lesson", "close"),
          standing(gt("Measure before choosing"), "measure", "innovate"),
        ]
      : [];
  const shown = [...actions, ...suggested, ...(proof ? [proof] : []), ...more];
  if (shown.length === 0 && !offersMore) return null;

  return (
    <div className="mt-2 flex flex-wrap gap-1.5" data-next-actions="true">
      {shown.map((action, index) => {
        const opensFile = action.action.kind === "open_file";
        const enabled = opensFile
          ? ctx.threadRef !== null
          : current && ctx.onSendAppMessage !== undefined;
        const tier = action.tier ? TIER_STYLE[action.tier] : null;
        return (
          <SharedTooltipTrigger
            key={nextActionKey(action)}
            render={
              <Button
                type="button"
                size="compact"
                variant={tier?.variant ?? (index === 0 && !opensFile ? "default" : "outline")}
                disabled={!enabled}
                aria-pressed={clicked === index}
                className="max-w-full"
                onClick={(event) => void send(action, index, event)}
              />
            }
            label={
              opensFile
                ? action.action.path
                : enabled && ctx.onInsertComposerText
                  ? gt("Shift+click to edit before sending")
                  : action.action.prompt
            }
          >
            {opensFile ? <FileIcon /> : tier ? <tier.Icon /> : null}
            {action.risk === "confirm" ? (
              <TriangleAlertIcon
                className={index === 0 && !tier ? undefined : "text-warning-foreground"}
              />
            ) : null}
            <span className="truncate">{action.label}</span>
            {clicked === index ? <CheckIcon /> : null}
          </SharedTooltipTrigger>
        );
      })}
      {suggestions.isPending ? (
        <span className="self-center px-1 text-muted-foreground text-xs">
          {gt("Preparing recommendations…")}
        </span>
      ) : null}
      {offersMore ? (
        <Button
          type="button"
          size="compact"
          variant="ghost-muted"
          aria-expanded={showMore}
          onClick={() => setShowMore((open) => !open)}
        >
          <EllipsisIcon />
          {gt("More actions")}
        </Button>
      ) : null}
    </div>
  );
}
