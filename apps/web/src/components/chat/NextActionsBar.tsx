import type { NextAction } from "@t3tools/shared/nextActions";
import { workspaceRelativeFilePath } from "@t3tools/shared/path";
import { useGT } from "gt-react";
import { CheckIcon, FileIcon, TriangleAlertIcon } from "lucide-react";
import { use, useState, type MouseEvent } from "react";

import { requestConfirmDialog } from "../../confirmDialog";
import { useRightPanelStore } from "../../rightPanelStore";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";
import { TimelineRowActivityCtx, TimelineRowCtx } from "./timelineRowContext";

const nextActionKey = (action: NextAction): string =>
  action.action.kind === "prompt"
    ? `prompt:${action.label}:${action.action.prompt}`
    : `open_file:${action.label}:${action.action.path}:${action.action.line ?? ""}`;

/**
 * The buttons an agent's reply ends with. Prompt actions go stale once a newer run starts, so
 * only the latest finished reply can send; opening a file never goes stale.
 */
export function NextActionsBar({
  actions,
  runId,
}: {
  actions: ReadonlyArray<NextAction>;
  runId: string | null;
}) {
  const ctx = use(TimelineRowCtx);
  // Read here, not in the row, so only replies with actions follow activity changes.
  const { isWorking, latestRunId } = use(TimelineRowActivityCtx);
  const gt = useGT();
  const [clicked, setClicked] = useState<number | null>(null);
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

  return (
    <div className="mt-2 flex flex-wrap gap-1.5" data-next-actions="true">
      {actions.map((action, index) => {
        const opensFile = action.action.kind === "open_file";
        const enabled = opensFile
          ? ctx.threadRef !== null
          : current && ctx.onSendAppMessage !== undefined;
        return (
          <SharedTooltipTrigger
            key={nextActionKey(action)}
            render={
              <Button
                type="button"
                size="compact"
                variant={index === 0 && !opensFile ? "default" : "outline"}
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
            {opensFile ? <FileIcon /> : null}
            {action.risk === "confirm" ? (
              <TriangleAlertIcon className={index === 0 ? undefined : "text-warning-foreground"} />
            ) : null}
            <span className="truncate">{action.label}</span>
            {clicked === index ? <CheckIcon /> : null}
          </SharedTooltipTrigger>
        );
      })}
    </div>
  );
}
