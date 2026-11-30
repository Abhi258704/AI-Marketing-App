import { apiFetch } from "./client";

export const getPublicationHistory = (businessId, filters = {}) =>
  apiFetch("/api/post-publications", {
    query: { businessId, ...filters },
  });
