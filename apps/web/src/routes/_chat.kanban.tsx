import { createFileRoute } from "@tanstack/react-router";

import { KanbanPage, type KanbanSearch } from "../custom/kanban/KanbanPage";

export const Route = createFileRoute("/_chat/kanban")({
  validateSearch: (raw: Record<string, unknown>): KanbanSearch => ({
    ...(typeof raw.project === "string" && raw.project ? { project: raw.project } : {}),
    ...(typeof raw.card === "string" && raw.card ? { card: raw.card } : {}),
  }),
  component: KanbanPage,
});
