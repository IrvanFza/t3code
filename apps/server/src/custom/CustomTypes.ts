export type KanbanPriority = "low" | "medium" | "high" | "urgent";
export type WikiNodeKind = "page" | "folder";

export interface CustomThreadLink {
  readonly environmentId: string;
  readonly threadId: string;
  readonly linkedAt: string;
}

export interface KanbanColumn {
  readonly id: string;
  readonly projectId: string;
  readonly title: string;
  readonly color: string;
  readonly position: number;
  readonly wipLimit: number | null;
  readonly createdAt: string;
}

export interface KanbanCard {
  readonly id: string;
  readonly projectId: string;
  readonly columnId: string;
  readonly position: number;
  readonly title: string;
  readonly descriptionMd: string;
  readonly priority: KanbanPriority;
  readonly labels: ReadonlyArray<string>;
  readonly dueAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly archivedAt: string | null;
  readonly linkedThreads: ReadonlyArray<CustomThreadLink>;
}

export interface KanbanBoardSnapshot {
  readonly columns: ReadonlyArray<KanbanColumn>;
  readonly cards: ReadonlyArray<KanbanCard>;
}

export interface WikiPageSummary {
  readonly id: string;
  readonly projectId: string;
  readonly parentId: string | null;
  readonly kind: WikiNodeKind;
  readonly title: string;
  readonly icon: string | null;
  readonly pinned: boolean;
  readonly sortOrder: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly archivedAt: string | null;
  readonly excerpt: string;
  readonly linkedThreads: ReadonlyArray<CustomThreadLink>;
}

export interface WikiPageDetail extends WikiPageSummary {
  readonly contentMd: string;
}

export interface ThreadCustomLinksResult {
  readonly cards: ReadonlyArray<
    Pick<KanbanCard, "id" | "projectId" | "columnId" | "title" | "priority"> & {
      readonly columnTitle: string;
      readonly columnColor: string;
    }
  >;
  readonly pages: ReadonlyArray<Pick<WikiPageSummary, "id" | "projectId" | "title" | "icon">>;
}
