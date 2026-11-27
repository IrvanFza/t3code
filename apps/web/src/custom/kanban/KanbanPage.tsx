/* oxlint-disable t3code/no-untranslated-copy -- custom fork extension stays English to avoid upstream i18n catalog conflicts */
import {
  DndContext,
  PointerSensor,
  closestCorners,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  threadRuntimeIsActive,
  type EnvironmentProject,
} from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { useNavigate, useSearch } from "@tanstack/react-router";
import {
  BotIcon,
  CalendarIcon,
  CircleCheckIcon,
  FolderKanbanIcon,
  GripVerticalIcon,
  LayersIcon,
  Link2Icon,
  MessageSquareIcon,
  PlayIcon,
  PlusIcon,
  SearchIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import ChatMarkdown from "~/components/ChatMarkdown";
import { ProjectFavicon } from "~/components/ProjectFavicon";
import { ThreadLinkPicker } from "~/components/ThreadLinkPicker";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "~/components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Dialog, DialogPopup, DialogTitle } from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { Kbd } from "~/components/ui/kbd";
import { ScrollArea } from "~/components/ui/scroll-area";
import { SidebarInset } from "~/components/ui/sidebar";
import { Textarea } from "~/components/ui/textarea";
import { toastManager } from "~/components/ui/toast";
import { isElectron } from "~/env";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { cn } from "~/lib/utils";
import { useProjects, useVisibleThreadShells } from "~/state/entities";
import {
  createKanbanCard,
  createKanbanColumn,
  deleteKanbanCard,
  deleteKanbanColumn,
  fetchKanbanBoard,
  linkKanbanCardThread,
  moveKanbanCard,
  unlinkKanbanCardThread,
  updateKanbanCard,
  type KanbanBoardSnapshot,
  type KanbanCard,
  type KanbanColumn,
  type KanbanPriority,
} from "../api";
import {
  KANBAN_SHORTCUT_HINT,
  isEditableTarget,
  useCustomNavigationShortcuts,
} from "../useCustomShortcuts";

export interface KanbanSearch {
  readonly project?: string | undefined;
  readonly card?: string | undefined;
}

const PRIORITY_META: Readonly<
  Record<
    KanbanPriority,
    { readonly label: string; readonly variant: "secondary" | "info" | "warning" | "error" }
  >
> = {
  low: { label: "Low", variant: "secondary" },
  medium: { label: "Medium", variant: "info" },
  high: { label: "High", variant: "warning" },
  urgent: { label: "Urgent", variant: "error" },
};

const COLUMN_DOT_CLASS: Readonly<Record<string, string>> = {
  slate: "bg-muted-foreground/60",
  blue: "bg-info",
  amber: "bg-warning",
  violet: "bg-primary",
  emerald: "bg-success",
  rose: "bg-destructive",
};

const PRIORITIES: ReadonlyArray<KanbanPriority> = ["low", "medium", "high", "urgent"];

type ThreadShell = ReturnType<typeof useVisibleThreadShells>[number];

function columnDotClass(color: string): string {
  return COLUMN_DOT_CLASS[color] ?? COLUMN_DOT_CLASS.slate!;
}

function KanbanSortableCard({
  card,
  threadsByKey,
  projectTitle,
  onSelect,
  onOpenThread,
}: {
  readonly card: KanbanCard;
  readonly threadsByKey: ReadonlyMap<string, ThreadShell>;
  readonly projectTitle?: string | undefined;
  readonly onSelect: (card: KanbanCard) => void;
  readonly onOpenThread: (environmentId: string, threadId: string) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: `card:${card.id}`,
    data: { type: "card", card },
  });
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };
  const priorityMeta = PRIORITY_META[card.priority];

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn(
        "group rounded-xl border border-border/80 bg-card p-3 shadow-xs transition-colors hover:border-border",
        isDragging && "z-20 opacity-60 ring-2 ring-ring",
      )}
    >
      <div className="flex items-start gap-1.5">
        <button
          type="button"
          className="mt-0.5 cursor-grab text-muted-foreground/50 opacity-0 transition-opacity hover:text-foreground group-hover:opacity-100 active:cursor-grabbing"
          aria-label="Drag card"
          {...attributes}
          {...listeners}
        >
          <GripVerticalIcon className="size-3.5" />
        </button>
        <button type="button" className="min-w-0 flex-1 text-left" onClick={() => onSelect(card)}>
          <div className="line-clamp-2 font-medium text-foreground text-sm leading-snug">
            {card.title}
          </div>
          {card.descriptionMd.trim().length > 0 ? (
            <p className="mt-1 line-clamp-2 text-muted-foreground text-xs leading-relaxed">
              {card.descriptionMd.replace(/[#>*_`]/g, "").trim()}
            </p>
          ) : null}
        </button>
      </div>

      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        <Badge size="sm" variant={priorityMeta.variant}>
          {priorityMeta.label}
        </Badge>
        {projectTitle ? (
          <Badge size="sm" variant="outline">
            {projectTitle}
          </Badge>
        ) : null}
        {card.labels.map((label) => (
          <Badge key={label} size="sm" variant="secondary">
            {label}
          </Badge>
        ))}
        {card.dueAt ? (
          <span className="inline-flex items-center gap-1 text-2xs text-muted-foreground">
            <CalendarIcon className="size-3" />
            {card.dueAt.slice(0, 10)}
          </span>
        ) : null}
      </div>

      {card.linkedThreads.length > 0 ? (
        <div className="mt-2.5 flex flex-col gap-1 border-border/60 border-t pt-2">
          {card.linkedThreads.map((link) => {
            const shell = threadsByKey.get(`${link.environmentId}:${link.threadId}`);
            const active = shell ? threadRuntimeIsActive(shell.runtime) : false;
            const settled = shell?.settled === true;
            return (
              <button
                key={`${link.environmentId}:${link.threadId}`}
                type="button"
                onClick={() => onOpenThread(link.environmentId, link.threadId)}
                className="flex items-center gap-1.5 rounded-md bg-muted/50 px-2 py-1 text-left text-xs transition-colors hover:bg-muted"
              >
                {active ? (
                  <PlayIcon className="size-3 shrink-0 text-warning" />
                ) : settled ? (
                  <CircleCheckIcon className="size-3 shrink-0 text-success" />
                ) : (
                  <MessageSquareIcon className="size-3 shrink-0 text-muted-foreground" />
                )}
                <span className="min-w-0 flex-1 truncate text-foreground/90">
                  {shell?.title || link.threadId.slice(0, 12)}
                </span>
                {shell?.branch ? (
                  <span className="max-w-20 shrink-0 truncate font-mono text-3xs text-muted-foreground">
                    {shell.branch}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function KanbanColumnView({
  column,
  cards,
  threadsByKey,
  onAddCard,
  onDeleteColumn,
  onSelectCard,
  onOpenThread,
}: {
  readonly column: KanbanColumn;
  readonly cards: ReadonlyArray<KanbanCard>;
  readonly threadsByKey: ReadonlyMap<string, ThreadShell>;
  readonly onAddCard: (columnId: string, title: string) => Promise<void>;
  readonly onDeleteColumn: (columnId: string) => Promise<void>;
  readonly onSelectCard: (card: KanbanCard) => void;
  readonly onOpenThread: (environmentId: string, threadId: string) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: `column:${column.id}`,
    data: { type: "column", column },
  });
  const [adding, setAdding] = useState(false);
  const [draftTitle, setDraftTitle] = useState("");
  const [saving, setSaving] = useState(false);

  const submitNewCard = async () => {
    const trimmed = draftTitle.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    await onAddCard(column.id, trimmed);
    setDraftTitle("");
    setAdding(false);
    setSaving(false);
  };

  const overWip = column.wipLimit !== null && cards.length > column.wipLimit;

  return (
    <div
      ref={setNodeRef}
      className={cn(
        "flex h-full w-76 shrink-0 flex-col rounded-2xl border border-border/70 bg-muted/25",
        isOver && "border-ring bg-accent/20",
      )}
    >
      <div className="flex items-center justify-between gap-2 px-3 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className={cn("size-2 shrink-0 rounded-full", columnDotClass(column.color))} />
          <h3 className="truncate font-semibold text-foreground text-xs tracking-tight">
            {column.title}
          </h3>
          <Badge size="sm" variant={overWip ? "error" : "secondary"}>
            {column.wipLimit !== null ? `${cards.length}/${column.wipLimit}` : cards.length}
          </Badge>
        </div>
        <div className="flex items-center gap-0.5">
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label="Add card"
            onClick={() => setAdding(true)}
          >
            <PlusIcon />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost-destructive"
            aria-label="Delete column"
            onClick={() => void onDeleteColumn(column.id)}
          >
            <Trash2Icon />
          </Button>
        </div>
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <SortableContext
          items={cards.map((card) => `card:${card.id}`)}
          strategy={verticalListSortingStrategy}
        >
          <div className="flex min-h-16 flex-col gap-2 px-2 pb-2">
            {cards.map((card) => (
              <KanbanSortableCard
                key={card.id}
                card={card}
                threadsByKey={threadsByKey}
                onSelect={onSelectCard}
                onOpenThread={onOpenThread}
              />
            ))}
          </div>
        </SortableContext>

        {adding ? (
          <div className="mt-2 flex flex-col gap-2 rounded-xl border border-border bg-card p-2.5">
            <Input
              size="compact"
              placeholder="Card title..."
              value={draftTitle}
              onChange={(event) => setDraftTitle(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void submitNewCard();
                } else if (event.key === "Escape") {
                  setAdding(false);
                  setDraftTitle("");
                }
              }}
              autoFocus
            />
            <div className="flex items-center justify-end gap-1.5">
              <Button
                size="xs"
                variant="ghost"
                onClick={() => {
                  setAdding(false);
                  setDraftTitle("");
                }}
              >
                Cancel
              </Button>
              <Button
                size="xs"
                disabled={saving || !draftTitle.trim()}
                onClick={() => void submitNewCard()}
              >
                Add
              </Button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="mt-2 flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-muted-foreground text-xs transition-colors hover:bg-muted/70 hover:text-foreground"
          >
            <PlusIcon className="size-3.5" />
            Add card
          </button>
        )}
      </ScrollArea>
    </div>
  );
}

function KanbanCardDialog({
  card,
  columns,
  projects,
  threadsByKey,
  onClose,
  onUpdated,
  onDeleted,
  onOpenThread,
  onStartThread,
}: {
  readonly card: KanbanCard;
  readonly columns: ReadonlyArray<KanbanColumn>;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly threadsByKey: ReadonlyMap<string, ThreadShell>;
  readonly onClose: () => void;
  readonly onUpdated: (card: KanbanCard) => void;
  readonly onDeleted: (cardId: string) => void;
  readonly onOpenThread: (environmentId: string, threadId: string) => void;
  readonly onStartThread: (card: KanbanCard) => void;
}) {
  const [title, setTitle] = useState(card.title);
  const [descriptionMd, setDescriptionMd] = useState(card.descriptionMd);
  const [priority, setPriority] = useState<KanbanPriority>(card.priority);
  const [columnId, setColumnId] = useState(card.columnId);
  const [labelsInput, setLabelsInput] = useState(card.labels.join(", "));
  const [dueAt, setDueAt] = useState(card.dueAt?.slice(0, 10) ?? "");
  const [descTab, setDescTab] = useState<"write" | "preview">("write");
  const [saving, setSaving] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);

  const project = projects.find((entry) => entry.id === card.projectId) ?? null;
  const projectColumns = columns.filter((col) => col.projectId === card.projectId);
  const pickerEnvironmentId = (project?.environmentId ?? projects[0]?.environmentId) as
    | EnvironmentId
    | undefined;

  const saveChanges = async () => {
    const trimmed = title.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    let saved = false;
    try {
      const updated = await updateKanbanCard(card.id, {
        title: trimmed,
        descriptionMd,
        priority,
        columnId,
        labels: labelsInput
          .split(",")
          .map((label) => label.trim())
          .filter((label) => label.length > 0),
        dueAt: dueAt.trim() ? dueAt.trim() : null,
      });
      onUpdated(updated);
      saved = true;
    } catch (error) {
      toastManager.add({
        type: "error",
        title: "Failed to save card",
        description: error instanceof Error ? error.message : "Unknown error",
      });
    }
    setSaving(false);
    if (saved) onClose();
  };

  const handleLinkThread = async (threadId: ThreadId) => {
    if (!pickerEnvironmentId) return;
    try {
      const updated = await linkKanbanCardThread(card.id, {
        environmentId: pickerEnvironmentId,
        threadId,
      });
      onUpdated(updated);
      setPickerOpen(false);
    } catch (error) {
      toastManager.add({
        type: "error",
        title: "Failed to link thread",
        description: error instanceof Error ? error.message : "Unknown error",
      });
    }
  };

  const handleUnlinkThread = async (environmentId: string, threadId: string) => {
    try {
      const updated = await unlinkKanbanCardThread(card.id, { environmentId, threadId });
      onUpdated(updated);
    } catch (error) {
      toastManager.add({
        type: "error",
        title: "Failed to unlink thread",
        description: error instanceof Error ? error.message : "Unknown error",
      });
    }
  };

  const handleDelete = async () => {
    try {
      await deleteKanbanCard(card.id);
      onDeleted(card.id);
      onClose();
    } catch (error) {
      toastManager.add({
        type: "error",
        title: "Failed to delete card",
        description: error instanceof Error ? error.message : "Unknown error",
      });
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogPopup className="max-w-2xl">
        <div className="flex flex-col gap-4 p-5">
          <div className="flex items-center justify-between gap-2">
            <DialogTitle>Edit Kanban Card</DialogTitle>
            {project ? (
              <Badge variant="outline">
                <ProjectFavicon project={project} className="size-3.5" />
                {project.title}
              </Badge>
            ) : null}
          </div>

          <div className="flex flex-col gap-3">
            <Input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="Card title"
            />

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <div className="flex flex-col gap-1">
                <span className="text-muted-foreground text-xs">Column</span>
                <select
                  value={columnId}
                  onChange={(event) => setColumnId(event.target.value)}
                  className="h-8 rounded-lg border border-input bg-background px-2.5 text-sm text-foreground outline-none focus:border-ring"
                >
                  {projectColumns.map((col) => (
                    <option key={col.id} value={col.id}>
                      {col.title}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-1">
                <span className="text-muted-foreground text-xs">Priority</span>
                <select
                  value={priority}
                  onChange={(event) => setPriority(event.target.value as KanbanPriority)}
                  className="h-8 rounded-lg border border-input bg-background px-2.5 text-sm text-foreground outline-none focus:border-ring"
                >
                  {PRIORITIES.map((value) => (
                    <option key={value} value={value}>
                      {PRIORITY_META[value].label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-1">
                <span className="text-muted-foreground text-xs">Due date</span>
                <Input
                  type="date"
                  size="sm"
                  value={dueAt}
                  onChange={(event) => setDueAt(event.target.value)}
                />
              </div>
            </div>

            <div className="flex flex-col gap-1">
              <span className="text-muted-foreground text-xs">Labels (comma separated)</span>
              <Input
                size="sm"
                value={labelsInput}
                onChange={(event) => setLabelsInput(event.target.value)}
                placeholder="backend, bug, ui"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground text-xs">Description (Markdown)</span>
                <div className="flex items-center gap-1">
                  <Button
                    size="micro"
                    variant={descTab === "write" ? "secondary" : "ghost"}
                    onClick={() => setDescTab("write")}
                  >
                    Write
                  </Button>
                  <Button
                    size="micro"
                    variant={descTab === "preview" ? "secondary" : "ghost"}
                    onClick={() => setDescTab("preview")}
                  >
                    Preview
                  </Button>
                </div>
              </div>
              {descTab === "write" ? (
                <Textarea
                  rows={6}
                  value={descriptionMd}
                  onChange={(event) => setDescriptionMd(event.target.value)}
                  placeholder="Write task notes, acceptance criteria, or links..."
                />
              ) : (
                <div className="min-h-28 rounded-lg border border-border bg-muted/20 p-3 text-sm">
                  {descriptionMd.trim() ? (
                    <ChatMarkdown text={descriptionMd} cwd={project?.workspaceRoot} />
                  ) : (
                    <span className="text-muted-foreground italic">No description yet.</span>
                  )}
                </div>
              )}
            </div>

            <div className="flex flex-col gap-2 rounded-xl border border-border/80 bg-muted/20 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 font-medium text-xs text-foreground">
                  <Link2Icon className="size-3.5" />
                  Linked Threads ({card.linkedThreads.length})
                </span>
                <div className="flex items-center gap-1.5">
                  {pickerEnvironmentId ? (
                    <Button size="xs" variant="outline" onClick={() => setPickerOpen(true)}>
                      <Link2Icon />
                      Link thread
                    </Button>
                  ) : null}
                  {project ? (
                    <Button size="xs" variant="secondary" onClick={() => onStartThread(card)}>
                      <BotIcon />
                      Start thread
                    </Button>
                  ) : null}
                </div>
              </div>

              {card.linkedThreads.length === 0 ? (
                <p className="text-muted-foreground text-xs">
                  No threads linked yet. Attach an existing thread or launch a new agent thread from
                  this card.
                </p>
              ) : (
                <div className="flex flex-col gap-1.5">
                  {card.linkedThreads.map((link) => {
                    const shell = threadsByKey.get(`${link.environmentId}:${link.threadId}`);
                    return (
                      <div
                        key={`${link.environmentId}:${link.threadId}`}
                        className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-card px-2.5 py-1.5"
                      >
                        <button
                          type="button"
                          onClick={() => onOpenThread(link.environmentId, link.threadId)}
                          className="flex min-w-0 flex-1 items-center gap-2 text-left text-xs hover:underline"
                        >
                          <MessageSquareIcon className="size-3.5 shrink-0 text-muted-foreground" />
                          <span className="truncate font-medium">
                            {shell?.title || link.threadId}
                          </span>
                          {shell?.branch ? (
                            <Badge size="sm" variant="outline">
                              {shell.branch}
                            </Badge>
                          ) : null}
                        </button>
                        <Button
                          size="icon-micro"
                          variant="ghost-destructive"
                          aria-label="Unlink thread"
                          onClick={() => void handleUnlinkThread(link.environmentId, link.threadId)}
                        >
                          <XIcon />
                        </Button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center justify-between border-border border-t pt-3">
            <Button size="sm" variant="destructive-outline" onClick={() => void handleDelete()}>
              <Trash2Icon />
              Delete card
            </Button>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <Button
                size="sm"
                disabled={saving || !title.trim()}
                onClick={() => void saveChanges()}
              >
                Save changes
              </Button>
            </div>
          </div>
        </div>

        {pickerOpen && pickerEnvironmentId ? (
          <Dialog open onOpenChange={setPickerOpen}>
            <DialogPopup className="max-w-md" showCloseButton={false}>
              <DialogTitle className="sr-only">Link a thread</DialogTitle>
              <ThreadLinkPicker
                environmentId={pickerEnvironmentId}
                pending={false}
                isLinked={(candidate) =>
                  card.linkedThreads.some(
                    (link) =>
                      link.threadId === candidate.id && link.environmentId === pickerEnvironmentId,
                  )
                }
                onSelect={(threadId) => void handleLinkThread(threadId)}
              />
            </DialogPopup>
          </Dialog>
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}

export function KanbanPage() {
  useCustomNavigationShortcuts();

  const navigate = useNavigate({ from: "/kanban" });
  const search = useSearch({ from: "/_chat/kanban" });
  const projects = useProjects();
  const threads = useVisibleThreadShells();
  const handleNewThread = useNewThreadHandler();
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const nonScratchProjects = projects.filter((project) => !project.isScratch);
  const selectedProjectId =
    search.project === "all"
      ? "all"
      : search.project && nonScratchProjects.some((p) => p.id === search.project)
        ? search.project
        : (nonScratchProjects[0]?.id ?? "all");

  const [board, setBoard] = useState<KanbanBoardSnapshot>({ columns: [], cards: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [priorityFilter, setPriorityFilter] = useState<KanbanPriority | "all">("all");
  const [selectedCardId, setSelectedCardId] = useState<string | null>(search.card ?? null);
  const [addingColumn, setAddingColumn] = useState(false);
  const [newColumnTitle, setNewColumnTitle] = useState("");
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickAddTitle, setQuickAddTitle] = useState("");

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- page-level keyboard shortcuts for Kanban (/ search, c quick-add card)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.metaKey || event.ctrlKey || event.altKey || isEditableTarget(event.target)) return;
      if (event.key === "/") {
        event.preventDefault();
        searchInputRef.current?.focus();
      } else if (event.key.toLowerCase() === "c" && !selectedCardId && board.columns.length > 0) {
        event.preventDefault();
        setQuickAddOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [board.columns.length, selectedCardId]);

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  const loadBoard = async (projectFilter: string) => {
    setLoading(true);
    setError(null);
    try {
      const next = await fetchKanbanBoard({
        projectId: projectFilter === "all" ? undefined : projectFilter,
      });
      setBoard(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load Kanban board.");
    }
    setLoading(false);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches kanban state from /api/custom when project selection changes
  useEffect(() => {
    const controller = new AbortController();
    void fetchKanbanBoard({
      projectId: selectedProjectId === "all" ? undefined : selectedProjectId,
      signal: controller.signal,
    })
      .then((next) => {
        setBoard(next);
        setError(null);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Failed to load Kanban board.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [selectedProjectId]);

  const threadsByKey = new Map(
    threads.map((thread) => [`${thread.environmentId}:${thread.id}`, thread] as const),
  );
  const projectsById = new Map(projects.map((project) => [project.id, project] as const));

  const normalizedQuery = query.trim().toLowerCase();
  const filteredCards = board.cards.filter((card) => {
    if (priorityFilter !== "all" && card.priority !== priorityFilter) return false;
    if (!normalizedQuery) return true;
    return (
      card.title.toLowerCase().includes(normalizedQuery) ||
      card.descriptionMd.toLowerCase().includes(normalizedQuery) ||
      card.labels.some((label) => label.toLowerCase().includes(normalizedQuery))
    );
  });

  const activeCard =
    selectedCardId !== null
      ? (board.cards.find((card) => card.id === selectedCardId) ?? null)
      : null;

  const setProjectSelection = (nextProjectId: string) => {
    void navigate({
      search: (prev) => ({ ...prev, project: nextProjectId }),
      replace: true,
    });
  };

  const handleAddCard = async (projectId: string, columnId: string, title: string) => {
    try {
      const created = await createKanbanCard({ projectId, columnId, title });
      setBoard((prev) => ({ ...prev, cards: [...prev.cards, created] }));
    } catch (err) {
      toastManager.add({
        type: "error",
        title: "Failed to create card",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    }
  };

  const handleAddColumn = async () => {
    const trimmed = newColumnTitle.trim();
    if (!trimmed || selectedProjectId === "all") return;
    try {
      const created = await createKanbanColumn({
        projectId: selectedProjectId,
        title: trimmed,
      });
      setBoard((prev) => ({ ...prev, columns: [...prev.columns, created] }));
      setNewColumnTitle("");
      setAddingColumn(false);
    } catch (err) {
      toastManager.add({
        type: "error",
        title: "Failed to add column",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    }
  };

  const handleDeleteColumn = async (columnId: string) => {
    try {
      await deleteKanbanColumn(columnId);
      setBoard((prev) => ({
        columns: prev.columns.filter((col) => col.id !== columnId),
        cards: prev.cards.filter((card) => card.columnId !== columnId),
      }));
    } catch (err) {
      toastManager.add({
        type: "error",
        title: "Failed to delete column",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    }
  };

  const handleDragEnd = async (event: DragEndEvent) => {
    const activeId = String(event.active.id);
    const overId = event.over ? String(event.over.id) : null;
    if (!overId || !activeId.startsWith("card:") || activeId === overId) return;

    const cardId = activeId.slice("card:".length);
    const dragged = board.cards.find((card) => card.id === cardId);
    if (!dragged) return;

    let targetColumnId = dragged.columnId;
    let targetPosition = dragged.position;

    if (overId.startsWith("column:")) {
      targetColumnId = overId.slice("column:".length);
      const colCards = board.cards.filter(
        (card) => card.columnId === targetColumnId && card.id !== cardId,
      );
      targetPosition = (colCards.at(-1)?.position ?? 0) + 1000;
    } else if (overId.startsWith("card:")) {
      const overCardId = overId.slice("card:".length);
      const overCard = board.cards.find((card) => card.id === overCardId);
      if (!overCard) return;
      targetColumnId = overCard.columnId;
      const colCards = board.cards
        .filter((card) => card.columnId === targetColumnId && card.id !== cardId)
        .toSorted((a, b) => a.position - b.position);
      const overIndex = colCards.findIndex((card) => card.id === overCardId);
      const prevPos = overIndex > 0 ? (colCards[overIndex - 1]?.position ?? 0) : 0;
      targetPosition = (prevPos + overCard.position) / 2;
    }

    setBoard((prev) => ({
      ...prev,
      cards: prev.cards.map((card) =>
        card.id === cardId ? { ...card, columnId: targetColumnId, position: targetPosition } : card,
      ),
    }));

    try {
      await moveKanbanCard(cardId, { columnId: targetColumnId, position: targetPosition });
      await loadBoard(selectedProjectId);
    } catch (err) {
      toastManager.add({
        type: "error",
        title: "Failed to move card",
        description: err instanceof Error ? err.message : "Unknown error",
      });
      await loadBoard(selectedProjectId);
    }
  };

  const openThread = (environmentId: string, threadId: string) => {
    void navigate({
      to: "/$environmentId/$threadId",
      params: {
        environmentId: environmentId as EnvironmentId,
        threadId: threadId as ThreadId,
      },
    });
  };

  const startThreadFromCard = async (card: KanbanCard) => {
    const project = projectsById.get(card.projectId);
    if (!project) return;
    const promptLines = [
      `Task: ${card.title}`,
      ...(card.descriptionMd.trim() ? ["", card.descriptionMd.trim()] : []),
    ];
    const created = await handleNewThread(
      scopeProjectRef(project.environmentId, project.id as ProjectId),
      { prompt: promptLines.join("\n") },
    );
    if (created) {
      await linkKanbanCardThread(card.id, {
        environmentId: project.environmentId,
        threadId: created.threadId,
      }).catch(() => undefined);
    }
    setSelectedCardId(null);
  };

  // Group columns by project when viewing "All Projects"
  const projectGroups =
    selectedProjectId === "all"
      ? Array.from(
          new Set([
            ...nonScratchProjects.map((project) => project.id),
            ...board.columns.map((col) => col.projectId),
          ]),
        )
      : [selectedProjectId];

  return (
    <SidebarInset className="flex h-dvh min-h-0 flex-col overflow-hidden">
      <WorkspacePageHeader electron={isElectron}>
        <WorkspaceBreadcrumb>
          <WorkspaceBreadcrumbItem>Kanban</WorkspaceBreadcrumbItem>
        </WorkspaceBreadcrumb>
        <span className="hidden items-center gap-1 text-2xs text-muted-foreground md:inline-flex">
          <Kbd>{KANBAN_SHORTCUT_HINT}</Kbd>
          <span>toggle</span>
          <span className="mx-0.5">·</span>
          <Kbd>/</Kbd>
          <span>filter</span>
          <span className="mx-0.5">·</span>
          <Kbd>C</Kbd>
          <span>new card</span>
        </span>
        <div className="ml-auto flex items-center gap-2">
          <div className="relative w-48 sm:w-64">
            <Input
              ref={searchInputRef}
              size="compact"
              placeholder="Filter cards ( / )..."
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          <select
            aria-label="Filter priority"
            value={priorityFilter}
            onChange={(event) => setPriorityFilter(event.target.value as KanbanPriority | "all")}
            className="h-7 rounded-md border border-input bg-background px-2 text-xs text-foreground outline-none focus:border-ring"
          >
            <option value="all">All priorities</option>
            {PRIORITIES.map((priority) => (
              <option key={priority} value={priority}>
                {PRIORITY_META[priority].label}
              </option>
            ))}
          </select>
          {selectedProjectId !== "all" ? (
            <Button size="xs" variant="outline" onClick={() => setAddingColumn(true)}>
              <PlusIcon />
              Column
            </Button>
          ) : null}
        </div>
      </WorkspacePageHeader>

      <div className="flex items-center gap-1.5 overflow-x-auto border-border/60 border-b px-4 py-2">
        <Button
          size="xs"
          variant={selectedProjectId === "all" ? "secondary" : "ghost"}
          onClick={() => setProjectSelection("all")}
        >
          <LayersIcon />
          All projects
        </Button>
        {nonScratchProjects.map((project) => (
          <Button
            key={`${project.environmentId}:${project.id}`}
            size="xs"
            variant={selectedProjectId === project.id ? "secondary" : "ghost"}
            onClick={() => setProjectSelection(project.id)}
          >
            <ProjectFavicon project={project} className="size-3.5" />
            <span className="max-w-36 truncate">{project.title}</span>
          </Button>
        ))}
      </div>

      {error ? (
        <div className="m-4 rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-destructive text-sm">
          {error}
        </div>
      ) : null}

      {loading && board.columns.length === 0 ? (
        <div className="flex flex-1 items-center justify-center text-muted-foreground text-sm">
          Loading board...
        </div>
      ) : nonScratchProjects.length === 0 && board.columns.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
          <FolderKanbanIcon className="size-8 text-muted-foreground/60" />
          <p className="font-medium text-sm">No projects registered yet</p>
          <p className="max-w-sm text-muted-foreground text-xs">
            Add a project in T3 Code to start organizing cards and linking agent threads.
          </p>
        </div>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCorners}
          onDragEnd={(event) => void handleDragEnd(event)}
        >
          <div className="min-h-0 flex-1 overflow-auto p-4">
            <div className="flex flex-col gap-6">
              {projectGroups.map((projectId) => {
                const project = projectsById.get(projectId);
                const cols = board.columns
                  .filter((col) => col.projectId === projectId)
                  .toSorted((a, b) => a.position - b.position);
                if (selectedProjectId === "all" && cols.length === 0) {
                  return null;
                }
                return (
                  <section key={projectId} className="flex flex-col gap-2.5">
                    {selectedProjectId === "all" ? (
                      <div className="flex items-center justify-between">
                        <button
                          type="button"
                          onClick={() => setProjectSelection(projectId)}
                          className="flex items-center gap-2 font-semibold text-sm text-foreground hover:underline"
                        >
                          {project ? <ProjectFavicon project={project} className="size-4" /> : null}
                          <span>{project?.title ?? `Project ${projectId.slice(0, 8)}`}</span>
                        </button>
                      </div>
                    ) : null}
                    <div className="flex min-h-[26rem] items-stretch gap-3 overflow-x-auto pb-2">
                      {cols.map((column) => {
                        const colCards = filteredCards
                          .filter((card) => card.columnId === column.id)
                          .toSorted((a, b) => a.position - b.position);
                        return (
                          <KanbanColumnView
                            key={column.id}
                            column={column}
                            cards={colCards}
                            threadsByKey={threadsByKey}
                            onAddCard={(colId, title) => handleAddCard(projectId, colId, title)}
                            onDeleteColumn={handleDeleteColumn}
                            onSelectCard={(card) => setSelectedCardId(card.id)}
                            onOpenThread={openThread}
                          />
                        );
                      })}
                      {selectedProjectId !== "all" && addingColumn ? (
                        <div className="flex h-fit w-72 shrink-0 flex-col gap-2 rounded-2xl border border-border bg-card p-3">
                          <Input
                            size="compact"
                            placeholder="Column name..."
                            value={newColumnTitle}
                            onChange={(event) => setNewColumnTitle(event.target.value)}
                            onKeyDown={(event) => {
                              if (event.key === "Enter") void handleAddColumn();
                              if (event.key === "Escape") setAddingColumn(false);
                            }}
                            autoFocus
                          />
                          <div className="flex justify-end gap-1.5">
                            <Button
                              size="xs"
                              variant="ghost"
                              onClick={() => setAddingColumn(false)}
                            >
                              Cancel
                            </Button>
                            <Button size="xs" onClick={() => void handleAddColumn()}>
                              Create
                            </Button>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  </section>
                );
              })}

              {selectedProjectId === "all" && board.columns.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
                  <SearchIcon className="size-7 text-muted-foreground/60" />
                  <p className="font-medium text-sm">
                    Select a project tab above to initialize its board
                  </p>
                  <p className="max-w-md text-muted-foreground text-xs">
                    Each project automatically gets Backlog, To Do, In Progress, Review, and Done
                    columns stored in your local custom SQLite database.
                  </p>
                </div>
              ) : null}
            </div>
          </div>
        </DndContext>
      )}

      {quickAddOpen && board.columns[0] ? (
        <Dialog open onOpenChange={setQuickAddOpen}>
          <DialogPopup className="max-w-md">
            <div className="flex flex-col gap-3 p-5">
              <DialogTitle>New card in {board.columns[0].title}</DialogTitle>
              <Input
                autoFocus
                placeholder="Card title..."
                value={quickAddTitle}
                onChange={(event) => setQuickAddTitle(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && quickAddTitle.trim()) {
                    event.preventDefault();
                    const firstCol = board.columns[0]!;
                    void handleAddCard(firstCol.projectId, firstCol.id, quickAddTitle.trim()).then(
                      () => {
                        setQuickAddTitle("");
                        setQuickAddOpen(false);
                      },
                    );
                  }
                }}
              />
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="ghost" onClick={() => setQuickAddOpen(false)}>
                  Cancel
                </Button>
                <Button
                  size="sm"
                  disabled={!quickAddTitle.trim()}
                  onClick={() => {
                    const firstCol = board.columns[0]!;
                    void handleAddCard(firstCol.projectId, firstCol.id, quickAddTitle.trim()).then(
                      () => {
                        setQuickAddTitle("");
                        setQuickAddOpen(false);
                      },
                    );
                  }}
                >
                  Create card
                </Button>
              </div>
            </div>
          </DialogPopup>
        </Dialog>
      ) : null}

      {activeCard ? (
        <KanbanCardDialog
          key={activeCard.id}
          card={activeCard}
          columns={board.columns}
          projects={projects}
          threadsByKey={threadsByKey}
          onClose={() => setSelectedCardId(null)}
          onUpdated={(updated) =>
            setBoard((prev) => ({
              ...prev,
              cards: prev.cards.map((card) => (card.id === updated.id ? updated : card)),
            }))
          }
          onDeleted={(cardId) =>
            setBoard((prev) => ({
              ...prev,
              cards: prev.cards.filter((card) => card.id !== cardId),
            }))
          }
          onOpenThread={openThread}
          onStartThread={(card) => void startThreadFromCard(card)}
        />
      ) : null}
    </SidebarInset>
  );
}
