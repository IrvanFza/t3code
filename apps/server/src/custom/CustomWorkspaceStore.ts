// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";
import type {
  CustomThreadLink,
  KanbanBoardSnapshot,
  KanbanCard,
  KanbanColumn,
  KanbanPriority,
  ThreadCustomLinksResult,
  WikiNodeKind,
  WikiPageDetail,
  WikiPageSummary,
} from "./CustomTypes.ts";

export class CustomWorkspaceStoreError extends Schema.TaggedError<CustomWorkspaceStoreError>()(
  "CustomWorkspaceStoreError",
  {
    operation: Schema.String,
    message: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {}

export class CustomWorkspaceNotFoundError extends Schema.TaggedError<CustomWorkspaceNotFoundError>()(
  "CustomWorkspaceNotFoundError",
  {
    entity: Schema.String,
    id: Schema.String,
  },
) {
  override get message(): string {
    return `${this.entity} '${this.id}' was not found.`;
  }
}

export type CustomStoreError = CustomWorkspaceStoreError | CustomWorkspaceNotFoundError;

const DEFAULT_COLUMNS: ReadonlyArray<{ readonly title: string; readonly color: string }> = [
  { title: "Backlog", color: "slate" },
  { title: "To Do", color: "blue" },
  { title: "In Progress", color: "amber" },
  { title: "Review", color: "violet" },
  { title: "Done", color: "emerald" },
];

const VALID_PRIORITIES = new Set<KanbanPriority>(["low", "medium", "high", "urgent"]);

function normalizePriority(value: unknown): KanbanPriority {
  if (typeof value === "string" && VALID_PRIORITIES.has(value as KanbanPriority)) {
    return value as KanbanPriority;
  }
  return "medium";
}

function normalizeWikiKind(value: unknown): WikiNodeKind {
  return value === "folder" ? "folder" : "page";
}

function parseLabels(raw: unknown): ReadonlyArray<string> {
  if (typeof raw !== "string") return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0)
      .map((entry) => entry.trim())
      .slice(0, 20);
  } catch {
    return [];
  }
}

function makeExcerpt(contentMd: string): string {
  const plain = contentMd
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[#>*_`[\]()-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return plain.length > 160 ? `${plain.slice(0, 157)}...` : plain;
}

function applySchema(db: NodeSqlite.DatabaseSync): void {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS custom_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS kanban_columns (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      title TEXT NOT NULL,
      color TEXT NOT NULL DEFAULT 'slate',
      position REAL NOT NULL DEFAULT 0,
      wip_limit INTEGER,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_kanban_columns_project_pos
      ON kanban_columns(project_id, position);

    CREATE TABLE IF NOT EXISTS kanban_cards (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      column_id TEXT NOT NULL REFERENCES kanban_columns(id) ON DELETE CASCADE,
      position REAL NOT NULL DEFAULT 0,
      title TEXT NOT NULL,
      description_md TEXT NOT NULL DEFAULT '',
      priority TEXT NOT NULL DEFAULT 'medium',
      labels_json TEXT NOT NULL DEFAULT '[]',
      due_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      archived_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_kanban_cards_project_col_pos
      ON kanban_cards(project_id, column_id, position);

    CREATE TABLE IF NOT EXISTS kanban_card_threads (
      card_id TEXT NOT NULL REFERENCES kanban_cards(id) ON DELETE CASCADE,
      environment_id TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      linked_at TEXT NOT NULL,
      PRIMARY KEY (card_id, environment_id, thread_id)
    );
    CREATE INDEX IF NOT EXISTS idx_kanban_card_threads_thread
      ON kanban_card_threads(thread_id, environment_id);

    CREATE TABLE IF NOT EXISTS wiki_pages (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      parent_id TEXT REFERENCES wiki_pages(id) ON DELETE SET NULL,
      kind TEXT NOT NULL DEFAULT 'page',
      title TEXT NOT NULL,
      content_md TEXT NOT NULL DEFAULT '',
      icon TEXT,
      pinned INTEGER NOT NULL DEFAULT 0,
      sort_order REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      archived_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_wiki_pages_project_parent
      ON wiki_pages(project_id, parent_id, sort_order);

    CREATE TABLE IF NOT EXISTS wiki_page_threads (
      page_id TEXT NOT NULL REFERENCES wiki_pages(id) ON DELETE CASCADE,
      environment_id TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      linked_at TEXT NOT NULL,
      PRIMARY KEY (page_id, environment_id, thread_id)
    );
    CREATE INDEX IF NOT EXISTS idx_wiki_page_threads_thread
      ON wiki_page_threads(thread_id, environment_id);

    CREATE VIRTUAL TABLE IF NOT EXISTS wiki_pages_fts USING fts5(
      page_id UNINDEXED,
      project_id UNINDEXED,
      title,
      content_md
    );

    CREATE TRIGGER IF NOT EXISTS trg_wiki_pages_ai AFTER INSERT ON wiki_pages BEGIN
      INSERT INTO wiki_pages_fts(page_id, project_id, title, content_md)
      VALUES (new.id, new.project_id, new.title, new.content_md);
    END;

    CREATE TRIGGER IF NOT EXISTS trg_wiki_pages_ad AFTER DELETE ON wiki_pages BEGIN
      DELETE FROM wiki_pages_fts WHERE page_id = old.id;
    END;

    CREATE TRIGGER IF NOT EXISTS trg_wiki_pages_au AFTER UPDATE ON wiki_pages BEGIN
      DELETE FROM wiki_pages_fts WHERE page_id = old.id;
      INSERT INTO wiki_pages_fts(page_id, project_id, title, content_md)
      VALUES (new.id, new.project_id, new.title, new.content_md);
    END;
  `);

  const wikiCols = db.prepare("PRAGMA table_info(wiki_pages)").all() as unknown as ReadonlyArray<{
    readonly name: string;
  }>;
  if (!wikiCols.some((col) => col.name === "kind")) {
    db.exec("ALTER TABLE wiki_pages ADD COLUMN kind TEXT NOT NULL DEFAULT 'page';");
  }
}

interface ColumnRow {
  readonly id: string;
  readonly project_id: string;
  readonly title: string;
  readonly color: string;
  readonly position: number;
  readonly wip_limit: number | null;
  readonly created_at: string;
}

interface CardRow {
  readonly id: string;
  readonly project_id: string;
  readonly column_id: string;
  readonly position: number;
  readonly title: string;
  readonly description_md: string;
  readonly priority: string;
  readonly labels_json: string;
  readonly due_at: string | null;
  readonly created_at: string;
  readonly updated_at: string;
  readonly archived_at: string | null;
}

interface ThreadLinkRow {
  readonly owner_id: string;
  readonly environment_id: string;
  readonly thread_id: string;
  readonly linked_at: string;
}

interface WikiRow {
  readonly id: string;
  readonly project_id: string;
  readonly parent_id: string | null;
  readonly kind: string;
  readonly title: string;
  readonly content_md: string;
  readonly icon: string | null;
  readonly pinned: number;
  readonly sort_order: number;
  readonly created_at: string;
  readonly updated_at: string;
  readonly archived_at: string | null;
}

function mapColumn(row: ColumnRow): KanbanColumn {
  return {
    id: row.id,
    projectId: row.project_id,
    title: row.title,
    color: row.color,
    position: row.position,
    wipLimit: row.wip_limit,
    createdAt: row.created_at,
  };
}

function mapCard(
  row: CardRow,
  linksByCardId: ReadonlyMap<string, ReadonlyArray<CustomThreadLink>>,
): KanbanCard {
  return {
    id: row.id,
    projectId: row.project_id,
    columnId: row.column_id,
    position: row.position,
    title: row.title,
    descriptionMd: row.description_md,
    priority: normalizePriority(row.priority),
    labels: parseLabels(row.labels_json),
    dueAt: row.due_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    archivedAt: row.archived_at,
    linkedThreads: linksByCardId.get(row.id) ?? [],
  };
}

function mapWikiSummary(
  row: WikiRow,
  linksByPageId: ReadonlyMap<string, ReadonlyArray<CustomThreadLink>>,
): WikiPageSummary {
  return {
    id: row.id,
    projectId: row.project_id,
    parentId: row.parent_id,
    kind: normalizeWikiKind(row.kind),
    title: row.title,
    icon: row.icon,
    pinned: row.pinned === 1,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    archivedAt: row.archived_at,
    excerpt: makeExcerpt(row.content_md),
    linkedThreads: linksByPageId.get(row.id) ?? [],
  };
}

function mapWikiDetail(
  row: WikiRow,
  linksByPageId: ReadonlyMap<string, ReadonlyArray<CustomThreadLink>>,
): WikiPageDetail {
  return {
    ...mapWikiSummary(row, linksByPageId),
    contentMd: row.content_md,
  };
}

function groupLinks(rows: ReadonlyArray<ThreadLinkRow>): Map<string, Array<CustomThreadLink>> {
  const map = new Map<string, Array<CustomThreadLink>>();
  for (const row of rows) {
    const list = map.get(row.owner_id);
    const link: CustomThreadLink = {
      environmentId: row.environment_id,
      threadId: row.thread_id,
      linkedAt: row.linked_at,
    };
    if (list) list.push(link);
    else map.set(row.owner_id, [link]);
  }
  return map;
}

export class CustomWorkspaceStore extends Context.Service<
  CustomWorkspaceStore,
  {
    readonly dbPath: string;
    readonly getBoard: (input: {
      readonly projectId?: string | undefined;
      readonly includeArchived?: boolean | undefined;
    }) => Effect.Effect<KanbanBoardSnapshot, CustomWorkspaceStoreError>;
    readonly createColumn: (input: {
      readonly projectId: string;
      readonly title: string;
      readonly color?: string | undefined;
      readonly wipLimit?: number | null | undefined;
    }) => Effect.Effect<KanbanColumn, CustomWorkspaceStoreError>;
    readonly updateColumn: (
      id: string,
      input: {
        readonly title?: string | undefined;
        readonly color?: string | undefined;
        readonly position?: number | undefined;
        readonly wipLimit?: number | null | undefined;
      },
    ) => Effect.Effect<KanbanColumn, CustomStoreError>;
    readonly deleteColumn: (id: string) => Effect.Effect<void, CustomStoreError>;
    readonly createCard: (input: {
      readonly projectId: string;
      readonly columnId: string;
      readonly title: string;
      readonly descriptionMd?: string | undefined;
      readonly priority?: KanbanPriority | undefined;
      readonly labels?: ReadonlyArray<string> | undefined;
      readonly dueAt?: string | null | undefined;
    }) => Effect.Effect<KanbanCard, CustomStoreError>;
    readonly updateCard: (
      id: string,
      input: {
        readonly projectId?: string | undefined;
        readonly columnId?: string | undefined;
        readonly title?: string | undefined;
        readonly descriptionMd?: string | undefined;
        readonly priority?: KanbanPriority | undefined;
        readonly labels?: ReadonlyArray<string> | undefined;
        readonly dueAt?: string | null | undefined;
        readonly archived?: boolean | undefined;
      },
    ) => Effect.Effect<KanbanCard, CustomStoreError>;
    readonly moveCard: (
      id: string,
      input: {
        readonly columnId: string;
        readonly position: number;
      },
    ) => Effect.Effect<KanbanCard, CustomStoreError>;
    readonly deleteCard: (id: string) => Effect.Effect<void, CustomStoreError>;
    readonly linkCardThread: (
      cardId: string,
      input: { readonly environmentId: string; readonly threadId: string },
    ) => Effect.Effect<KanbanCard, CustomStoreError>;
    readonly unlinkCardThread: (
      cardId: string,
      input: { readonly environmentId: string; readonly threadId: string },
    ) => Effect.Effect<KanbanCard, CustomStoreError>;
    readonly listWikiPages: (input: {
      readonly projectId?: string | undefined;
      readonly query?: string | undefined;
      readonly includeArchived?: boolean | undefined;
    }) => Effect.Effect<ReadonlyArray<WikiPageSummary>, CustomWorkspaceStoreError>;
    readonly getWikiPage: (id: string) => Effect.Effect<WikiPageDetail, CustomStoreError>;
    readonly createWikiPage: (input: {
      readonly projectId: string;
      readonly parentId?: string | null | undefined;
      readonly kind?: WikiNodeKind | undefined;
      readonly title: string;
      readonly contentMd?: string | undefined;
      readonly icon?: string | null | undefined;
      readonly pinned?: boolean | undefined;
    }) => Effect.Effect<WikiPageDetail, CustomWorkspaceStoreError>;
    readonly updateWikiPage: (
      id: string,
      input: {
        readonly projectId?: string | undefined;
        readonly parentId?: string | null | undefined;
        readonly kind?: WikiNodeKind | undefined;
        readonly title?: string | undefined;
        readonly contentMd?: string | undefined;
        readonly icon?: string | null | undefined;
        readonly pinned?: boolean | undefined;
        readonly sortOrder?: number | undefined;
        readonly archived?: boolean | undefined;
      },
    ) => Effect.Effect<WikiPageDetail, CustomStoreError>;
    readonly deleteWikiPage: (id: string) => Effect.Effect<void, CustomStoreError>;
    readonly linkWikiThread: (
      pageId: string,
      input: { readonly environmentId: string; readonly threadId: string },
    ) => Effect.Effect<WikiPageDetail, CustomStoreError>;
    readonly unlinkWikiThread: (
      pageId: string,
      input: { readonly environmentId: string; readonly threadId: string },
    ) => Effect.Effect<WikiPageDetail, CustomStoreError>;
    readonly getThreadLinks: (input: {
      readonly environmentId?: string | undefined;
      readonly threadId: string;
    }) => Effect.Effect<ThreadCustomLinksResult, CustomWorkspaceStoreError>;
  }
>()("t3/custom/CustomWorkspaceStore") {}

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const dbPath = NodePath.join(config.stateDir, "custom.sqlite");

  const db = yield* Effect.acquireRelease(
    Effect.try({
      try: () => {
        NodeFS.mkdirSync(NodePath.dirname(dbPath), { recursive: true });
        const instance = new NodeSqlite.DatabaseSync(dbPath);
        applySchema(instance);
        return instance;
      },
      catch: (cause) =>
        new CustomWorkspaceStoreError({
          operation: "open",
          message: `Failed to initialize custom SQLite database at ${dbPath}.`,
          cause,
        }),
    }),
    (instance) =>
      Effect.sync(() => {
        try {
          instance.close();
        } catch {
          // Ignore close errors during shutdown.
        }
      }),
  );

  const runSync = <A>(operation: string, fn: () => A) =>
    Effect.try({
      try: fn,
      catch: (cause) =>
        new CustomWorkspaceStoreError({
          operation,
          message: `Custom store operation '${operation}' failed.`,
          cause,
        }),
    });

  const ensureColumnsForProject = (projectId: string) => {
    const existing = db
      .prepare("SELECT COUNT(*) AS count FROM kanban_columns WHERE project_id = ?")
      .get(projectId) as { readonly count: number } | undefined;
    if ((existing?.count ?? 0) > 0) return;
    const now = new Date().toISOString();
    const insert = db.prepare(
      "INSERT INTO kanban_columns (id, project_id, title, color, position, wip_limit, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?)",
    );
    for (const [index, col] of DEFAULT_COLUMNS.entries()) {
      insert.run(NodeCrypto.randomUUID(), projectId, col.title, col.color, (index + 1) * 1000, now);
    }
  };

  const readCardOrNull = (id: string): KanbanCard | null => {
    const row = db.prepare("SELECT * FROM kanban_cards WHERE id = ?").get(id) as
      | CardRow
      | undefined;
    if (!row) return null;
    const linkRows = db
      .prepare(
        "SELECT card_id AS owner_id, environment_id, thread_id, linked_at FROM kanban_card_threads WHERE card_id = ? ORDER BY linked_at ASC",
      )
      .all(id) as unknown as ReadonlyArray<ThreadLinkRow>;
    return mapCard(row, groupLinks(linkRows));
  };

  const readWikiOrNull = (id: string): WikiPageDetail | null => {
    const row = db.prepare("SELECT * FROM wiki_pages WHERE id = ?").get(id) as WikiRow | undefined;
    if (!row) return null;
    const linkRows = db
      .prepare(
        "SELECT page_id AS owner_id, environment_id, thread_id, linked_at FROM wiki_page_threads WHERE page_id = ? ORDER BY linked_at ASC",
      )
      .all(id) as unknown as ReadonlyArray<ThreadLinkRow>;
    return mapWikiDetail(row, groupLinks(linkRows));
  };

  const getBoard = Effect.fn("CustomWorkspaceStore.getBoard")(function* (input: {
    readonly projectId?: string | undefined;
    readonly includeArchived?: boolean | undefined;
  }) {
    return yield* runSync("getBoard", () => {
      if (input.projectId) {
        ensureColumnsForProject(input.projectId);
      }
      const columns = (input.projectId
        ? db
            .prepare(
              "SELECT * FROM kanban_columns WHERE project_id = ? ORDER BY position ASC, created_at ASC",
            )
            .all(input.projectId)
        : db
            .prepare(
              "SELECT * FROM kanban_columns ORDER BY project_id ASC, position ASC, created_at ASC",
            )
            .all()) as unknown as ReadonlyArray<ColumnRow>;

      const archivedClause = input.includeArchived ? "" : "AND archived_at IS NULL";
      const cards = (input.projectId
        ? db
            .prepare(
              `SELECT * FROM kanban_cards WHERE project_id = ? ${archivedClause} ORDER BY column_id ASC, position ASC, created_at ASC`,
            )
            .all(input.projectId)
        : db
            .prepare(
              `SELECT * FROM kanban_cards WHERE 1=1 ${archivedClause} ORDER BY project_id ASC, column_id ASC, position ASC, created_at ASC`,
            )
            .all()) as unknown as ReadonlyArray<CardRow>;

      const linkRows = db
        .prepare(
          "SELECT card_id AS owner_id, environment_id, thread_id, linked_at FROM kanban_card_threads ORDER BY linked_at ASC",
        )
        .all() as unknown as ReadonlyArray<ThreadLinkRow>;
      const linksByCard = groupLinks(linkRows);

      return {
        columns: columns.map(mapColumn),
        cards: cards.map((row) => mapCard(row, linksByCard)),
      };
    });
  });

  const createColumn = Effect.fn("CustomWorkspaceStore.createColumn")(function* (input: {
    readonly projectId: string;
    readonly title: string;
    readonly color?: string | undefined;
    readonly wipLimit?: number | null | undefined;
  }) {
    return yield* runSync("createColumn", () => {
      const maxRow = db
        .prepare(
          "SELECT COALESCE(MAX(position), 0) AS max_pos FROM kanban_columns WHERE project_id = ?",
        )
        .get(input.projectId) as { readonly max_pos: number } | undefined;
      const id = NodeCrypto.randomUUID();
      const now = new Date().toISOString();
      const position = (maxRow?.max_pos ?? 0) + 1000;
      const color = input.color?.trim() || "slate";
      const wipLimit = input.wipLimit ?? null;
      db.prepare(
        "INSERT INTO kanban_columns (id, project_id, title, color, position, wip_limit, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      ).run(id, input.projectId, input.title.trim(), color, position, wipLimit, now);
      return {
        id,
        projectId: input.projectId,
        title: input.title.trim(),
        color,
        position,
        wipLimit,
        createdAt: now,
      };
    });
  });

  const updateColumn = Effect.fn("CustomWorkspaceStore.updateColumn")(function* (
    id: string,
    input: {
      readonly title?: string | undefined;
      readonly color?: string | undefined;
      readonly position?: number | undefined;
      readonly wipLimit?: number | null | undefined;
    },
  ) {
    const updated = yield* runSync("updateColumn", () => {
      const existing = db.prepare("SELECT * FROM kanban_columns WHERE id = ?").get(id) as
        | ColumnRow
        | undefined;
      if (!existing) return null;
      const nextTitle = input.title !== undefined ? input.title.trim() : existing.title;
      const nextColor = input.color !== undefined ? input.color.trim() : existing.color;
      const nextPosition = input.position !== undefined ? input.position : existing.position;
      const nextWip = input.wipLimit !== undefined ? input.wipLimit : existing.wip_limit;
      db.prepare(
        "UPDATE kanban_columns SET title = ?, color = ?, position = ?, wip_limit = ? WHERE id = ?",
      ).run(nextTitle, nextColor, nextPosition, nextWip, id);
      return mapColumn({
        ...existing,
        title: nextTitle,
        color: nextColor,
        position: nextPosition,
        wip_limit: nextWip,
      });
    });
    if (!updated) {
      return yield* new CustomWorkspaceNotFoundError({ entity: "KanbanColumn", id });
    }
    return updated;
  });

  const deleteColumn = Effect.fn("CustomWorkspaceStore.deleteColumn")(function* (id: string) {
    const changes = yield* runSync("deleteColumn", () => {
      const result = db.prepare("DELETE FROM kanban_columns WHERE id = ?").run(id);
      return Number(result.changes);
    });
    if (changes === 0) {
      return yield* new CustomWorkspaceNotFoundError({ entity: "KanbanColumn", id });
    }
  });

  const createCard = Effect.fn("CustomWorkspaceStore.createCard")(function* (input: {
    readonly projectId: string;
    readonly columnId: string;
    readonly title: string;
    readonly descriptionMd?: string | undefined;
    readonly priority?: KanbanPriority | undefined;
    readonly labels?: ReadonlyArray<string> | undefined;
    readonly dueAt?: string | null | undefined;
  }) {
    const created = yield* runSync("createCard", () => {
      const col = db.prepare("SELECT id FROM kanban_columns WHERE id = ?").get(input.columnId) as
        | { readonly id: string }
        | undefined;
      if (!col) return null;
      const maxRow = db
        .prepare(
          "SELECT COALESCE(MAX(position), 0) AS max_pos FROM kanban_cards WHERE column_id = ?",
        )
        .get(input.columnId) as { readonly max_pos: number } | undefined;
      const id = NodeCrypto.randomUUID();
      const now = new Date().toISOString();
      const position = (maxRow?.max_pos ?? 0) + 1000;
      const labels = (input.labels ?? []).map((l) => l.trim()).filter((l) => l.length > 0);
      db.prepare(
        `INSERT INTO kanban_cards
          (id, project_id, column_id, position, title, description_md, priority, labels_json, due_at, created_at, updated_at, archived_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      ).run(
        id,
        input.projectId,
        input.columnId,
        position,
        input.title.trim(),
        input.descriptionMd ?? "",
        normalizePriority(input.priority),
        JSON.stringify(labels),
        input.dueAt ?? null,
        now,
        now,
      );
      return readCardOrNull(id);
    });
    if (!created) {
      return yield* new CustomWorkspaceNotFoundError({
        entity: "KanbanColumn",
        id: input.columnId,
      });
    }
    return created;
  });

  const updateCard = Effect.fn("CustomWorkspaceStore.updateCard")(function* (
    id: string,
    input: {
      readonly projectId?: string | undefined;
      readonly columnId?: string | undefined;
      readonly title?: string | undefined;
      readonly descriptionMd?: string | undefined;
      readonly priority?: KanbanPriority | undefined;
      readonly labels?: ReadonlyArray<string> | undefined;
      readonly dueAt?: string | null | undefined;
      readonly archived?: boolean | undefined;
    },
  ) {
    const updated = yield* runSync("updateCard", () => {
      const existing = db.prepare("SELECT * FROM kanban_cards WHERE id = ?").get(id) as
        | CardRow
        | undefined;
      if (!existing) return null;
      const now = new Date().toISOString();
      const nextProjectId = input.projectId ?? existing.project_id;
      const nextColumnId = input.columnId ?? existing.column_id;
      const nextTitle = input.title !== undefined ? input.title.trim() : existing.title;
      const nextDesc =
        input.descriptionMd !== undefined ? input.descriptionMd : existing.description_md;
      const nextPriority =
        input.priority !== undefined ? normalizePriority(input.priority) : existing.priority;
      const nextLabelsJson =
        input.labels !== undefined
          ? JSON.stringify(input.labels.map((l) => l.trim()).filter((l) => l.length > 0))
          : existing.labels_json;
      const nextDueAt = input.dueAt !== undefined ? input.dueAt : existing.due_at;
      const nextArchivedAt =
        input.archived === undefined
          ? existing.archived_at
          : input.archived
            ? (existing.archived_at ?? now)
            : null;
      db.prepare(
        `UPDATE kanban_cards
         SET project_id = ?, column_id = ?, title = ?, description_md = ?, priority = ?, labels_json = ?, due_at = ?, updated_at = ?, archived_at = ?
         WHERE id = ?`,
      ).run(
        nextProjectId,
        nextColumnId,
        nextTitle,
        nextDesc,
        nextPriority,
        nextLabelsJson,
        nextDueAt,
        now,
        nextArchivedAt,
        id,
      );
      return readCardOrNull(id);
    });
    if (!updated) {
      return yield* new CustomWorkspaceNotFoundError({ entity: "KanbanCard", id });
    }
    return updated;
  });

  const moveCard = Effect.fn("CustomWorkspaceStore.moveCard")(function* (
    id: string,
    input: { readonly columnId: string; readonly position: number },
  ) {
    const moved = yield* runSync("moveCard", () => {
      const existing = db.prepare("SELECT * FROM kanban_cards WHERE id = ?").get(id) as
        | CardRow
        | undefined;
      if (!existing) return null;
      const targetColumn = db
        .prepare("SELECT id, project_id FROM kanban_columns WHERE id = ?")
        .get(input.columnId) as { readonly id: string; readonly project_id: string } | undefined;
      if (!targetColumn) return null;

      const now = new Date().toISOString();
      db.exec("BEGIN");
      try {
        db.prepare(
          "UPDATE kanban_cards SET column_id = ?, project_id = ?, position = ?, updated_at = ? WHERE id = ?",
        ).run(targetColumn.id, targetColumn.project_id, input.position, now, id);

        const siblings = db
          .prepare(
            "SELECT id FROM kanban_cards WHERE column_id = ? AND archived_at IS NULL ORDER BY position ASC, updated_at DESC",
          )
          .all(targetColumn.id) as unknown as ReadonlyArray<{ readonly id: string }>;
        const reindex = db.prepare("UPDATE kanban_cards SET position = ? WHERE id = ?");
        for (const [index, sibling] of siblings.entries()) {
          reindex.run((index + 1) * 1000, sibling.id);
        }
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
      return readCardOrNull(id);
    });
    if (!moved) {
      return yield* new CustomWorkspaceNotFoundError({ entity: "KanbanCard", id });
    }
    return moved;
  });

  const deleteCard = Effect.fn("CustomWorkspaceStore.deleteCard")(function* (id: string) {
    const changes = yield* runSync("deleteCard", () => {
      const result = db.prepare("DELETE FROM kanban_cards WHERE id = ?").run(id);
      return Number(result.changes);
    });
    if (changes === 0) {
      return yield* new CustomWorkspaceNotFoundError({ entity: "KanbanCard", id });
    }
  });

  const linkCardThread = Effect.fn("CustomWorkspaceStore.linkCardThread")(function* (
    cardId: string,
    input: { readonly environmentId: string; readonly threadId: string },
  ) {
    const card = yield* runSync("linkCardThread", () => {
      const existing = db.prepare("SELECT id FROM kanban_cards WHERE id = ?").get(cardId);
      if (!existing) return null;
      db.prepare(
        "INSERT OR IGNORE INTO kanban_card_threads (card_id, environment_id, thread_id, linked_at) VALUES (?, ?, ?, ?)",
      ).run(cardId, input.environmentId, input.threadId, new Date().toISOString());
      return readCardOrNull(cardId);
    });
    if (!card) {
      return yield* new CustomWorkspaceNotFoundError({ entity: "KanbanCard", id: cardId });
    }
    return card;
  });

  const unlinkCardThread = Effect.fn("CustomWorkspaceStore.unlinkCardThread")(function* (
    cardId: string,
    input: { readonly environmentId: string; readonly threadId: string },
  ) {
    const card = yield* runSync("unlinkCardThread", () => {
      const existing = db.prepare("SELECT id FROM kanban_cards WHERE id = ?").get(cardId);
      if (!existing) return null;
      db.prepare(
        "DELETE FROM kanban_card_threads WHERE card_id = ? AND environment_id = ? AND thread_id = ?",
      ).run(cardId, input.environmentId, input.threadId);
      return readCardOrNull(cardId);
    });
    if (!card) {
      return yield* new CustomWorkspaceNotFoundError({ entity: "KanbanCard", id: cardId });
    }
    return card;
  });

  const listWikiPages = Effect.fn("CustomWorkspaceStore.listWikiPages")(function* (input: {
    readonly projectId?: string | undefined;
    readonly query?: string | undefined;
    readonly includeArchived?: boolean | undefined;
  }) {
    return yield* runSync("listWikiPages", () => {
      const archivedClause = input.includeArchived ? "" : "AND p.archived_at IS NULL";
      const trimmedQuery = input.query?.trim() ?? "";
      let rows: ReadonlyArray<WikiRow>;

      if (trimmedQuery.length > 0) {
        const safeTokens = trimmedQuery
          .split(/\s+/)
          .map((token) => token.replace(/[^a-zA-Z0-9_-]/g, ""))
          .filter((token) => token.length > 0);
        if (safeTokens.length > 0) {
          const matchExpr = safeTokens.map((token) => `"${token}"*`).join(" ");
          rows = (input.projectId
            ? db
                .prepare(
                  `SELECT p.* FROM wiki_pages p
                     JOIN wiki_pages_fts f ON f.page_id = p.id
                     WHERE wiki_pages_fts MATCH ? AND p.project_id = ? ${archivedClause}
                     ORDER BY p.pinned DESC, p.updated_at DESC`,
                )
                .all(matchExpr, input.projectId)
            : db
                .prepare(
                  `SELECT p.* FROM wiki_pages p
                     JOIN wiki_pages_fts f ON f.page_id = p.id
                     WHERE wiki_pages_fts MATCH ? ${archivedClause}
                     ORDER BY p.pinned DESC, p.updated_at DESC`,
                )
                .all(matchExpr)) as unknown as ReadonlyArray<WikiRow>;
        } else {
          const like = `%${trimmedQuery}%`;
          rows = (input.projectId
            ? db
                .prepare(
                  `SELECT p.* FROM wiki_pages p
                     WHERE p.project_id = ? AND (p.title LIKE ? OR p.content_md LIKE ?) ${archivedClause}
                     ORDER BY p.pinned DESC, p.updated_at DESC`,
                )
                .all(input.projectId, like, like)
            : db
                .prepare(
                  `SELECT p.* FROM wiki_pages p
                     WHERE (p.title LIKE ? OR p.content_md LIKE ?) ${archivedClause}
                     ORDER BY p.pinned DESC, p.updated_at DESC`,
                )
                .all(like, like)) as unknown as ReadonlyArray<WikiRow>;
        }
      } else {
        rows = (input.projectId
          ? db
              .prepare(
                `SELECT p.* FROM wiki_pages p
                   WHERE p.project_id = ? ${archivedClause}
                   ORDER BY p.pinned DESC, CASE WHEN p.kind = 'folder' THEN 0 ELSE 1 END ASC, p.sort_order ASC, p.title ASC`,
              )
              .all(input.projectId)
          : db
              .prepare(
                `SELECT p.* FROM wiki_pages p
                   WHERE 1=1 ${archivedClause}
                   ORDER BY p.project_id ASC, p.pinned DESC, CASE WHEN p.kind = 'folder' THEN 0 ELSE 1 END ASC, p.sort_order ASC, p.title ASC`,
              )
              .all()) as unknown as ReadonlyArray<WikiRow>;
      }

      const linkRows = db
        .prepare(
          "SELECT page_id AS owner_id, environment_id, thread_id, linked_at FROM wiki_page_threads ORDER BY linked_at ASC",
        )
        .all() as unknown as ReadonlyArray<ThreadLinkRow>;
      const linksByPage = groupLinks(linkRows);
      return rows.map((row) => mapWikiSummary(row, linksByPage));
    });
  });

  const getWikiPage = Effect.fn("CustomWorkspaceStore.getWikiPage")(function* (id: string) {
    const page = yield* runSync("getWikiPage", () => readWikiOrNull(id));
    if (!page) {
      return yield* new CustomWorkspaceNotFoundError({ entity: "WikiPage", id });
    }
    return page;
  });

  const createWikiPage = Effect.fn("CustomWorkspaceStore.createWikiPage")(function* (input: {
    readonly projectId: string;
    readonly parentId?: string | null | undefined;
    readonly kind?: WikiNodeKind | undefined;
    readonly title: string;
    readonly contentMd?: string | undefined;
    readonly icon?: string | null | undefined;
    readonly pinned?: boolean | undefined;
  }) {
    return yield* runSync("createWikiPage", () => {
      const id = NodeCrypto.randomUUID();
      const now = new Date().toISOString();
      const kind = normalizeWikiKind(input.kind);
      const maxRow = db
        .prepare(
          "SELECT COALESCE(MAX(sort_order), 0) AS max_pos FROM wiki_pages WHERE project_id = ?",
        )
        .get(input.projectId) as { readonly max_pos: number } | undefined;
      const sortOrder = (maxRow?.max_pos ?? 0) + 1000;
      const fallbackTitle = kind === "folder" ? "New folder" : "Untitled note";
      db.prepare(
        `INSERT INTO wiki_pages
          (id, project_id, parent_id, kind, title, content_md, icon, pinned, sort_order, created_at, updated_at, archived_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      ).run(
        id,
        input.projectId,
        input.parentId ?? null,
        kind,
        input.title.trim() || fallbackTitle,
        kind === "folder" ? "" : (input.contentMd ?? ""),
        input.icon ?? null,
        input.pinned ? 1 : 0,
        sortOrder,
        now,
        now,
      );
      return readWikiOrNull(id)!;
    });
  });

  const isWikiDescendant = (candidateParentId: string, nodeId: string): boolean => {
    let cursor: string | null = candidateParentId;
    const seen = new Set<string>();
    while (cursor !== null && !seen.has(cursor)) {
      if (cursor === nodeId) return true;
      seen.add(cursor);
      const parentRow = db.prepare("SELECT parent_id FROM wiki_pages WHERE id = ?").get(cursor) as
        | { readonly parent_id: string | null }
        | undefined;
      cursor = parentRow?.parent_id ?? null;
    }
    return false;
  };

  const updateWikiPage = Effect.fn("CustomWorkspaceStore.updateWikiPage")(function* (
    id: string,
    input: {
      readonly projectId?: string | undefined;
      readonly parentId?: string | null | undefined;
      readonly kind?: WikiNodeKind | undefined;
      readonly title?: string | undefined;
      readonly contentMd?: string | undefined;
      readonly icon?: string | null | undefined;
      readonly pinned?: boolean | undefined;
      readonly sortOrder?: number | undefined;
      readonly archived?: boolean | undefined;
    },
  ) {
    const updated = yield* runSync("updateWikiPage", () => {
      const existing = db.prepare("SELECT * FROM wiki_pages WHERE id = ?").get(id) as
        | WikiRow
        | undefined;
      if (!existing) return null;
      const now = new Date().toISOString();
      const nextProjectId = input.projectId ?? existing.project_id;
      const nextKind =
        input.kind !== undefined ? normalizeWikiKind(input.kind) : normalizeWikiKind(existing.kind);
      const nextParentId =
        input.parentId === undefined
          ? existing.parent_id
          : input.parentId === null || isWikiDescendant(input.parentId, id)
            ? input.parentId === null
              ? null
              : existing.parent_id
            : input.parentId;
      const fallbackTitle = nextKind === "folder" ? "New folder" : "Untitled note";
      const nextTitle =
        input.title !== undefined ? input.title.trim() || fallbackTitle : existing.title;
      const nextContent = input.contentMd !== undefined ? input.contentMd : existing.content_md;
      const nextIcon = input.icon !== undefined ? input.icon : existing.icon;
      const nextPinned = input.pinned !== undefined ? (input.pinned ? 1 : 0) : existing.pinned;
      const nextSortOrder = input.sortOrder !== undefined ? input.sortOrder : existing.sort_order;
      const nextArchivedAt =
        input.archived === undefined
          ? existing.archived_at
          : input.archived
            ? (existing.archived_at ?? now)
            : null;
      db.prepare(
        `UPDATE wiki_pages
         SET project_id = ?, parent_id = ?, kind = ?, title = ?, content_md = ?, icon = ?, pinned = ?, sort_order = ?, updated_at = ?, archived_at = ?
         WHERE id = ?`,
      ).run(
        nextProjectId,
        nextParentId,
        nextKind,
        nextTitle,
        nextContent,
        nextIcon,
        nextPinned,
        nextSortOrder,
        now,
        nextArchivedAt,
        id,
      );
      return readWikiOrNull(id);
    });
    if (!updated) {
      return yield* new CustomWorkspaceNotFoundError({ entity: "WikiPage", id });
    }
    return updated;
  });

  const deleteWikiPage = Effect.fn("CustomWorkspaceStore.deleteWikiPage")(function* (id: string) {
    const changes = yield* runSync("deleteWikiPage", () => {
      const existing = db.prepare("SELECT parent_id FROM wiki_pages WHERE id = ?").get(id) as
        | { readonly parent_id: string | null }
        | undefined;
      if (!existing) return 0;
      db.exec("BEGIN");
      try {
        // Safely promote direct children to the deleted folder/page's parent instead of orphaning them.
        db.prepare("UPDATE wiki_pages SET parent_id = ? WHERE parent_id = ?").run(
          existing.parent_id,
          id,
        );
        const result = db.prepare("DELETE FROM wiki_pages WHERE id = ?").run(id);
        db.exec("COMMIT");
        return Number(result.changes);
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    });
    if (changes === 0) {
      return yield* new CustomWorkspaceNotFoundError({ entity: "WikiPage", id });
    }
  });

  const linkWikiThread = Effect.fn("CustomWorkspaceStore.linkWikiThread")(function* (
    pageId: string,
    input: { readonly environmentId: string; readonly threadId: string },
  ) {
    const page = yield* runSync("linkWikiThread", () => {
      const existing = db.prepare("SELECT id FROM wiki_pages WHERE id = ?").get(pageId);
      if (!existing) return null;
      db.prepare(
        "INSERT OR IGNORE INTO wiki_page_threads (page_id, environment_id, thread_id, linked_at) VALUES (?, ?, ?, ?)",
      ).run(pageId, input.environmentId, input.threadId, new Date().toISOString());
      return readWikiOrNull(pageId);
    });
    if (!page) {
      return yield* new CustomWorkspaceNotFoundError({ entity: "WikiPage", id: pageId });
    }
    return page;
  });

  const unlinkWikiThread = Effect.fn("CustomWorkspaceStore.unlinkWikiThread")(function* (
    pageId: string,
    input: { readonly environmentId: string; readonly threadId: string },
  ) {
    const page = yield* runSync("unlinkWikiThread", () => {
      const existing = db.prepare("SELECT id FROM wiki_pages WHERE id = ?").get(pageId);
      if (!existing) return null;
      db.prepare(
        "DELETE FROM wiki_page_threads WHERE page_id = ? AND environment_id = ? AND thread_id = ?",
      ).run(pageId, input.environmentId, input.threadId);
      return readWikiOrNull(pageId);
    });
    if (!page) {
      return yield* new CustomWorkspaceNotFoundError({ entity: "WikiPage", id: pageId });
    }
    return page;
  });

  const getThreadLinks = Effect.fn("CustomWorkspaceStore.getThreadLinks")(function* (input: {
    readonly environmentId?: string | undefined;
    readonly threadId: string;
  }) {
    return yield* runSync("getThreadLinks", () => {
      const cardRows = (input.environmentId
        ? db
            .prepare(
              `SELECT c.id, c.project_id, c.column_id, c.title, c.priority, col.title AS column_title, col.color AS column_color
                 FROM kanban_card_threads l
                 JOIN kanban_cards c ON c.id = l.card_id
                 JOIN kanban_columns col ON col.id = c.column_id
                 WHERE l.thread_id = ? AND l.environment_id = ? AND c.archived_at IS NULL
                 ORDER BY l.linked_at DESC`,
            )
            .all(input.threadId, input.environmentId)
        : db
            .prepare(
              `SELECT c.id, c.project_id, c.column_id, c.title, c.priority, col.title AS column_title, col.color AS column_color
                 FROM kanban_card_threads l
                 JOIN kanban_cards c ON c.id = l.card_id
                 JOIN kanban_columns col ON col.id = c.column_id
                 WHERE l.thread_id = ? AND c.archived_at IS NULL
                 ORDER BY l.linked_at DESC`,
            )
            .all(input.threadId)) as unknown as ReadonlyArray<{
        readonly id: string;
        readonly project_id: string;
        readonly column_id: string;
        readonly title: string;
        readonly priority: string;
        readonly column_title: string;
        readonly column_color: string;
      }>;

      const pageRows = (input.environmentId
        ? db
            .prepare(
              `SELECT p.id, p.project_id, p.title, p.icon
                 FROM wiki_page_threads l
                 JOIN wiki_pages p ON p.id = l.page_id
                 WHERE l.thread_id = ? AND l.environment_id = ? AND p.archived_at IS NULL
                 ORDER BY l.linked_at DESC`,
            )
            .all(input.threadId, input.environmentId)
        : db
            .prepare(
              `SELECT p.id, p.project_id, p.title, p.icon
                 FROM wiki_page_threads l
                 JOIN wiki_pages p ON p.id = l.page_id
                 WHERE l.thread_id = ? AND p.archived_at IS NULL
                 ORDER BY l.linked_at DESC`,
            )
            .all(input.threadId)) as unknown as ReadonlyArray<{
        readonly id: string;
        readonly project_id: string;
        readonly title: string;
        readonly icon: string | null;
      }>;

      return {
        cards: cardRows.map((row) => ({
          id: row.id,
          projectId: row.project_id,
          columnId: row.column_id,
          title: row.title,
          priority: normalizePriority(row.priority),
          columnTitle: row.column_title,
          columnColor: row.column_color,
        })),
        pages: pageRows.map((row) => ({
          id: row.id,
          projectId: row.project_id,
          title: row.title,
          icon: row.icon,
        })),
      };
    });
  });

  return CustomWorkspaceStore.of({
    dbPath,
    getBoard,
    createColumn,
    updateColumn,
    deleteColumn,
    createCard,
    updateCard,
    moveCard,
    deleteCard,
    linkCardThread,
    unlinkCardThread,
    listWikiPages,
    getWikiPage,
    createWikiPage,
    updateWikiPage,
    deleteWikiPage,
    linkWikiThread,
    unlinkWikiThread,
    getThreadLinks,
  });
});

export const layer = Layer.effect(CustomWorkspaceStore, make);
