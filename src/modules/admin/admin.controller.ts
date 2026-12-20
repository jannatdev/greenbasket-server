import type { Request, Response } from "express";

import {
  AdminError,
  listAdminTransactions,
  listStoreManagers,
  updateManagerStatus,
} from "./admin.service.js";

const sendError = (res: Response, error: unknown): void => {
  const statusCode = error instanceof AdminError ? error.statusCode : 500;
  const message =
    error instanceof Error ? error.message : "Something went wrong.";
  res.status(statusCode).json({ success: false, message });
};

/**
 * GET /api/v1/admin/managers
 * Query: ?search=, ?status=all|active|inactive
 */
export const listManagersHandler = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const search =
      typeof req.query.search === "string" ? req.query.search.trim() : "";
    const rawStatus =
      typeof req.query.status === "string"
        ? req.query.status.trim().toLowerCase()
        : "all";
    const status =
      rawStatus === "active" || rawStatus === "inactive" ? rawStatus : "all";

    const data = await listStoreManagers({
      search: search || undefined,
      status,
    });
    res.status(200).json({
      success: true,
      message: "Store managers retrieved successfully",
      data,
    });
  } catch (error) {
    sendError(res, error);
  }
};

/**
 * PATCH /api/v1/admin/managers/:id/status
 * Body: { isActive: boolean }
 */
export const updateManagerStatusHandler = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    // Express 5 types params as `string | string[]`.
    const rawId = req.params.id;
    const id = Array.isArray(rawId) ? rawId[0] : rawId;
    const body =
      typeof req.body === "object" && req.body !== null
        ? (req.body as { isActive?: unknown; status?: unknown })
        : {};

    // Accept either `{ isActive: boolean }` or `{ status: "active" | "inactive" }`.
    let isActive: unknown = body.isActive;
    if (isActive === undefined && typeof body.status === "string") {
      const normalized = body.status.trim().toLowerCase();
      if (normalized === "active") isActive = true;
      else if (normalized === "inactive") isActive = false;
    }

    const data = await updateManagerStatus(id ?? "", isActive);
    res.status(200).json({
      success: true,
      message: `Manager account ${data.isActive ? "activated" : "deactivated"} successfully`,
      data,
    });
  } catch (error) {
    sendError(res, error);
  }
};

/**
 * GET /api/v1/admin/transactions
 * Query: ?status=all|paid|unpaid|pending|failed|cancelled, ?search=, ?page=, ?limit=
 */
export const listTransactionsHandler = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const status =
      typeof req.query.status === "string" ? req.query.status : undefined;
    const search =
      typeof req.query.search === "string" ? req.query.search.trim() : undefined;
    const rawPage = Number(req.query.page);
    const rawLimit = Number(req.query.limit);

    const data = await listAdminTransactions({
      status,
      search: search || undefined,
      page: Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1,
      limit: Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : 10,
    });
    res.status(200).json({
      success: true,
      message: "Transactions retrieved successfully",
      data,
    });
  } catch (error) {
    sendError(res, error);
  }
};
