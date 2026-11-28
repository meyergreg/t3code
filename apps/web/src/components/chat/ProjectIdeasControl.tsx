import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { LightbulbIcon, XIcon } from "lucide-react";
import * as Schema from "effect/Schema";
import { useState } from "react";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useEnvironmentQuery } from "../../state/query";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";

const DISMISSED_IDEAS_KEY = "t3code:dismissed-project-ideas:v1";
const DISMISSED_IDEAS_LIMIT = 500;
const DismissedIdeas = Schema.Array(Schema.String);
const NO_DISMISSED_IDEAS: ReadonlyArray<string> = [];

/**
 * The ideas agents proposed in this project's threads that nobody has used yet. Using one puts
 * its prompt in the composer; it leaves the list for good once that prompt is sent.
 */
export function ProjectIdeasControl({
  environmentId,
  projectId,
  onUseIdea,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly onUseIdea: (prompt: string) => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const ideas = useEnvironmentQuery(
    orchestrationEnvironment.projectIdeas({ environmentId, input: { projectId } }),
  );
  // Dismissals stay on this device: the list itself is read from replies, never stored.
  const [dismissed, setDismissed] = useLocalStorage(
    DISMISSED_IDEAS_KEY,
    NO_DISMISSED_IDEAS,
    DismissedIdeas,
  );
  const shown = (ideas.data?.ideas ?? []).filter((idea) => !dismissed.includes(idea.prompt));
  if (shown.length === 0) return null;

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) ideas.refresh();
      }}
    >
      <PopoverTrigger
        render={
          <Button
            size="xs"
            variant="idea-outline"
            aria-label={gt(
              "{count, plural, one {{count} project idea} other {{count} project ideas}}",
              {
                count: shown.length,
              },
            )}
          />
        }
      >
        <LightbulbIcon />
        {shown.length}
      </PopoverTrigger>
      <PopoverPopup align="end" className="w-80 max-w-(--available-width)">
        <ul className="flex max-h-80 flex-col gap-0.5 overflow-y-auto" data-project-ideas="true">
          {shown.map((idea) => (
            <li key={idea.messageId + idea.prompt} className="flex items-center gap-1">
              <Button
                size="sm-multiline"
                variant="ghost"
                className="min-w-0 flex-1 justify-start text-left"
                title={idea.prompt}
                onClick={() => {
                  onUseIdea(idea.prompt);
                  setOpen(false);
                }}
              >
                {idea.label}
              </Button>
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt("Dismiss idea: {label}", { label: idea.label })}
                onClick={() =>
                  setDismissed((previous) =>
                    [...previous, idea.prompt].slice(-DISMISSED_IDEAS_LIMIT),
                  )
                }
              >
                <XIcon />
              </Button>
            </li>
          ))}
        </ul>
      </PopoverPopup>
    </Popover>
  );
}
