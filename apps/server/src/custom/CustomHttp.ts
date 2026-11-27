import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import { requestUrl } from "../requestUrl.ts";
import type { KanbanPriority, WikiNodeKind } from "./CustomTypes.ts";
import * as CustomWorkspaceStore from "./CustomWorkspaceStore.ts";

const CUSTOM_API_PREFIX = "/api/custom";

function jsonResponse(body: unknown, status = 200) {
  return HttpServerResponse.text(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function errorResponse(status: number, error: string) {
  return jsonResponse({ error }, status);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asOptionalString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function asOptionalNullableString(value: unknown): string | null | undefined {
  if (value === null) return null;
  return typeof value === "string" ? value : undefined;
}

function asOptionalNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function asOptionalBoolean(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

function asOptionalStringArray(value: unknown): ReadonlyArray<string> | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter((item): item is string => typeof item === "string");
}

function readJsonBody(request: HttpServerRequest.HttpServerRequest) {
  return request.json.pipe(
    Effect.map(asRecord),
    Effect.catch(() => Effect.succeed(null)),
  );
}

const authenticateCustomRequest = Effect.fn("CustomHttp.authenticate")(function* (
  scope: typeof AuthOrchestrationReadScope | typeof AuthOrchestrationOperateScope,
) {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const serverAuth = yield* EnvironmentAuth.EnvironmentAuth;
  const result = yield* serverAuth.authenticateHttpRequest(request).pipe(
    Effect.map((session) => ({ ok: true as const, session })),
    Effect.catch(() => Effect.succeed({ ok: false as const })),
  );
  if (!result.ok) {
    return { ok: false as const, response: errorResponse(401, "Unauthorized") };
  }
  if (!result.session.scopes.includes(scope)) {
    return { ok: false as const, response: errorResponse(403, "Forbidden") };
  }
  return { ok: true as const, session: result.session };
});

function runStoreResponse<A>(
  effect: Effect.Effect<A, CustomWorkspaceStore.CustomStoreError>,
  status = 200,
) {
  return effect.pipe(
    Effect.map((data) =>
      status === 204 ? HttpServerResponse.empty({ status: 204 }) : jsonResponse(data, status),
    ),
    Effect.catchTags({
      CustomWorkspaceNotFoundError: (error) => Effect.succeed(errorResponse(404, error.message)),
      CustomWorkspaceStoreError: (error) => Effect.succeed(errorResponse(500, error.message)),
    }),
  );
}

const handleCustomRequest = (store: CustomWorkspaceStore.CustomWorkspaceStore["Service"]) =>
  Effect.fn("CustomHttp.handle")(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const method = request.method.toUpperCase();
    const scope =
      method === "GET" || method === "HEAD"
        ? AuthOrchestrationReadScope
        : AuthOrchestrationOperateScope;

    const auth = yield* authenticateCustomRequest(scope);
    if (!auth.ok) {
      return auth.response;
    }

    const parsedUrl = requestUrl(request);
    if (Option.isNone(parsedUrl)) {
      return errorResponse(400, "Invalid request URL");
    }

    const url = parsedUrl.value;
    const suffix = url.pathname.startsWith(`${CUSTOM_API_PREFIX}/`)
      ? url.pathname.slice(`${CUSTOM_API_PREFIX}/`.length)
      : "";
    const segments = suffix
      .split("/")
      .filter((segment) => segment.length > 0)
      .map((segment) => decodeURIComponent(segment));

    if (method === "GET" && segments.length === 1 && segments[0] === "health") {
      return jsonResponse({ ok: true, dbPath: store.dbPath });
    }

    if (segments[0] === "kanban") {
      if (method === "GET" && segments.length === 2 && segments[1] === "board") {
        const projectId = url.searchParams.get("projectId") ?? undefined;
        const includeArchived = url.searchParams.get("includeArchived") === "1";
        return yield* runStoreResponse(store.getBoard({ projectId, includeArchived }));
      }

      if (segments[1] === "columns") {
        if (method === "POST" && segments.length === 2) {
          const body = yield* readJsonBody(request);
          const projectId = asOptionalString(body?.projectId)?.trim();
          const title = asOptionalString(body?.title)?.trim();
          if (!projectId || !title) {
            return errorResponse(400, "projectId and title are required.");
          }
          return yield* runStoreResponse(
            store.createColumn({
              projectId,
              title,
              color: asOptionalString(body?.color),
              wipLimit: body?.wipLimit === null ? null : asOptionalNumber(body?.wipLimit),
            }),
            201,
          );
        }

        if (segments.length === 3) {
          const columnId = segments[2]!;
          if (method === "PATCH") {
            const body = yield* readJsonBody(request);
            if (!body) return errorResponse(400, "Invalid JSON body.");
            return yield* runStoreResponse(
              store.updateColumn(columnId, {
                title: asOptionalString(body.title),
                color: asOptionalString(body.color),
                position: asOptionalNumber(body.position),
                wipLimit: body.wipLimit === null ? null : asOptionalNumber(body.wipLimit),
              }),
            );
          }
          if (method === "DELETE") {
            return yield* runStoreResponse(store.deleteColumn(columnId), 204);
          }
        }
      }

      if (segments[1] === "cards") {
        if (method === "POST" && segments.length === 2) {
          const body = yield* readJsonBody(request);
          const projectId = asOptionalString(body?.projectId)?.trim();
          const columnId = asOptionalString(body?.columnId)?.trim();
          const title = asOptionalString(body?.title)?.trim();
          if (!projectId || !columnId || !title) {
            return errorResponse(400, "projectId, columnId, and title are required.");
          }
          return yield* runStoreResponse(
            store.createCard({
              projectId,
              columnId,
              title,
              descriptionMd: asOptionalString(body?.descriptionMd),
              priority: asOptionalString(body?.priority) as KanbanPriority | undefined,
              labels: asOptionalStringArray(body?.labels),
              dueAt: asOptionalNullableString(body?.dueAt),
            }),
            201,
          );
        }

        if (segments.length === 3) {
          const cardId = segments[2]!;
          if (method === "PATCH") {
            const body = yield* readJsonBody(request);
            if (!body) return errorResponse(400, "Invalid JSON body.");
            return yield* runStoreResponse(
              store.updateCard(cardId, {
                projectId: asOptionalString(body.projectId),
                columnId: asOptionalString(body.columnId),
                title: asOptionalString(body.title),
                descriptionMd: asOptionalString(body.descriptionMd),
                priority: asOptionalString(body.priority) as KanbanPriority | undefined,
                labels: asOptionalStringArray(body.labels),
                dueAt: asOptionalNullableString(body.dueAt),
                archived: asOptionalBoolean(body.archived),
              }),
            );
          }
          if (method === "DELETE") {
            return yield* runStoreResponse(store.deleteCard(cardId), 204);
          }
        }

        if (segments.length === 4 && segments[3] === "move" && method === "POST") {
          const cardId = segments[2]!;
          const body = yield* readJsonBody(request);
          const columnId = asOptionalString(body?.columnId)?.trim();
          const position = asOptionalNumber(body?.position);
          if (!columnId || position === undefined) {
            return errorResponse(400, "columnId and numeric position are required.");
          }
          return yield* runStoreResponse(store.moveCard(cardId, { columnId, position }));
        }

        if (segments.length === 4 && segments[3] === "threads") {
          const cardId = segments[2]!;
          const body = yield* readJsonBody(request);
          const environmentId = asOptionalString(body?.environmentId)?.trim();
          const threadId = asOptionalString(body?.threadId)?.trim();
          if (!environmentId || !threadId) {
            return errorResponse(400, "environmentId and threadId are required.");
          }
          if (method === "POST") {
            return yield* runStoreResponse(
              store.linkCardThread(cardId, { environmentId, threadId }),
            );
          }
          if (method === "DELETE") {
            return yield* runStoreResponse(
              store.unlinkCardThread(cardId, { environmentId, threadId }),
            );
          }
        }
      }
    }

    if (segments[0] === "wiki" && segments[1] === "pages") {
      if (method === "GET" && segments.length === 2) {
        const projectId = url.searchParams.get("projectId") ?? undefined;
        const query = url.searchParams.get("q") ?? undefined;
        const includeArchived = url.searchParams.get("includeArchived") === "1";
        return yield* runStoreResponse(store.listWikiPages({ projectId, query, includeArchived }));
      }

      if (method === "POST" && segments.length === 2) {
        const body = yield* readJsonBody(request);
        const projectId = asOptionalString(body?.projectId)?.trim();
        if (!projectId) {
          return errorResponse(400, "projectId is required.");
        }
        return yield* runStoreResponse(
          store.createWikiPage({
            projectId,
            parentId: asOptionalNullableString(body?.parentId),
            kind: asOptionalString(body?.kind) as WikiNodeKind | undefined,
            title:
              asOptionalString(body?.title) ??
              (body?.kind === "folder" ? "New folder" : "Untitled note"),
            contentMd: asOptionalString(body?.contentMd),
            icon: asOptionalNullableString(body?.icon),
            pinned: asOptionalBoolean(body?.pinned),
          }),
          201,
        );
      }

      if (segments.length === 3) {
        const pageId = segments[2]!;
        if (method === "GET") {
          return yield* runStoreResponse(store.getWikiPage(pageId));
        }
        if (method === "PATCH") {
          const body = yield* readJsonBody(request);
          if (!body) return errorResponse(400, "Invalid JSON body.");
          return yield* runStoreResponse(
            store.updateWikiPage(pageId, {
              projectId: asOptionalString(body.projectId),
              parentId: asOptionalNullableString(body.parentId),
              kind: asOptionalString(body.kind) as WikiNodeKind | undefined,
              title: asOptionalString(body.title),
              contentMd: asOptionalString(body.contentMd),
              icon: asOptionalNullableString(body.icon),
              pinned: asOptionalBoolean(body.pinned),
              sortOrder: asOptionalNumber(body.sortOrder),
              archived: asOptionalBoolean(body.archived),
            }),
          );
        }
        if (method === "DELETE") {
          return yield* runStoreResponse(store.deleteWikiPage(pageId), 204);
        }
      }

      if (segments.length === 4 && segments[3] === "threads") {
        const pageId = segments[2]!;
        const body = yield* readJsonBody(request);
        const environmentId = asOptionalString(body?.environmentId)?.trim();
        const threadId = asOptionalString(body?.threadId)?.trim();
        if (!environmentId || !threadId) {
          return errorResponse(400, "environmentId and threadId are required.");
        }
        if (method === "POST") {
          return yield* runStoreResponse(store.linkWikiThread(pageId, { environmentId, threadId }));
        }
        if (method === "DELETE") {
          return yield* runStoreResponse(
            store.unlinkWikiThread(pageId, { environmentId, threadId }),
          );
        }
      }
    }

    if (
      method === "GET" &&
      segments.length === 3 &&
      segments[0] === "threads" &&
      segments[2] === "links"
    ) {
      const threadId = segments[1]!;
      const environmentId = url.searchParams.get("environmentId") ?? undefined;
      return yield* runStoreResponse(store.getThreadLinks({ environmentId, threadId }));
    }

    return errorResponse(404, "Custom endpoint not found.");
  });

export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const store = yield* CustomWorkspaceStore.CustomWorkspaceStore;
    const handler = handleCustomRequest(store);
    return Layer.mergeAll(
      HttpRouter.add("GET", `${CUSTOM_API_PREFIX}/*`, handler()),
      HttpRouter.add("POST", `${CUSTOM_API_PREFIX}/*`, handler()),
      HttpRouter.add("PATCH", `${CUSTOM_API_PREFIX}/*`, handler()),
      HttpRouter.add("DELETE", `${CUSTOM_API_PREFIX}/*`, handler()),
    );
  }),
);
