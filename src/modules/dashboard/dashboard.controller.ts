import type { Request, Response } from "express";

import { getDashboardOverview } from "./dashboard.service.js";

/**
 * GET /api/v1/dashboard/overview
 * Admin-only platform statistics computed via MongoDB aggregation pipelines.
 */
export const getDashboardOverviewHandler = async (
  _req: Request,
  res: Response,
): Promise<void> => {
  try {
    const data = await getDashboardOverview();
    res.status(200).json({
      success: true,
      message: "Dashboard statistics retrieved successfully",
      data,
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Failed to retrieve dashboard statistics.";
    res.status(500).json({ success: false, message });
  }
};
