/* oxlint-disable t3code/no-untranslated-copy -- custom fork extension stays English to avoid upstream i18n catalog conflicts */
import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import type { EnvironmentId, OrchestrationV2ProjectedTurnItem, ThreadId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import {
  AlertTriangleIcon,
  BookOpenTextIcon,
  BotIcon,
  CpuIcon,
  FileDiffIcon,
  FolderGit2Icon,
  GaugeIcon,
  GitBranchIcon,
  GlobeIcon,
  KanbanIcon,
  SearchIcon,
  TerminalIcon,
  WrenchIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import { Badge } from "~/components/ui/badge";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { ScrollArea } from "~/components/ui/scroll-area";
import { formatContextWindowTokens } from "~/lib/contextWindow";
import { cn } from "~/lib/utils";
import { fetchThreadCustomLinks, type ThreadCustomLinksResult } from "../api";

interface GitSummary {
  readonly branch: string | null;
  readonly aheadCount?: number | undefined;
  readonly behindCount?: number | undefined;
  readonly additions?: number | undefined;
  readonly deletions?: number | undefined;
  readonly hasWorkingTreeChanges?: boolean | undefined;
}

interface ChatTelemetryBarProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly isServerThread: boolean;
  readonly modelLabel: string | null;
  readonly worktreePath: string | null;
  readonly gitSummary: GitSummary;
  readonly contextWindow: ContextWindowSnapshot | null;
  readonly turnItems: ReadonlyArray<OrchestrationV2ProjectedTurnItem>;
}

interface ToolEntrySummary {
  readonly id: string;
  readonly category: "command" | "file" | "search" | "web" | "subagent" | "tool";
  readonly label: string;
  readonly status: string;
  readonly failed: boolean;
}

function summarizeTurnTools(items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>) {
  const entries: Array<ToolEntrySummary> = [];
  const counts = {
    command: 0,
    file: 0,
    search: 0,
    web: 0,
    subagent: 0,
    tool: 0,
  };
  const filesTouched = new Set<string>();
  let running = 0;
  let failed = 0;

  for (const projected of items) {
    const item = projected.item;
    const isRunning = item.status === "running" || item.status === "pending";
    const isFailed = item.status === "failed";

    if (item.type === "command_execution") {
      counts.command += 1;
      const cmdFailed =
        isFailed ||
        item.outputIndicatesFailure === true ||
        (item.exitCode !== undefined && item.exitCode !== 0);
      if (isRunning) running += 1;
      if (cmdFailed) failed += 1;
      entries.push({
        id: projected.sourceItemId,
        category: "command",
        label: item.input.trim().split("\n")[0] || "Command",
        status: item.status,
        failed: cmdFailed,
      });
    } else if (item.type === "file_change") {
      counts.file += 1;
      filesTouched.add(item.fileName);
      if (isRunning) running += 1;
      if (isFailed) failed += 1;
      entries.push({
        id: projected.sourceItemId,
        category: "file",
        label: item.fileName,
        status: item.status,
        failed: isFailed,
      });
    } else if (item.type === "file_search") {
      counts.search += 1;
      if (isRunning) running += 1;
      if (isFailed) failed += 1;
      entries.push({
        id: projected.sourceItemId,
        category: "search",
        label: item.pattern ? `Search: ${item.pattern}` : "File search",
        status: item.status,
        failed: isFailed,
      });
    } else if (item.type === "web_search") {
      counts.web += 1;
      if (isRunning) running += 1;
      if (isFailed) failed += 1;
      entries.push({
        id: projected.sourceItemId,
        category: "web",
        label: item.patterns?.[0] ? `Web: ${item.patterns[0]}` : "Web search",
        status: item.status,
        failed: isFailed,
      });
    } else if (item.type === "subagent") {
      counts.subagent += 1;
      if (isRunning) running += 1;
      if (isFailed) failed += 1;
      entries.push({
        id: projected.sourceItemId,
        category: "subagent",
        label: `${item.driver}: ${item.prompt.slice(0, 60)}`,
        status: item.status,
        failed: isFailed,
      });
    } else if (item.type === "dynamic_tool") {
      counts.tool += 1;
      if (isRunning) running += 1;
      if (isFailed) failed += 1;
      entries.push({
        id: projected.sourceItemId,
        category: "tool",
        label: item.toolName ?? "Tool call",
        status: item.status,
        failed: isFailed,
      });
    }
  }

  return {
    total: entries.length,
    running,
    failed,
    counts,
    filesTouchedCount: filesTouched.size,
    recent: entries.slice(-40).reverse(),
  };
}

function formatDurationMs(durationMs: number): string {
  if (durationMs < 1000) return `${Math.round(durationMs)}ms`;
  const seconds = durationMs / 1000;
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const mins = Math.floor(seconds / 60);
  const rem = Math.round(seconds % 60);
  return `${mins}m ${rem}s`;
}

function formatCost(cost: { readonly amount: number; readonly currency: string }): string {
  if (cost.currency.toUpperCase() === "USD") {
    return cost.amount < 0.01 ? `$${cost.amount.toFixed(4)}` : `$${cost.amount.toFixed(2)}`;
  }
  return `${cost.amount.toFixed(3)} ${cost.currency}`;
}

const EMPTY_THREAD_LINKS: ThreadCustomLinksResult = { cards: [], pages: [] };

export function ChatTelemetryBar({
  environmentId,
  threadId,
  isServerThread,
  modelLabel,
  worktreePath,
  gitSummary,
  contextWindow,
  turnItems,
}: ChatTelemetryBarProps) {
  const navigate = useNavigate();
  const threadKey = `${environmentId}:${threadId}`;
  const [fetchedLinks, setFetchedLinks] = useState<{
    readonly key: string;
    readonly data: ThreadCustomLinksResult;
  }>({ key: "", data: EMPTY_THREAD_LINKS });
  const links =
    isServerThread && fetchedLinks.key === threadKey ? fetchedLinks.data : EMPTY_THREAD_LINKS;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads linked kanban cards and wiki notes for the active thread from /api/custom
  useEffect(() => {
    if (!isServerThread) {
      return;
    }
    const controller = new AbortController();
    void fetchThreadCustomLinks({
      environmentId,
      threadId,
      signal: controller.signal,
    })
      .then((result) => setFetchedLinks({ key: threadKey, data: result }))
      .catch(() => {
        if (!controller.signal.aborted) {
          setFetchedLinks({ key: threadKey, data: EMPTY_THREAD_LINKS });
        }
      });
    return () => controller.abort();
  }, [environmentId, threadId, threadKey, isServerThread]);

  const tools = summarizeTurnTools(turnItems);
  const maxTokens =
    contextWindow?.maxTokens != null && contextWindow.maxTokens > 0
      ? contextWindow.maxTokens
      : null;
  const usedPct =
    maxTokens !== null &&
    contextWindow?.usedPercentage !== null &&
    contextWindow?.usedPercentage !== undefined
      ? Math.round(Math.max(0, Math.min(100, contextWindow.usedPercentage)))
      : null;
  const cacheHitPct =
    contextWindow?.inputTokens &&
    contextWindow.inputTokens > 0 &&
    contextWindow.cachedInputTokens != null
      ? Math.round((contextWindow.cachedInputTokens / contextWindow.inputTokens) * 100)
      : null;

  const hasDiff = (gitSummary.additions ?? 0) > 0 || (gitSummary.deletions ?? 0) > 0;
  const hasAnything =
    contextWindow !== null ||
    gitSummary.branch !== null ||
    tools.total > 0 ||
    modelLabel !== null ||
    links.cards.length > 0 ||
    links.pages.length > 0;

  if (!hasAnything) return null;

  return (
    <div
      data-custom-chat-telemetry-bar
      className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-border/60 border-b bg-muted/20 px-4 py-1.5 text-xs"
    >
      {/* Context Window Pill + Breakdown Popover */}
      {contextWindow ? (
        <Popover>
          <PopoverTrigger
            render={
              <button
                type="button"
                className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-border/70 bg-card px-2 py-0.5 text-xs transition-colors hover:bg-accent/50"
              />
            }
          >
            <GaugeIcon
              className={cn(
                "size-3.5 shrink-0",
                usedPct !== null && usedPct >= 90
                  ? "text-destructive"
                  : usedPct !== null && usedPct >= 80
                    ? "text-warning"
                    : "text-muted-foreground",
              )}
            />
            <span className="font-medium tabular-nums text-foreground/90">
              {formatContextWindowTokens(contextWindow.usedTokens)}
              {maxTokens !== null ? ` / ${formatContextWindowTokens(maxTokens)}` : ""}
            </span>
            {usedPct !== null ? (
              <span className="flex items-center gap-1.5">
                <span className="relative h-1.5 w-14 overflow-hidden rounded-full bg-muted">
                  <span
                    className={cn(
                      "absolute inset-y-0 left-0 rounded-full",
                      usedPct >= 90
                        ? "bg-destructive"
                        : usedPct >= 80
                          ? "bg-warning"
                          : "bg-primary",
                    )}
                    style={{ width: `${Math.max(4, usedPct)}%` }}
                  />
                </span>
                <span className="tabular-nums text-muted-foreground">{usedPct}%</span>
              </span>
            ) : null}
          </PopoverTrigger>
          <PopoverPopup align="start" width="md" padding="compact">
            <div className="flex flex-col gap-2 p-2 text-xs">
              <div className="flex items-center justify-between font-semibold text-foreground">
                <span>Context &amp; Token Telemetry</span>
                {usedPct !== null ? <span className="tabular-nums">{usedPct}% used</span> : null}
              </div>
              <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-muted-foreground">
                <span>Used tokens</span>
                <span className="text-right font-mono tabular-nums text-foreground">
                  {contextWindow.usedTokens.toLocaleString()}
                </span>
                {maxTokens !== null ? (
                  <>
                    <span>Context limit</span>
                    <span className="text-right font-mono tabular-nums text-foreground">
                      {maxTokens.toLocaleString()}
                    </span>
                  </>
                ) : null}
                {contextWindow.remainingTokens !== null ? (
                  <>
                    <span>Remaining</span>
                    <span className="text-right font-mono tabular-nums text-foreground">
                      {contextWindow.remainingTokens.toLocaleString()}
                    </span>
                  </>
                ) : null}
                {contextWindow.inputTokens !== null ? (
                  <>
                    <span>Input tokens</span>
                    <span className="text-right font-mono tabular-nums text-foreground">
                      {contextWindow.inputTokens.toLocaleString()}
                    </span>
                  </>
                ) : null}
                {contextWindow.cachedInputTokens !== null ? (
                  <>
                    <span>Cached input</span>
                    <span className="text-right font-mono tabular-nums text-success">
                      {contextWindow.cachedInputTokens.toLocaleString()}
                      {cacheHitPct !== null ? ` (${cacheHitPct}%)` : ""}
                    </span>
                  </>
                ) : null}
                {contextWindow.outputTokens !== null ? (
                  <>
                    <span>Output tokens</span>
                    <span className="text-right font-mono tabular-nums text-foreground">
                      {contextWindow.outputTokens.toLocaleString()}
                    </span>
                  </>
                ) : null}
                {contextWindow.reasoningOutputTokens !== null &&
                contextWindow.reasoningOutputTokens > 0 ? (
                  <>
                    <span>Reasoning tokens</span>
                    <span className="text-right font-mono tabular-nums text-foreground">
                      {contextWindow.reasoningOutputTokens.toLocaleString()}
                    </span>
                  </>
                ) : null}
                {contextWindow.autoCompactThreshold !== null ? (
                  <>
                    <span>Auto-compact at</span>
                    <span className="text-right font-mono tabular-nums text-foreground">
                      {formatContextWindowTokens(contextWindow.autoCompactThreshold)}
                    </span>
                  </>
                ) : null}
                {contextWindow.cost !== null ? (
                  <>
                    <span>Estimated cost</span>
                    <span className="text-right font-mono tabular-nums text-foreground">
                      {formatCost(contextWindow.cost)}
                    </span>
                  </>
                ) : null}
                {contextWindow.durationMs !== null && contextWindow.durationMs > 0 ? (
                  <>
                    <span>Provider duration</span>
                    <span className="text-right font-mono tabular-nums text-foreground">
                      {formatDurationMs(contextWindow.durationMs)}
                    </span>
                  </>
                ) : null}
              </div>
            </div>
          </PopoverPopup>
        </Popover>
      ) : null}

      {/* Branch & Git Status Pill */}
      {gitSummary.branch ? (
        <span className="inline-flex items-center gap-1.5 rounded-md border border-border/70 bg-card px-2 py-0.5 text-xs">
          {worktreePath ? (
            <FolderGit2Icon className="size-3.5 shrink-0 text-info" />
          ) : (
            <GitBranchIcon className="size-3.5 shrink-0 text-muted-foreground" />
          )}
          <span className="max-w-44 truncate font-mono text-2xs text-foreground/90">
            {gitSummary.branch}
          </span>
          {(gitSummary.aheadCount ?? 0) > 0 ? (
            <span className="font-mono text-3xs text-success">↑{gitSummary.aheadCount}</span>
          ) : null}
          {(gitSummary.behindCount ?? 0) > 0 ? (
            <span className="font-mono text-3xs text-warning">↓{gitSummary.behindCount}</span>
          ) : null}
          {hasDiff ? (
            <span className="inline-flex items-center gap-1 border-border/60 border-l pl-1.5 font-mono text-3xs tabular-nums">
              <span className="text-success">+{gitSummary.additions ?? 0}</span>
              <span className="text-destructive">-{gitSummary.deletions ?? 0}</span>
            </span>
          ) : null}
        </span>
      ) : null}

      {/* Tool Calls Telemetry Pill + Breakdown Popover */}
      {tools.total > 0 ? (
        <Popover>
          <PopoverTrigger
            render={
              <button
                type="button"
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border/70 bg-card px-2 py-0.5 text-xs transition-colors hover:bg-accent/50"
              />
            }
          >
            <WrenchIcon
              className={cn(
                "size-3.5 shrink-0",
                tools.running > 0 ? "text-warning" : "text-muted-foreground",
              )}
            />
            <span className="tabular-nums text-foreground/90">
              {tools.total} {tools.total === 1 ? "tool" : "tools"}
            </span>
            {tools.filesTouchedCount > 0 ? (
              <span className="text-muted-foreground tabular-nums">
                · {tools.filesTouchedCount} {tools.filesTouchedCount === 1 ? "file" : "files"}
              </span>
            ) : null}
            {tools.running > 0 ? (
              <Badge size="sm" variant="warning">
                {tools.running} running
              </Badge>
            ) : null}
            {tools.failed > 0 ? (
              <Badge size="sm" variant="error">
                <AlertTriangleIcon className="size-2.5" />
                {tools.failed}
              </Badge>
            ) : null}
          </PopoverTrigger>
          <PopoverPopup align="start" width="lg" padding="compact">
            <div className="flex flex-col gap-2.5 p-2 text-xs">
              <div className="flex items-center justify-between font-semibold text-foreground">
                <span>Tool Call Activity</span>
                <span className="font-normal text-muted-foreground tabular-nums">
                  {tools.total} total · {tools.filesTouchedCount} files touched
                </span>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {tools.counts.command > 0 ? (
                  <Badge size="sm" variant="secondary">
                    <TerminalIcon /> {tools.counts.command} shell
                  </Badge>
                ) : null}
                {tools.counts.file > 0 ? (
                  <Badge size="sm" variant="secondary">
                    <FileDiffIcon /> {tools.counts.file} edits
                  </Badge>
                ) : null}
                {tools.counts.search > 0 ? (
                  <Badge size="sm" variant="secondary">
                    <SearchIcon /> {tools.counts.search} search
                  </Badge>
                ) : null}
                {tools.counts.web > 0 ? (
                  <Badge size="sm" variant="secondary">
                    <GlobeIcon /> {tools.counts.web} web
                  </Badge>
                ) : null}
                {tools.counts.subagent > 0 ? (
                  <Badge size="sm" variant="secondary">
                    <BotIcon /> {tools.counts.subagent} subagents
                  </Badge>
                ) : null}
                {tools.counts.tool > 0 ? (
                  <Badge size="sm" variant="secondary">
                    <WrenchIcon /> {tools.counts.tool} MCP/other
                  </Badge>
                ) : null}
              </div>

              <ScrollArea className="max-h-64">
                <div className="flex flex-col gap-1">
                  {tools.recent.map((entry) => (
                    <div
                      key={entry.id}
                      className="flex items-center justify-between gap-2 rounded-md border border-border/50 bg-muted/20 px-2 py-1"
                    >
                      <span className="min-w-0 flex-1 truncate font-mono text-2xs text-foreground/90">
                        {entry.label}
                      </span>
                      <Badge
                        size="sm"
                        variant={
                          entry.failed
                            ? "error"
                            : entry.status === "running"
                              ? "warning"
                              : "secondary"
                        }
                      >
                        {entry.status}
                      </Badge>
                    </div>
                  ))}
                </div>
              </ScrollArea>
            </div>
          </PopoverPopup>
        </Popover>
      ) : null}

      {/* Active Model Pill */}
      {modelLabel ? (
        <span className="inline-flex items-center gap-1 rounded-md border border-border/70 bg-card px-2 py-0.5 text-2xs text-muted-foreground">
          <CpuIcon className="size-3 shrink-0" />
          <span className="max-w-36 truncate">{modelLabel}</span>
        </span>
      ) : null}

      {/* Linked Kanban Cards & Wiki Pages */}
      {links.cards.map((card) => (
        <button
          key={`card:${card.id}`}
          type="button"
          onClick={() =>
            void navigate({
              to: "/kanban",
              search: { project: card.projectId, card: card.id },
            })
          }
          className="inline-flex items-center gap-1.5 rounded-md border border-border/70 bg-card px-2 py-0.5 text-xs transition-colors hover:bg-accent/50"
        >
          <KanbanIcon className="size-3 shrink-0 text-primary" />
          <span className="max-w-36 truncate font-medium text-foreground/90">{card.title}</span>
          <span className="text-3xs text-muted-foreground">{card.columnTitle}</span>
        </button>
      ))}
      {links.pages.map((page) => (
        <button
          key={`page:${page.id}`}
          type="button"
          onClick={() =>
            void navigate({
              to: "/wiki",
              search: { project: page.projectId, page: page.id },
            })
          }
          className="inline-flex items-center gap-1.5 rounded-md border border-border/70 bg-card px-2 py-0.5 text-xs transition-colors hover:bg-accent/50"
        >
          <BookOpenTextIcon className="size-3 shrink-0 text-info" />
          <span className="max-w-36 truncate font-medium text-foreground/90">{page.title}</span>
        </button>
      ))}
    </div>
  );
}
