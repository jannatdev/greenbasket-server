import type { Request, Response } from "express";

import { currentStoreId } from "../../middlewares/auth.js";
import {
  getCustomerOverview,
  getDashboardOverview,
  getManagerOverview,
  getRecentCustomerOrders,
  getRecentStoreOrders,
} from "./dashboard.service.js";

/** Sends `{ success, message, data }`, or the standard 500 payload. */
const sendStats = async (
  res: Response,
  message: string,
  run: () => Promise<unknown>,
): Promise<void> => {
  try {
    const data = await run();
    res.status(200).json({ success: true, message, data });
  } catch (error) {
    const failure =
      error instanceof Error
        ? error.message
        : "Failed to retrieve dashboard statistics.";
    res.status(500).json({ success: false, message: failure });
  }
};

/** Sends the 401 payload used when the session carries no user id. */
const rejectUnauthenticated = (res: Response): void => {
  res.status(401).json({
    success: false,
    message: "Your session has expired. Please sign in again.",
  });
};

/**
 * GET /api/v1/dashboard/overview
 * Admin-only platform statistics computed via MongoDB aggregation pipelines.
 */
export const getDashboardOverviewHandler = async (
  _req: Request,
  res: Response,
): Promise<void> => {
  await sendStats(
    res,
    "Dashboard statistics retrieved successfully",
    getDashboardOverview,
  );
};

/**
 * GET /api/v1/dashboard/manager
 * Store manager statistics for the assigned store only. The store id
 * comes from the verified session — never from the request — so a
 * manager can only ever read their own store's numbers.
 */
export const getManagerOverviewHandler = async (
  req: Request,
  res: Response,
): Promise<void> => {
  await sendStats(res, "Store statistics retrieved successfully", () =>
    getManagerOverview(currentStoreId(req)),
  );
};

/**
 * GET /api/v1/dashboard/customer
 * Order statistics for the authenticated customer only.
 */
export const getCustomerOverviewHandler = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const userId = req.auth?.id;
  if (!userId) return rejectUnauthenticated(res);

  await sendStats(res, "Order statistics retrieved successfully", () =>
    getCustomerOverview(userId),
  );
};

/** Reads the optional `?limit=` query (clamped inside the service). */
const readLimit = (req: Request): number | undefined => {
  const raw = req.query.limit;
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  const value = Number(raw);
  return Number.isFinite(value) ? value : undefined;
};

/**
 * GET /api/v1/dashboard/customer/recent-orders
 * The customer's latest orders (default 5), newest first.
 */
export const getRecentCustomerOrdersHandler = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const userId = req.auth?.id;
  if (!userId) return rejectUnauthenticated(res);

  await sendStats(res, "Recent orders retrieved successfully", () =>
    getRecentCustomerOrders(userId, readLimit(req)),
  );
};

/**
 * GET /api/v1/dashboard/manager/recent-orders
 * The latest orders containing products of the manager's store.
 */
export const getRecentStoreOrdersHandler = async (
  req: Request,
  res: Response,
): Promise<void> => {
  await sendStats(res, "Recent orders retrieved successfully", () =>
    getRecentStoreOrders(currentStoreId(req), readLimit(req)),
  );
};
