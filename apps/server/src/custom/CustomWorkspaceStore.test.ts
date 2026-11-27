// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { expect } from "vitest";

import * as ServerConfig from "../config.ts";
import * as CustomWorkspaceStore from "./CustomWorkspaceStore.ts";

function makeTestLayer() {
  const tempDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-custom-store-"));
  const layer = CustomWorkspaceStore.layer.pipe(
    Layer.provide(ServerConfig.ServerConfig.layerTest(tempDir, tempDir)),
    Layer.provide(NodeServices.layer),
  );
  return {
    layer,
    cleanup: () => NodeFS.rmSync(tempDir, { recursive: true, force: true }),
  };
}

it.effect("seeds default columns, manages kanban cards, wiki FTS5 search, and thread links", () =>
  Effect.gen(function* () {
    const { layer, cleanup } = makeTestLayer();
    yield* Effect.addFinalizer(() => Effect.sync(cleanup));

    const result = yield* Effect.gen(function* () {
      const store = yield* CustomWorkspaceStore.CustomWorkspaceStore;

      const board = yield* store.getBoard({ projectId: "proj-1" });
      expect(board.columns.length).toBe(5);
      expect(board.columns.map((c) => c.title)).toEqual([
        "Backlog",
        "To Do",
        "In Progress",
        "Review",
        "Done",
      ]);

      const todoCol = board.columns[1]!;
      const inProgressCol = board.columns[2]!;

      const card = yield* store.createCard({
        projectId: "proj-1",
        columnId: todoCol.id,
        title: "Build custom telemetry bar",
        descriptionMd: "Show context window and tool calls",
        priority: "high",
        labels: ["web", "ux"],
      });
      expect(card.priority).toBe("high");
      expect(card.labels).toEqual(["web", "ux"]);

      const moved = yield* store.moveCard(card.id, {
        columnId: inProgressCol.id,
        position: 500,
      });
      expect(moved.columnId).toBe(inProgressCol.id);

      const linkedCard = yield* store.linkCardThread(card.id, {
        environmentId: "env-local",
        threadId: "thread-abc",
      });
      expect(linkedCard.linkedThreads).toHaveLength(1);

      const folder = yield* store.createWikiPage({
        projectId: "proj-1",
        kind: "folder",
        title: "Design Docs",
      });
      expect(folder.kind).toBe("folder");

      const page = yield* store.createWikiPage({
        projectId: "proj-1",
        parentId: folder.id,
        title: "Architecture Spec",
        contentMd: "# Custom SQLite\n\nUses FTS5 full-text search for wiki notes.",
        pinned: true,
      });
      expect(page.kind).toBe("page");
      expect(page.parentId).toBe(folder.id);

      yield* store.linkWikiThread(page.id, {
        environmentId: "env-local",
        threadId: "thread-abc",
      });

      const ftsResults = yield* store.listWikiPages({ query: "full-text" });
      expect(ftsResults.map((p) => p.id)).toEqual([page.id]);

      // Deleting a folder safely promotes its children to the folder's parent instead of deleting them.
      yield* store.deleteWikiPage(folder.id);
      const promotedPage = yield* store.getWikiPage(page.id);
      expect(promotedPage.parentId).toBeNull();

      const reverseLinks = yield* store.getThreadLinks({
        environmentId: "env-local",
        threadId: "thread-abc",
      });
      expect(reverseLinks.cards.map((c) => c.id)).toEqual([card.id]);
      expect(reverseLinks.cards[0]?.columnTitle).toBe("In Progress");
      expect(reverseLinks.pages.map((p) => p.id)).toEqual([page.id]);

      return { cardId: card.id, pageId: page.id };
    }).pipe(Effect.provide(layer));

    expect(result.cardId).toBeTruthy();
    expect(result.pageId).toBeTruthy();
  }),
);
