import { readDesktopPrimaryBearerToken } from "~/environments/primary/desktopAuth";
import { resolvePrimaryEnvironmentHttpUrl } from "~/environments/primary";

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
  readonly cards: ReadonlyArray<{
    readonly id: string;
    readonly projectId: string;
    readonly columnId: string;
    readonly title: string;
    readonly priority: KanbanPriority;
    readonly columnTitle: string;
    readonly columnColor: string;
  }>;
  readonly pages: ReadonlyArray<{
    readonly id: string;
    readonly projectId: string;
    readonly title: string;
    readonly icon: string | null;
  }>;
}

async function customFetch<T>(
  path: string,
  options: {
    readonly method?: "GET" | "POST" | "PATCH" | "DELETE";
    readonly body?: unknown;
    readonly signal?: AbortSignal;
  } = {},
): Promise<T> {
  const queryIndex = path.indexOf("?");
  const pathname = queryIndex >= 0 ? path.slice(0, queryIndex) : path;
  const search = queryIndex >= 0 ? path.slice(queryIndex) : "";
  const baseUrl = resolvePrimaryEnvironmentHttpUrl(`/api/custom${pathname}`);
  const url = `${baseUrl}${search}`;
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers["content-type"] = "application/json";
  }
  const sameOrigin =
    typeof window !== "undefined" &&
    window.desktopBridge === undefined &&
    new URL(url, window.location.href).origin === window.location.origin;

  if (!sameOrigin) {
    const token = await readDesktopPrimaryBearerToken().catch(() => null);
    if (token) {
      headers.authorization = `Bearer ${token}`;
    }
  }

  const response = await fetch(url, {
    method: options.method ?? "GET",
    headers,
    credentials: sameOrigin ? "include" : "omit",
    cache: "no-store",
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    ...(options.signal ? { signal: options.signal } : {}),
  });

  if (!response.ok) {
    let message = `${response.status} ${response.statusText}`;
    try {
      const payload = (await response.json()) as { readonly error?: string };
      if (payload.error) message = payload.error;
    } catch {
      // Fall back to HTTP status text.
    }
    throw new Error(message);
  }

  if (response.status === 204) {
    return undefined as T;
  }
  return (await response.json()) as T;
}

export function fetchKanbanBoard(input?: {
  readonly projectId?: string | undefined;
  readonly includeArchived?: boolean | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<KanbanBoardSnapshot> {
  const params = new URLSearchParams();
  if (input?.projectId) params.set("projectId", input.projectId);
  if (input?.includeArchived) params.set("includeArchived", "1");
  const qs = params.toString();
  return customFetch<KanbanBoardSnapshot>(`/kanban/board${qs ? `?${qs}` : ""}`, {
    signal: input?.signal,
  });
}

export function createKanbanColumn(input: {
  readonly projectId: string;
  readonly title: string;
  readonly color?: string;
  readonly wipLimit?: number | null;
}): Promise<KanbanColumn> {
  return customFetch<KanbanColumn>("/kanban/columns", { method: "POST", body: input });
}

export function deleteKanbanColumn(id: string): Promise<void> {
  return customFetch<void>(`/kanban/columns/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export function createKanbanCard(input: {
  readonly projectId: string;
  readonly columnId: string;
  readonly title: string;
  readonly descriptionMd?: string;
  readonly priority?: KanbanPriority;
  readonly labels?: ReadonlyArray<string>;
  readonly dueAt?: string | null;
}): Promise<KanbanCard> {
  return customFetch<KanbanCard>("/kanban/cards", { method: "POST", body: input });
}

export function updateKanbanCard(
  id: string,
  input: {
    readonly projectId?: string;
    readonly columnId?: string;
    readonly title?: string;
    readonly descriptionMd?: string;
    readonly priority?: KanbanPriority;
    readonly labels?: ReadonlyArray<string>;
    readonly dueAt?: string | null;
    readonly archived?: boolean;
  },
): Promise<KanbanCard> {
  return customFetch<KanbanCard>(`/kanban/cards/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: input,
  });
}

export function moveKanbanCard(
  id: string,
  input: { readonly columnId: string; readonly position: number },
): Promise<KanbanCard> {
  return customFetch<KanbanCard>(`/kanban/cards/${encodeURIComponent(id)}/move`, {
    method: "POST",
    body: input,
  });
}

export function deleteKanbanCard(id: string): Promise<void> {
  return customFetch<void>(`/kanban/cards/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export function linkKanbanCardThread(
  cardId: string,
  input: { readonly environmentId: string; readonly threadId: string },
): Promise<KanbanCard> {
  return customFetch<KanbanCard>(`/kanban/cards/${encodeURIComponent(cardId)}/threads`, {
    method: "POST",
    body: input,
  });
}

export function unlinkKanbanCardThread(
  cardId: string,
  input: { readonly environmentId: string; readonly threadId: string },
): Promise<KanbanCard> {
  return customFetch<KanbanCard>(`/kanban/cards/${encodeURIComponent(cardId)}/threads`, {
    method: "DELETE",
    body: input,
  });
}

export function fetchWikiPages(input?: {
  readonly projectId?: string | undefined;
  readonly query?: string | undefined;
  readonly includeArchived?: boolean | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<ReadonlyArray<WikiPageSummary>> {
  const params = new URLSearchParams();
  if (input?.projectId) params.set("projectId", input.projectId);
  if (input?.query) params.set("q", input.query);
  if (input?.includeArchived) params.set("includeArchived", "1");
  const qs = params.toString();
  return customFetch<ReadonlyArray<WikiPageSummary>>(`/wiki/pages${qs ? `?${qs}` : ""}`, {
    signal: input?.signal,
  });
}

export function fetchWikiPage(id: string, signal?: AbortSignal): Promise<WikiPageDetail> {
  return customFetch<WikiPageDetail>(`/wiki/pages/${encodeURIComponent(id)}`, { signal });
}

export function createWikiPage(input: {
  readonly projectId: string;
  readonly parentId?: string | null;
  readonly kind?: WikiNodeKind;
  readonly title: string;
  readonly contentMd?: string;
  readonly icon?: string | null;
  readonly pinned?: boolean;
}): Promise<WikiPageDetail> {
  return customFetch<WikiPageDetail>("/wiki/pages", { method: "POST", body: input });
}

export function updateWikiPage(
  id: string,
  input: {
    readonly projectId?: string;
    readonly parentId?: string | null;
    readonly kind?: WikiNodeKind;
    readonly title?: string;
    readonly contentMd?: string;
    readonly icon?: string | null;
    readonly pinned?: boolean;
    readonly sortOrder?: number;
    readonly archived?: boolean;
  },
): Promise<WikiPageDetail> {
  return customFetch<WikiPageDetail>(`/wiki/pages/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: input,
  });
}

export function deleteWikiPage(id: string): Promise<void> {
  return customFetch<void>(`/wiki/pages/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export function linkWikiPageThread(
  pageId: string,
  input: { readonly environmentId: string; readonly threadId: string },
): Promise<WikiPageDetail> {
  return customFetch<WikiPageDetail>(`/wiki/pages/${encodeURIComponent(pageId)}/threads`, {
    method: "POST",
    body: input,
  });
}

export function unlinkWikiPageThread(
  pageId: string,
  input: { readonly environmentId: string; readonly threadId: string },
): Promise<WikiPageDetail> {
  return customFetch<WikiPageDetail>(`/wiki/pages/${encodeURIComponent(pageId)}/threads`, {
    method: "DELETE",
    body: input,
  });
}

export function fetchThreadCustomLinks(input: {
  readonly environmentId?: string | undefined;
  readonly threadId: string;
  readonly signal?: AbortSignal | undefined;
}): Promise<ThreadCustomLinksResult> {
  const params = new URLSearchParams();
  if (input.environmentId) params.set("environmentId", input.environmentId);
  const qs = params.toString();
  return customFetch<ThreadCustomLinksResult>(
    `/threads/${encodeURIComponent(input.threadId)}/links${qs ? `?${qs}` : ""}`,
    { signal: input.signal },
  );
}
