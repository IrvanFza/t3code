/* oxlint-disable t3code/no-untranslated-copy -- custom fork extension stays English to avoid upstream i18n catalog conflicts */
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { useNavigate, useSearch } from "@tanstack/react-router";
import {
  BookOpenTextIcon,
  BotIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  Columns2Icon,
  EyeIcon,
  FilePlus2Icon,
  FileTextIcon,
  FolderIcon,
  FolderOpenIcon,
  FolderPlusIcon,
  Link2Icon,
  MessageSquareIcon,
  PenLineIcon,
  PinIcon,
  PinOffIcon,
  PlusIcon,
  SaveIcon,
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
import { toastManager } from "~/components/ui/toast";
import { isElectron } from "~/env";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { cn } from "~/lib/utils";
import { useProjects, useVisibleThreadShells } from "~/state/entities";
import {
  createWikiPage,
  deleteWikiPage,
  fetchWikiPage,
  fetchWikiPages,
  linkWikiPageThread,
  unlinkWikiPageThread,
  updateWikiPage,
  type WikiNodeKind,
  type WikiPageDetail,
  type WikiPageSummary,
} from "../api";
import {
  WIKI_SHORTCUT_HINT,
  isEditableTarget,
  useCustomNavigationShortcuts,
} from "../useCustomShortcuts";

export interface WikiSearch {
  readonly project?: string | undefined;
  readonly page?: string | undefined;
}

type EditorViewMode = "split" | "write" | "preview";

function collectDescendantIds(pages: ReadonlyArray<WikiPageSummary>, rootId: string): Set<string> {
  const result = new Set<string>([rootId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const page of pages) {
      if (page.parentId !== null && result.has(page.parentId) && !result.has(page.id)) {
        result.add(page.id);
        changed = true;
      }
    }
  }
  return result;
}

function buildFolderPathOptions(
  projectPages: ReadonlyArray<WikiPageSummary>,
  excludeIds: ReadonlySet<string>,
): ReadonlyArray<{ readonly id: string; readonly label: string }> {
  const byId = new Map(projectPages.map((page) => [page.id, page] as const));
  const folders = projectPages.filter((page) => page.kind === "folder" && !excludeIds.has(page.id));
  const pathOf = (folder: WikiPageSummary): string => {
    const parts: Array<string> = [folder.title];
    const seen = new Set<string>([folder.id]);
    let cursor = folder.parentId;
    while (cursor !== null && !seen.has(cursor)) {
      seen.add(cursor);
      const parent = byId.get(cursor);
      if (!parent) break;
      parts.unshift(parent.title);
      cursor = parent.parentId;
    }
    return parts.join(" / ");
  };
  return folders
    .map((folder) => ({ id: folder.id, label: pathOf(folder) }))
    .toSorted((a, b) => a.label.localeCompare(b.label));
}

function WikiTreeBranch({
  pages,
  parentId,
  depth,
  selectedPageId,
  collapsedFolders,
  onToggleFolder,
  onSelect,
  onCreateChild,
}: {
  readonly pages: ReadonlyArray<WikiPageSummary>;
  readonly parentId: string | null;
  readonly depth: number;
  readonly selectedPageId: string | null;
  readonly collapsedFolders: ReadonlySet<string>;
  readonly onToggleFolder: (folderId: string) => void;
  readonly onSelect: (pageId: string) => void;
  readonly onCreateChild: (projectId: string, parentId: string, kind: WikiNodeKind) => void;
}) {
  const children = pages.filter((page) => page.parentId === parentId);
  if (children.length === 0) return null;

  return (
    <div className="flex flex-col gap-0.5">
      {children.map((page) => {
        const selected = page.id === selectedPageId;
        const isFolder = page.kind === "folder";
        const directChildCount = pages.filter((candidate) => candidate.parentId === page.id).length;
        const collapsed = isFolder && collapsedFolders.has(page.id);

        return (
          <div key={page.id}>
            <div
              className={cn(
                "group flex items-center gap-1 rounded-lg px-2 py-1 text-xs transition-colors",
                selected
                  ? "bg-accent font-medium text-accent-foreground"
                  : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
              )}
              style={{ paddingLeft: `${8 + depth * 14}px` }}
            >
              {isFolder ? (
                <button
                  type="button"
                  aria-label={collapsed ? "Expand folder" : "Collapse folder"}
                  onClick={() => onToggleFolder(page.id)}
                  className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-background hover:text-foreground"
                >
                  {collapsed ? (
                    <ChevronRightIcon className="size-3" />
                  ) : (
                    <ChevronDownIcon className="size-3" />
                  )}
                </button>
              ) : null}

              <button
                type="button"
                className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                onClick={() => onSelect(page.id)}
              >
                {page.icon ? (
                  <span className="shrink-0 text-xs">{page.icon}</span>
                ) : isFolder ? (
                  collapsed ? (
                    <FolderIcon className="size-3.5 shrink-0 text-warning/85" />
                  ) : (
                    <FolderOpenIcon className="size-3.5 shrink-0 text-warning/85" />
                  )
                ) : (
                  <FileTextIcon className="size-3.5 shrink-0 opacity-70" />
                )}
                <span className="truncate">{page.title}</span>
                {isFolder && directChildCount > 0 ? (
                  <span className="text-3xs text-muted-foreground/80 tabular-nums">
                    {directChildCount}
                  </span>
                ) : null}
                {page.pinned ? <PinIcon className="size-2.5 shrink-0 opacity-60" /> : null}
              </button>

              <div className="flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                {isFolder ? (
                  <button
                    type="button"
                    aria-label="New subfolder"
                    onClick={() => onCreateChild(page.projectId, page.id, "folder")}
                    className="rounded p-0.5 text-muted-foreground hover:bg-background hover:text-foreground"
                  >
                    <FolderPlusIcon className="size-3" />
                  </button>
                ) : null}
                <button
                  type="button"
                  aria-label={isFolder ? "New note in folder" : "Add subpage"}
                  onClick={() => onCreateChild(page.projectId, page.id, "page")}
                  className="rounded p-0.5 text-muted-foreground hover:bg-background hover:text-foreground"
                >
                  <PlusIcon className="size-3" />
                </button>
              </div>
            </div>

            {!collapsed ? (
              <WikiTreeBranch
                pages={pages}
                parentId={page.id}
                depth={depth + 1}
                selectedPageId={selectedPageId}
                collapsedFolders={collapsedFolders}
                onToggleFolder={onToggleFolder}
                onSelect={onSelect}
                onCreateChild={onCreateChild}
              />
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

export function WikiPage() {
  useCustomNavigationShortcuts();

  const navigate = useNavigate({ from: "/wiki" });
  const search = useSearch({ from: "/_chat/wiki" });
  const projects = useProjects();
  const threads = useVisibleThreadShells();
  const handleNewThread = useNewThreadHandler();
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const nonScratchProjects = projects.filter((project) => !project.isScratch);
  const projectsById = new Map(projects.map((project) => [project.id, project] as const));
  const threadsByKey = new Map(
    threads.map((thread) => [`${thread.environmentId}:${thread.id}`, thread] as const),
  );

  const [pages, setPages] = useState<ReadonlyArray<WikiPageSummary>>([]);
  const [query, setQuery] = useState("");
  const [selectedPageId, setSelectedPageId] = useState<string | null>(search.page ?? null);
  const [loadedPage, setActivePage] = useState<WikiPageDetail | null>(null);
  const activePage = selectedPageId && loadedPage?.id === selectedPageId ? loadedPage : null;
  const [draftTitle, setDraftTitle] = useState("");
  const [draftContent, setDraftContent] = useState("");
  const [draftIcon, setDraftIcon] = useState("");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [viewMode, setViewMode] = useState<EditorViewMode>("split");
  const [collapsedProjects, setCollapsedProjects] = useState<ReadonlySet<string>>(new Set());
  const [collapsedFolders, setCollapsedFolders] = useState<ReadonlySet<string>>(new Set());
  const [pickerOpen, setPickerOpen] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches wiki index from /api/custom on mount and search query change
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(
      () => {
        void fetchWikiPages({ query: query.trim() || undefined, signal: controller.signal })
          .then((nextPages) => {
            setPages(nextPages);
            if (!selectedPageId && nextPages[0]) {
              setSelectedPageId(nextPages[0].id);
            }
          })
          .catch(() => undefined);
      },
      query.trim() ? 180 : 0,
    );

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, selectedPageId]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads selected wiki page detail from /api/custom
  useEffect(() => {
    if (!selectedPageId) {
      return;
    }
    const controller = new AbortController();
    void fetchWikiPage(selectedPageId, controller.signal)
      .then((detail) => {
        setActivePage(detail);
        setDraftTitle(detail.title);
        setDraftContent(detail.contentMd);
        setDraftIcon(detail.icon ?? "");
        setDirty(false);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setActivePage(null);
        }
      });
    return () => controller.abort();
  }, [selectedPageId]);

  const selectPage = (pageId: string) => {
    setSelectedPageId(pageId);
    void navigate({ search: (prev) => ({ ...prev, page: pageId }), replace: true });
  };

  const refreshList = async () => {
    const nextPages = await fetchWikiPages({ query: query.trim() || undefined });
    setPages(nextPages);
  };

  const handleCreateNode = async (
    projectId: string,
    parentId: string | null = null,
    kind: WikiNodeKind = "page",
  ) => {
    try {
      const created = await createWikiPage({
        projectId,
        parentId,
        kind,
        title: kind === "folder" ? "New folder" : "Untitled note",
        contentMd: kind === "folder" ? "" : "# Untitled note\n\n",
      });
      if (parentId) {
        setCollapsedFolders((prev) => {
          if (!prev.has(parentId)) return prev;
          const next = new Set(prev);
          next.delete(parentId);
          return next;
        });
      }
      await refreshList();
      selectPage(created.id);
    } catch (err) {
      toastManager.add({
        type: "error",
        title: kind === "folder" ? "Failed to create folder" : "Failed to create note",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    }
  };

  const handleSave = async () => {
    if (!activePage || saving) return;
    setSaving(true);
    try {
      const fallback = activePage.kind === "folder" ? "New folder" : "Untitled note";
      const updated = await updateWikiPage(activePage.id, {
        title: draftTitle.trim() || fallback,
        contentMd: activePage.kind === "folder" ? "" : draftContent,
        icon: draftIcon.trim() || null,
      });
      setActivePage(updated);
      setDirty(false);
      await refreshList();
    } catch (err) {
      toastManager.add({
        type: "error",
        title: "Failed to save",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    }
    setSaving(false);
  };

  const handleMoveToFolder = async (nextParentId: string | null) => {
    if (!activePage) return;
    try {
      const updated = await updateWikiPage(activePage.id, { parentId: nextParentId });
      setActivePage(updated);
      if (nextParentId) {
        setCollapsedFolders((prev) => {
          if (!prev.has(nextParentId)) return prev;
          const next = new Set(prev);
          next.delete(nextParentId);
          return next;
        });
      }
      await refreshList();
    } catch (err) {
      toastManager.add({
        type: "error",
        title: "Failed to move item",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    }
  };

  const handleTogglePin = async () => {
    if (!activePage) return;
    try {
      const updated = await updateWikiPage(activePage.id, { pinned: !activePage.pinned });
      setActivePage(updated);
      await refreshList();
    } catch (err) {
      toastManager.add({
        type: "error",
        title: "Failed to update pin",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    }
  };

  const handleDeletePage = async () => {
    if (!activePage) return;
    try {
      const deletedId = activePage.id;
      await deleteWikiPage(deletedId);
      await refreshList();
      const remaining = pages.filter((page) => page.id !== deletedId);
      setSelectedPageId(remaining[0]?.id ?? null);
      setActivePage(null);
    } catch (err) {
      toastManager.add({
        type: "error",
        title: "Failed to delete",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    }
  };

  const handleLinkThread = async (threadId: ThreadId) => {
    if (!activePage) return;
    const project = projectsById.get(activePage.projectId);
    const environmentId = project?.environmentId ?? projects[0]?.environmentId;
    if (!environmentId) return;
    try {
      const updated = await linkWikiPageThread(activePage.id, { environmentId, threadId });
      setActivePage(updated);
      setPickerOpen(false);
      await refreshList();
    } catch (err) {
      toastManager.add({
        type: "error",
        title: "Failed to link thread",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    }
  };

  const handleUnlinkThread = async (environmentId: string, threadId: string) => {
    if (!activePage) return;
    try {
      const updated = await unlinkWikiPageThread(activePage.id, { environmentId, threadId });
      setActivePage(updated);
      await refreshList();
    } catch (err) {
      toastManager.add({
        type: "error",
        title: "Failed to unlink thread",
        description: err instanceof Error ? err.message : "Unknown error",
      });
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

  const startThreadFromNote = async () => {
    if (!activePage) return;
    const project = projectsById.get(activePage.projectId);
    if (!project) return;
    const prompt = `Reference note: ${draftTitle}\n\n${draftContent}`.trim();
    const created = await handleNewThread(
      scopeProjectRef(project.environmentId, project.id as ProjectId),
      { prompt },
    );
    if (created) {
      await linkWikiPageThread(activePage.id, {
        environmentId: project.environmentId,
        threadId: created.threadId,
      }).catch(() => undefined);
    }
  };

  const toggleProjectCollapsed = (projectId: string) => {
    setCollapsedProjects((prev) => {
      const next = new Set(prev);
      if (next.has(projectId)) next.delete(projectId);
      else next.add(projectId);
      return next;
    });
  };

  const toggleFolderCollapsed = (folderId: string) => {
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(folderId)) next.delete(folderId);
      else next.add(folderId);
      return next;
    });
  };

  const defaultProjectId = activePage?.projectId ?? nonScratchProjects[0]?.id ?? null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- page-level keyboard shortcuts for Wiki (Cmd/Ctrl+S save, / search, n new note, f new folder)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "s") {
        if (activePage) {
          event.preventDefault();
          void handleSave();
        }
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey || isEditableTarget(event.target)) return;
      if (event.key === "/") {
        event.preventDefault();
        searchInputRef.current?.focus();
      } else if (event.key.toLowerCase() === "n" && defaultProjectId) {
        event.preventDefault();
        const targetParent =
          activePage?.kind === "folder" ? activePage.id : (activePage?.parentId ?? null);
        void handleCreateNode(defaultProjectId, targetParent, "page");
      } else if (event.key.toLowerCase() === "f" && defaultProjectId) {
        event.preventDefault();
        const targetParent =
          activePage?.kind === "folder" ? activePage.id : (activePage?.parentId ?? null);
        void handleCreateNode(defaultProjectId, targetParent, "folder");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const projectIds = Array.from(
    new Set([
      ...nonScratchProjects.map((project) => project.id),
      ...pages.map((page) => page.projectId),
    ]),
  );

  const activeProject = activePage ? (projectsById.get(activePage.projectId) ?? null) : null;
  const activeProjectPages = activePage
    ? pages.filter((page) => page.projectId === activePage.projectId)
    : [];
  const folderOptions = activePage
    ? buildFolderPathOptions(
        activeProjectPages,
        collectDescendantIds(activeProjectPages, activePage.id),
      )
    : [];
  const activeFolderChildren =
    activePage?.kind === "folder"
      ? activeProjectPages.filter((page) => page.parentId === activePage.id)
      : [];
  const pickerEnvironmentId = (activeProject?.environmentId ?? projects[0]?.environmentId) as
    | EnvironmentId
    | undefined;

  return (
    <SidebarInset className="flex h-dvh min-h-0 flex-col overflow-hidden">
      <WorkspacePageHeader electron={isElectron}>
        <WorkspaceBreadcrumb>
          <WorkspaceBreadcrumbItem>Wiki &amp; Notes</WorkspaceBreadcrumbItem>
        </WorkspaceBreadcrumb>
        <span className="hidden items-center gap-1 text-2xs text-muted-foreground md:inline-flex">
          <Kbd>{WIKI_SHORTCUT_HINT}</Kbd>
          <span>toggle</span>
          <span className="mx-0.5">·</span>
          <Kbd>/</Kbd>
          <span>search</span>
          <span className="mx-0.5">·</span>
          <Kbd>N</Kbd>
          <span>note</span>
          <span className="mx-0.5">·</span>
          <Kbd>F</Kbd>
          <span>folder</span>
        </span>
        {activePage ? (
          <div className="ml-auto flex items-center gap-1.5">
            {activePage.kind === "page" ? (
              <>
                <Button
                  size="xs"
                  variant={viewMode === "write" ? "secondary" : "ghost"}
                  onClick={() => setViewMode("write")}
                >
                  <PenLineIcon />
                  Write
                </Button>
                <Button
                  size="xs"
                  variant={viewMode === "split" ? "secondary" : "ghost"}
                  onClick={() => setViewMode("split")}
                >
                  <Columns2Icon />
                  Split
                </Button>
                <Button
                  size="xs"
                  variant={viewMode === "preview" ? "secondary" : "ghost"}
                  onClick={() => setViewMode("preview")}
                >
                  <EyeIcon />
                  Preview
                </Button>
              </>
            ) : null}
            <Button
              size="xs"
              variant={dirty ? "default" : "outline"}
              disabled={saving || !dirty}
              onClick={() => void handleSave()}
            >
              {dirty ? <SaveIcon /> : <CheckIcon />}
              {saving ? "Saving..." : dirty ? "Save" : "Saved"}
            </Button>
          </div>
        ) : null}
      </WorkspacePageHeader>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left project-grouped wiki tree with folders */}
        <aside className="flex w-72 shrink-0 flex-col border-border/70 border-r bg-muted/15">
          <div className="border-border/60 border-b p-2.5">
            <Input
              ref={searchInputRef}
              size="compact"
              placeholder="Search notes ( / )..."
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>

          <ScrollArea className="min-h-0 flex-1">
            <div className="flex flex-col gap-3 p-2">
              {projectIds.map((projectId) => {
                const project = projectsById.get(projectId);
                const projectPages = pages.filter((page) => page.projectId === projectId);
                const collapsed = collapsedProjects.has(projectId);
                return (
                  <div key={projectId} className="flex flex-col gap-1">
                    <div className="group flex items-center justify-between gap-1 px-1 py-0.5">
                      <button
                        type="button"
                        onClick={() => toggleProjectCollapsed(projectId)}
                        className="flex min-w-0 flex-1 items-center gap-1.5 text-left font-semibold text-xs text-foreground/85"
                      >
                        {collapsed ? (
                          <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground" />
                        ) : (
                          <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
                        )}
                        {project ? <ProjectFavicon project={project} className="size-3.5" /> : null}
                        <span className="truncate">
                          {project?.title ?? `Project ${projectId.slice(0, 8)}`}
                        </span>
                        <span className="text-2xs font-normal text-muted-foreground">
                          {projectPages.filter((page) => page.kind === "page").length}
                        </span>
                      </button>
                      <div className="flex items-center gap-0.5">
                        <Button
                          size="icon-micro"
                          variant="ghost"
                          aria-label="New folder"
                          onClick={() => void handleCreateNode(projectId, null, "folder")}
                        >
                          <FolderPlusIcon />
                        </Button>
                        <Button
                          size="icon-micro"
                          variant="ghost"
                          aria-label="New note"
                          onClick={() => void handleCreateNode(projectId, null, "page")}
                        >
                          <FilePlus2Icon />
                        </Button>
                      </div>
                    </div>

                    {!collapsed ? (
                      projectPages.length === 0 ? (
                        <div className="ml-5 flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleCreateNode(projectId, null, "folder")}
                            className="rounded-md px-2 py-1 text-left text-muted-foreground text-xs hover:bg-muted/60 hover:text-foreground"
                          >
                            + Folder
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleCreateNode(projectId, null, "page")}
                            className="rounded-md px-2 py-1 text-left text-muted-foreground text-xs hover:bg-muted/60 hover:text-foreground"
                          >
                            + Note
                          </button>
                        </div>
                      ) : query.trim().length > 0 ? (
                        <div className="flex flex-col gap-0.5 pl-3">
                          {projectPages.map((page) => (
                            <button
                              key={page.id}
                              type="button"
                              onClick={() => selectPage(page.id)}
                              className={cn(
                                "flex flex-col rounded-lg px-2 py-1.5 text-left text-xs transition-colors",
                                page.id === selectedPageId
                                  ? "bg-accent text-accent-foreground"
                                  : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                              )}
                            >
                              <span className="flex items-center gap-1.5 truncate font-medium">
                                {page.kind === "folder" ? (
                                  <FolderIcon className="size-3 shrink-0 text-warning/85" />
                                ) : (
                                  <FileTextIcon className="size-3 shrink-0 opacity-70" />
                                )}
                                <span className="truncate">{page.title}</span>
                              </span>
                              {page.excerpt ? (
                                <span className="line-clamp-1 text-2xs opacity-75">
                                  {page.excerpt}
                                </span>
                              ) : null}
                            </button>
                          ))}
                        </div>
                      ) : (
                        <WikiTreeBranch
                          pages={projectPages}
                          parentId={null}
                          depth={1}
                          selectedPageId={selectedPageId}
                          collapsedFolders={collapsedFolders}
                          onToggleFolder={toggleFolderCollapsed}
                          onSelect={selectPage}
                          onCreateChild={(projId, parentId, kind) =>
                            void handleCreateNode(projId, parentId, kind)
                          }
                        />
                      )
                    ) : null}
                  </div>
                );
              })}

              {projectIds.length === 0 ? (
                <div className="px-2 py-6 text-center text-muted-foreground text-xs">
                  Add a project in T3 Code to create project-grouped wiki folders and notes.
                </div>
              ) : null}
            </div>
          </ScrollArea>
        </aside>

        {/* Main document / folder pane */}
        <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {activePage ? (
            <>
              <div className="flex flex-wrap items-center gap-2 border-border/60 border-b px-5 py-3">
                <Input
                  size="compact"
                  className="w-14"
                  placeholder={activePage.kind === "folder" ? "📁" : "📄"}
                  value={draftIcon}
                  onChange={(event) => {
                    setDraftIcon(event.target.value);
                    setDirty(true);
                  }}
                />
                <Input
                  size="default"
                  className="min-w-44 flex-1"
                  value={draftTitle}
                  onChange={(event) => {
                    setDraftTitle(event.target.value);
                    setDirty(true);
                  }}
                  placeholder={activePage.kind === "folder" ? "Folder name" : "Document title"}
                />
                <select
                  aria-label="Folder location"
                  value={activePage.parentId ?? ""}
                  onChange={(event) => void handleMoveToFolder(event.target.value || null)}
                  className="h-8 max-w-48 rounded-lg border border-input bg-background px-2 text-xs text-foreground outline-none focus:border-ring"
                >
                  <option value="">Root (no folder)</option>
                  {folderOptions.map((option) => (
                    <option key={option.id} value={option.id}>
                      📁 {option.label}
                    </option>
                  ))}
                </select>
                {activeProject ? (
                  <Badge variant="outline">
                    <ProjectFavicon project={activeProject} className="size-3.5" />
                    {activeProject.title}
                  </Badge>
                ) : null}
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={activePage.pinned ? "Unpin" : "Pin"}
                  onClick={() => void handleTogglePin()}
                >
                  {activePage.pinned ? <PinOffIcon /> : <PinIcon />}
                </Button>
                {activePage.kind === "page" && pickerEnvironmentId ? (
                  <Button size="xs" variant="outline" onClick={() => setPickerOpen(true)}>
                    <Link2Icon />
                    Link thread
                  </Button>
                ) : null}
                {activePage.kind === "page" && activeProject ? (
                  <Button size="xs" variant="secondary" onClick={() => void startThreadFromNote()}>
                    <BotIcon />
                    Ask agent
                  </Button>
                ) : null}
                <Button
                  size="icon-xs"
                  variant="ghost-destructive"
                  aria-label={activePage.kind === "folder" ? "Delete folder" : "Delete note"}
                  onClick={() => void handleDeletePage()}
                >
                  <Trash2Icon />
                </Button>
              </div>

              {activePage.kind === "folder" ? (
                <ScrollArea className="min-h-0 flex-1">
                  <div className="mx-auto flex max-w-3xl flex-col gap-4 p-6">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="font-semibold text-base text-foreground">
                          {activePage.title}
                        </h2>
                        <p className="text-muted-foreground text-xs">
                          {activeFolderChildren.length}{" "}
                          {activeFolderChildren.length === 1 ? "item" : "items"} in this folder
                          (deleting a folder safely moves its items up one level).
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() =>
                            void handleCreateNode(activePage.projectId, activePage.id, "folder")
                          }
                        >
                          <FolderPlusIcon />
                          New subfolder
                        </Button>
                        <Button
                          size="xs"
                          onClick={() =>
                            void handleCreateNode(activePage.projectId, activePage.id, "page")
                          }
                        >
                          <FilePlus2Icon />
                          New note here
                        </Button>
                      </div>
                    </div>

                    {activeFolderChildren.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-border p-8 text-center text-muted-foreground text-xs">
                        This folder is empty. Create a note or subfolder above, or move an existing
                        note into this folder using its folder dropdown.
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {activeFolderChildren.map((child) => (
                          <button
                            key={child.id}
                            type="button"
                            onClick={() => selectPage(child.id)}
                            className="flex flex-col gap-1 rounded-xl border border-border/80 bg-card p-3 text-left transition-colors hover:border-border hover:bg-accent/30"
                          >
                            <div className="flex items-center gap-2 font-medium text-sm text-foreground">
                              {child.icon ? (
                                <span>{child.icon}</span>
                              ) : child.kind === "folder" ? (
                                <FolderIcon className="size-4 text-warning/85" />
                              ) : (
                                <FileTextIcon className="size-4 text-muted-foreground" />
                              )}
                              <span className="truncate">{child.title}</span>
                            </div>
                            {child.excerpt ? (
                              <p className="line-clamp-2 text-muted-foreground text-xs">
                                {child.excerpt}
                              </p>
                            ) : null}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </ScrollArea>
              ) : (
                <>
                  {activePage.linkedThreads.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1.5 border-border/60 border-b bg-muted/15 px-5 py-1.5">
                      <span className="text-2xs text-muted-foreground">Linked threads:</span>
                      {activePage.linkedThreads.map((link) => {
                        const shell = threadsByKey.get(`${link.environmentId}:${link.threadId}`);
                        return (
                          <span
                            key={`${link.environmentId}:${link.threadId}`}
                            className="inline-flex items-center gap-1 rounded-md border border-border/70 bg-card px-2 py-0.5 text-xs"
                          >
                            <button
                              type="button"
                              onClick={() => openThread(link.environmentId, link.threadId)}
                              className="inline-flex items-center gap-1 hover:underline"
                            >
                              <MessageSquareIcon className="size-3 text-muted-foreground" />
                              <span className="max-w-44 truncate">
                                {shell?.title || link.threadId.slice(0, 12)}
                              </span>
                            </button>
                            <button
                              type="button"
                              aria-label="Unlink thread"
                              onClick={() =>
                                void handleUnlinkThread(link.environmentId, link.threadId)
                              }
                              className="text-muted-foreground hover:text-destructive"
                            >
                              <XIcon className="size-3" />
                            </button>
                          </span>
                        );
                      })}
                    </div>
                  ) : null}

                  <div
                    className={cn(
                      "grid min-h-0 flex-1 overflow-hidden",
                      viewMode === "split" ? "grid-cols-1 lg:grid-cols-2" : "grid-cols-1",
                    )}
                  >
                    {viewMode !== "preview" ? (
                      <div
                        className={cn(
                          "flex min-h-0 flex-col overflow-hidden",
                          viewMode === "split" && "border-border/60 lg:border-r",
                        )}
                      >
                        <textarea
                          value={draftContent}
                          onChange={(event) => {
                            setDraftContent(event.target.value);
                            setDirty(true);
                          }}
                          placeholder="Write Markdown notes, architecture docs, Mermaid diagrams, checklists..."
                          spellCheck={false}
                          className="min-h-0 flex-1 resize-none bg-transparent p-5 font-mono text-sm leading-relaxed text-foreground outline-none placeholder:text-muted-foreground/60"
                        />
                      </div>
                    ) : null}

                    {viewMode !== "write" ? (
                      <ScrollArea className="min-h-0 flex-1">
                        <div className="mx-auto max-w-3xl p-6">
                          {draftContent.trim() ? (
                            <ChatMarkdown text={draftContent} cwd={activeProject?.workspaceRoot} />
                          ) : (
                            <p className="text-muted-foreground text-sm italic">
                              Start writing Markdown on the left to see a live preview here.
                            </p>
                          )}
                        </div>
                      </ScrollArea>
                    ) : null}
                  </div>
                </>
              )}
            </>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
              <BookOpenTextIcon className="size-9 text-muted-foreground/50" />
              <p className="font-medium text-sm">Select or create a folder / note</p>
              <p className="max-w-sm text-muted-foreground text-xs">
                Organize project docs in nested folders with instant FTS5 full-text search. Press{" "}
                <Kbd>F</Kbd> for a new folder or <Kbd>N</Kbd> for a new note.
              </p>
              {nonScratchProjects[0] ? (
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void handleCreateNode(nonScratchProjects[0]!.id, null, "folder")}
                  >
                    <FolderPlusIcon />
                    New folder
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => void handleCreateNode(nonScratchProjects[0]!.id, null, "page")}
                  >
                    <FilePlus2Icon />
                    New note in {nonScratchProjects[0].title}
                  </Button>
                </div>
              ) : null}
            </div>
          )}
        </main>
      </div>

      {pickerOpen && pickerEnvironmentId && activePage ? (
        <Dialog open onOpenChange={setPickerOpen}>
          <DialogPopup className="max-w-md" showCloseButton={false}>
            <DialogTitle className="sr-only">Link a thread to this note</DialogTitle>
            <ThreadLinkPicker
              environmentId={pickerEnvironmentId}
              pending={false}
              isLinked={(candidate) =>
                activePage.linkedThreads.some(
                  (link) =>
                    link.threadId === candidate.id && link.environmentId === pickerEnvironmentId,
                )
              }
              onSelect={(threadId) => void handleLinkThread(threadId)}
            />
          </DialogPopup>
        </Dialog>
      ) : null}
    </SidebarInset>
  );
}
