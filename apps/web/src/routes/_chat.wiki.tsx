import { createFileRoute } from "@tanstack/react-router";

import { WikiPage, type WikiSearch } from "../custom/wiki/WikiPage";

export const Route = createFileRoute("/_chat/wiki")({
  validateSearch: (raw: Record<string, unknown>): WikiSearch => ({
    ...(typeof raw.project === "string" && raw.project ? { project: raw.project } : {}),
    ...(typeof raw.page === "string" && raw.page ? { page: raw.page } : {}),
  }),
  component: WikiPage,
});
