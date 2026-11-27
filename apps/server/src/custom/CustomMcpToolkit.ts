import { OrchestratorMcpFailure, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Tool, Toolkit } from "effect/ai";

import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import type { KanbanPriority, WikiNodeKind } from "./CustomTypes.ts";
import * as CustomWorkspaceStore from "./CustomWorkspaceStore.ts";

const PrioritySchema = Schema.Literals(["low", "medium", "high", "urgent"]);
const WikiKindSchema = Schema.Literals(["page", "folder"]);

const ThreadLinkSchema = Schema.Struct({
  environmentId: Schema.String,
  threadId: Schema.String,
  linkedAt: Schema.String,
});

const KanbanColumnSchema = Schema.Struct({
  id: Schema.String,
  projectId: Schema.String,
  title: Schema.String,
  color: Schema.String,
  position: Schema.Number,
  wipLimit: Schema.NullOr(Schema.Number),
  createdAt: Schema.String,
});

const KanbanCardSchema = Schema.Struct({
  id: Schema.String,
  projectId: Schema.String,
  columnId: Schema.String,
  position: Schema.Number,
  title: Schema.String,
  descriptionMd: Schema.String,
  priority: PrioritySchema,
  labels: Schema.Array(Schema.String),
  dueAt: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
  updatedAt: Schema.String,
  archivedAt: Schema.NullOr(Schema.String),
  linkedThreads: Schema.Array(ThreadLinkSchema),
});

const WikiPageSummarySchema = Schema.Struct({
  id: Schema.String,
  projectId: Schema.String,
  parentId: Schema.NullOr(Schema.String),
  kind: WikiKindSchema,
  title: Schema.String,
  icon: Schema.NullOr(Schema.String),
  pinned: Schema.Boolean,
  sortOrder: Schema.Number,
  createdAt: Schema.String,
  updatedAt: Schema.String,
  archivedAt: Schema.NullOr(Schema.String),
  excerpt: Schema.String,
  linkedThreads: Schema.Array(ThreadLinkSchema),
});

const WikiPageDetailSchema = Schema.Struct({
  ...WikiPageSummarySchema.fields,
  contentMd: Schema.String,
});

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    Orchestrator.OrchestratorV2,
    ServerEnvironment.ServerEnvironment,
    CustomWorkspaceStore.CustomWorkspaceStore,
  ],
};

const KanbanGetBoardTool = Tool.make("kanban_get_board", {
  ...shared,
  description:
    "Read the local Kanban board (columns, cards, priorities, labels, and linked T3 threads). Defaults to the current thread's project; pass `allProjects: true` to list all projects.",
  parameters: Schema.Struct({
    projectId: Schema.optionalKey(Schema.String),
    allProjects: Schema.optionalKey(Schema.Boolean),
    includeArchived: Schema.optionalKey(Schema.Boolean),
  }),
  success: Schema.Struct({
    columns: Schema.Array(KanbanColumnSchema),
    cards: Schema.Array(KanbanCardSchema),
  }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const KanbanCreateCardTool = Tool.make("kanban_create_card", {
  ...shared,
  description:
    "Create a new card on the local Kanban board. Defaults to the current thread's project and first column unless `columnId` or `columnTitle` (e.g. 'To Do', 'In Progress') is given. Set `linkCurrentThread: true` to link the calling thread.",
  parameters: Schema.Struct({
    title: Schema.String,
    projectId: Schema.optionalKey(Schema.String),
    columnId: Schema.optionalKey(Schema.String),
    columnTitle: Schema.optionalKey(Schema.String),
    descriptionMd: Schema.optionalKey(Schema.String),
    priority: Schema.optionalKey(PrioritySchema),
    labels: Schema.optionalKey(Schema.Array(Schema.String)),
    dueAt: Schema.optionalKey(Schema.NullOr(Schema.String)),
    linkCurrentThread: Schema.optionalKey(Schema.Boolean),
  }),
  success: KanbanCardSchema,
}).annotate(Tool.Destructive, false);

const KanbanUpdateCardTool = Tool.make("kanban_update_card", {
  ...shared,
  description:
    "Update an existing Kanban card's title, markdown description, priority, labels, due date, column, or archived status.",
  parameters: Schema.Struct({
    cardId: Schema.String,
    title: Schema.optionalKey(Schema.String),
    descriptionMd: Schema.optionalKey(Schema.String),
    priority: Schema.optionalKey(PrioritySchema),
    labels: Schema.optionalKey(Schema.Array(Schema.String)),
    dueAt: Schema.optionalKey(Schema.NullOr(Schema.String)),
    columnId: Schema.optionalKey(Schema.String),
    archived: Schema.optionalKey(Schema.Boolean),
  }),
  success: KanbanCardSchema,
}).annotate(Tool.Destructive, false);

const KanbanMoveCardTool = Tool.make("kanban_move_card", {
  ...shared,
  description:
    "Move a Kanban card to another column by `columnId` or `columnTitle` (such as 'In Progress', 'Review', or 'Done').",
  parameters: Schema.Struct({
    cardId: Schema.String,
    columnId: Schema.optionalKey(Schema.String),
    columnTitle: Schema.optionalKey(Schema.String),
    position: Schema.optionalKey(Schema.Number),
  }),
  success: KanbanCardSchema,
}).annotate(Tool.Destructive, false);

const KanbanLinkThreadTool = Tool.make("kanban_link_thread", {
  ...shared,
  description:
    "Link or unlink a T3 Code thread to a Kanban card. Defaults `threadId` to the calling thread.",
  parameters: Schema.Struct({
    cardId: Schema.String,
    threadId: Schema.optionalKey(Schema.String),
    unlink: Schema.optionalKey(Schema.Boolean),
  }),
  success: KanbanCardSchema,
}).annotate(Tool.Destructive, false);

const WikiListPagesTool = Tool.make("wiki_list_pages", {
  ...shared,
  description:
    "List or full-text search (SQLite FTS5) Wiki/Documents/Notes pages. Defaults to the current thread's project; pass `allProjects: true` to search across all projects.",
  parameters: Schema.Struct({
    projectId: Schema.optionalKey(Schema.String),
    allProjects: Schema.optionalKey(Schema.Boolean),
    query: Schema.optionalKey(Schema.String),
    includeArchived: Schema.optionalKey(Schema.Boolean),
  }),
  success: Schema.Struct({
    pages: Schema.Array(WikiPageSummarySchema),
  }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const WikiReadPageTool = Tool.make("wiki_read_page", {
  ...shared,
  description: "Read a full Wiki/Note page's markdown content and linked threads by `pageId`.",
  parameters: Schema.Struct({
    pageId: Schema.String,
  }),
  success: WikiPageDetailSchema,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const WikiCreatePageTool = Tool.make("wiki_create_page", {
  ...shared,
  description:
    "Create a new Wiki/Note markdown page or folder (`kind: 'folder'`) in the local SQLite wiki. Defaults to the current thread's project. Set `linkCurrentThread: true` to link the calling thread.",
  parameters: Schema.Struct({
    title: Schema.String,
    kind: Schema.optionalKey(WikiKindSchema),
    contentMd: Schema.optionalKey(Schema.String),
    projectId: Schema.optionalKey(Schema.String),
    parentId: Schema.optionalKey(Schema.NullOr(Schema.String)),
    icon: Schema.optionalKey(Schema.NullOr(Schema.String)),
    pinned: Schema.optionalKey(Schema.Boolean),
    linkCurrentThread: Schema.optionalKey(Schema.Boolean),
  }),
  success: WikiPageDetailSchema,
}).annotate(Tool.Destructive, false);

const WikiUpdatePageTool = Tool.make("wiki_update_page", {
  ...shared,
  description:
    "Update an existing Wiki/Note page or folder's title, kind, markdown content, icon, pinned flag, parentId (to move between folders), or archived status.",
  parameters: Schema.Struct({
    pageId: Schema.String,
    kind: Schema.optionalKey(WikiKindSchema),
    title: Schema.optionalKey(Schema.String),
    contentMd: Schema.optionalKey(Schema.String),
    icon: Schema.optionalKey(Schema.NullOr(Schema.String)),
    pinned: Schema.optionalKey(Schema.Boolean),
    parentId: Schema.optionalKey(Schema.NullOr(Schema.String)),
    archived: Schema.optionalKey(Schema.Boolean),
  }),
  success: WikiPageDetailSchema,
}).annotate(Tool.Destructive, false);

const WikiLinkThreadTool = Tool.make("wiki_link_thread", {
  ...shared,
  description:
    "Link or unlink a T3 Code thread to a Wiki/Note page. Defaults `threadId` to the calling thread.",
  parameters: Schema.Struct({
    pageId: Schema.String,
    threadId: Schema.optionalKey(Schema.String),
    unlink: Schema.optionalKey(Schema.Boolean),
  }),
  success: WikiPageDetailSchema,
}).annotate(Tool.Destructive, false);

const CustomThreadLinksTool = Tool.make("custom_thread_links", {
  ...shared,
  description:
    "List all local Kanban cards and Wiki/Note pages linked to a T3 Code thread (defaults to the current thread). Call this to inspect linked tasks or specs for the current conversation.",
  parameters: Schema.Struct({
    threadId: Schema.optionalKey(Schema.String),
  }),
  success: Schema.Struct({
    cards: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        projectId: Schema.String,
        columnId: Schema.String,
        title: Schema.String,
        priority: PrioritySchema,
        columnTitle: Schema.String,
        columnColor: Schema.String,
      }),
    ),
    pages: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        projectId: Schema.String,
        title: Schema.String,
        icon: Schema.NullOr(Schema.String),
      }),
    ),
  }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

export const CustomWorkspaceToolkit = Toolkit.make(
  KanbanGetBoardTool,
  KanbanCreateCardTool,
  KanbanUpdateCardTool,
  KanbanMoveCardTool,
  KanbanLinkThreadTool,
  WikiListPagesTool,
  WikiReadPageTool,
  WikiCreatePageTool,
  WikiUpdatePageTool,
  WikiLinkThreadTool,
  CustomThreadLinksTool,
);

function mapStoreError<A>(effect: Effect.Effect<A, CustomWorkspaceStore.CustomStoreError>) {
  return effect.pipe(
    Effect.catchTags({
      CustomWorkspaceNotFoundError: (error) =>
        Effect.fail(new OrchestratorMcpFailure({ code: "not_found", message: error.message })),
      CustomWorkspaceStoreError: (error) =>
        Effect.fail(new OrchestratorMcpFailure({ code: "internal_error", message: error.message })),
    }),
  );
}

const resolveCallerThread = Effect.fn("CustomMcpToolkit.resolveCallerThread")(function* () {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  if (scope.thread === undefined) return null;
  const engine = yield* Orchestrator.OrchestratorV2;
  const shell = yield* engine
    .getThreadShell(scope.thread.threadId)
    .pipe(Effect.orElseSucceed(() => null));
  return shell;
});

const resolveOptionalProjectId = Effect.fn("CustomMcpToolkit.resolveOptionalProjectId")(function* (
  requestedProjectId: string | undefined,
  allProjects: boolean | undefined,
) {
  if (allProjects) return undefined;
  if (requestedProjectId) return requestedProjectId;
  const caller = yield* resolveCallerThread();
  return caller?.projectId;
});

const requireProjectId = Effect.fn("CustomMcpToolkit.requireProjectId")(function* (
  requestedProjectId: string | undefined,
) {
  if (requestedProjectId) return requestedProjectId;
  const caller = yield* resolveCallerThread();
  if (caller?.projectId) return caller.projectId;
  return yield* new OrchestratorMcpFailure({
    code: "invalid_request",
    message: "Specify `projectId`, or call this tool from inside a project thread.",
  });
});

export const layer = McpToolAccess.toLayer(CustomWorkspaceToolkit, {
  kanban_get_board: McpToolAccess.reads(({ projectId, allProjects, includeArchived }) =>
    Effect.gen(function* () {
      const store = yield* CustomWorkspaceStore.CustomWorkspaceStore;
      const targetProjectId = yield* resolveOptionalProjectId(projectId, allProjects);
      return yield* mapStoreError(store.getBoard({ projectId: targetProjectId, includeArchived }));
    }),
  ),

  kanban_create_card: McpToolAccess.writes(
    ({
      title,
      projectId,
      columnId,
      columnTitle,
      descriptionMd,
      priority,
      labels,
      dueAt,
      linkCurrentThread,
    }) =>
      Effect.gen(function* () {
        const store = yield* CustomWorkspaceStore.CustomWorkspaceStore;
        const targetProjectId = yield* requireProjectId(projectId);
        const board = yield* mapStoreError(store.getBoard({ projectId: targetProjectId }));

        let targetColumnId = columnId;
        if (!targetColumnId && columnTitle) {
          const normalized = columnTitle.trim().toLowerCase();
          targetColumnId = board.columns.find(
            (col) => col.title.trim().toLowerCase() === normalized,
          )?.id;
        }
        targetColumnId ??= board.columns[0]?.id;
        if (!targetColumnId) {
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: "No Kanban column found for this project.",
          });
        }

        let card = yield* mapStoreError(
          store.createCard({
            projectId: targetProjectId,
            columnId: targetColumnId,
            title,
            descriptionMd,
            priority: priority as KanbanPriority | undefined,
            labels,
            dueAt,
          }),
        );

        if (linkCurrentThread) {
          const scope = yield* McpInvocationContext.McpInvocationContext;
          const env = yield* ServerEnvironment.ServerEnvironment;
          if (scope.thread) {
            const environmentId = yield* env.getEnvironmentId;
            card = yield* mapStoreError(
              store.linkCardThread(card.id, {
                environmentId,
                threadId: scope.thread.threadId,
              }),
            );
          }
        }
        return card;
      }),
  ),

  kanban_update_card: McpToolAccess.writes(
    ({ cardId, title, descriptionMd, priority, labels, dueAt, columnId, archived }) =>
      Effect.gen(function* () {
        const store = yield* CustomWorkspaceStore.CustomWorkspaceStore;
        return yield* mapStoreError(
          store.updateCard(cardId, {
            title,
            descriptionMd,
            priority: priority as KanbanPriority | undefined,
            labels,
            dueAt,
            columnId,
            archived,
          }),
        );
      }),
  ),

  kanban_move_card: McpToolAccess.writes(({ cardId, columnId, columnTitle, position }) =>
    Effect.gen(function* () {
      const store = yield* CustomWorkspaceStore.CustomWorkspaceStore;
      let targetColumnId = columnId;
      if (!targetColumnId) {
        const board = yield* mapStoreError(store.getBoard({ includeArchived: true }));
        const card = board.cards.find((entry) => entry.id === cardId);
        if (!card) {
          return yield* new OrchestratorMcpFailure({
            code: "not_found",
            message: `KanbanCard '${cardId}' was not found.`,
          });
        }
        if (columnTitle) {
          const normalized = columnTitle.trim().toLowerCase();
          targetColumnId = board.columns.find(
            (col) =>
              col.projectId === card.projectId && col.title.trim().toLowerCase() === normalized,
          )?.id;
        }
      }
      if (!targetColumnId) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "Provide a valid `columnId` or matching `columnTitle` for the card's project.",
        });
      }
      return yield* mapStoreError(
        store.moveCard(cardId, {
          columnId: targetColumnId,
          position: position ?? 1_000_000,
        }),
      );
    }),
  ),

  kanban_link_thread: McpToolAccess.writes(({ cardId, threadId, unlink }) =>
    Effect.gen(function* () {
      const store = yield* CustomWorkspaceStore.CustomWorkspaceStore;
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const env = yield* ServerEnvironment.ServerEnvironment;
      const targetThreadId = threadId ?? scope.thread?.threadId;
      if (!targetThreadId) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "Provide `threadId` or call from inside a thread.",
        });
      }
      const environmentId = yield* env.getEnvironmentId;
      return yield* mapStoreError(
        unlink
          ? store.unlinkCardThread(cardId, { environmentId, threadId: targetThreadId })
          : store.linkCardThread(cardId, { environmentId, threadId: targetThreadId }),
      );
    }),
  ),

  wiki_list_pages: McpToolAccess.reads(({ projectId, allProjects, query, includeArchived }) =>
    Effect.gen(function* () {
      const store = yield* CustomWorkspaceStore.CustomWorkspaceStore;
      const targetProjectId = yield* resolveOptionalProjectId(projectId, allProjects);
      const pages = yield* mapStoreError(
        store.listWikiPages({ projectId: targetProjectId, query, includeArchived }),
      );
      return { pages };
    }),
  ),

  wiki_read_page: McpToolAccess.reads(({ pageId }) =>
    Effect.gen(function* () {
      const store = yield* CustomWorkspaceStore.CustomWorkspaceStore;
      return yield* mapStoreError(store.getWikiPage(pageId));
    }),
  ),

  wiki_create_page: McpToolAccess.writes(
    ({ title, kind, contentMd, projectId, parentId, icon, pinned, linkCurrentThread }) =>
      Effect.gen(function* () {
        const store = yield* CustomWorkspaceStore.CustomWorkspaceStore;
        const targetProjectId = yield* requireProjectId(projectId);
        let page = yield* mapStoreError(
          store.createWikiPage({
            projectId: targetProjectId,
            parentId,
            kind: kind as WikiNodeKind | undefined,
            title,
            contentMd,
            icon,
            pinned,
          }),
        );
        if (linkCurrentThread) {
          const scope = yield* McpInvocationContext.McpInvocationContext;
          const env = yield* ServerEnvironment.ServerEnvironment;
          if (scope.thread) {
            const environmentId = yield* env.getEnvironmentId;
            page = yield* mapStoreError(
              store.linkWikiThread(page.id, {
                environmentId,
                threadId: scope.thread.threadId,
              }),
            );
          }
        }
        return page;
      }),
  ),

  wiki_update_page: McpToolAccess.writes(
    ({ pageId, kind, title, contentMd, icon, pinned, parentId, archived }) =>
      Effect.gen(function* () {
        const store = yield* CustomWorkspaceStore.CustomWorkspaceStore;
        return yield* mapStoreError(
          store.updateWikiPage(pageId, {
            kind: kind as WikiNodeKind | undefined,
            title,
            contentMd,
            icon,
            pinned,
            parentId,
            archived,
          }),
        );
      }),
  ),

  wiki_link_thread: McpToolAccess.writes(({ pageId, threadId, unlink }) =>
    Effect.gen(function* () {
      const store = yield* CustomWorkspaceStore.CustomWorkspaceStore;
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const env = yield* ServerEnvironment.ServerEnvironment;
      const targetThreadId = threadId ?? scope.thread?.threadId;
      if (!targetThreadId) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "Provide `threadId` or call from inside a thread.",
        });
      }
      const environmentId = yield* env.getEnvironmentId;
      return yield* mapStoreError(
        unlink
          ? store.unlinkWikiThread(pageId, { environmentId, threadId: targetThreadId })
          : store.linkWikiThread(pageId, { environmentId, threadId: targetThreadId }),
      );
    }),
  ),

  custom_thread_links: McpToolAccess.reads(({ threadId }) =>
    Effect.gen(function* () {
      const store = yield* CustomWorkspaceStore.CustomWorkspaceStore;
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const targetThreadId = threadId ?? scope.thread?.threadId;
      if (!targetThreadId) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "Provide `threadId` or call from inside a thread.",
        });
      }
      const parsedId = ThreadId.make(targetThreadId);
      return yield* mapStoreError(store.getThreadLinks({ threadId: parsedId }));
    }),
  ),
});
