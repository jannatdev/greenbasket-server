import type { Request, Response } from "express";

import { StoreError, getMyStore, getPublicStore, updateMyStore } from "./stores.service.js";

/** Responds with a consistent JSON error payload. */
const sendError = (res: Response, error: unknown): void => {
  const statusCode = error instanceof StoreError ? error.statusCode : 500;
  const message =
    error instanceof Error ? error.message : "Something went wrong.";
  res.status(statusCode).json({ success: false, message });
};

/**
 * GET /api/v1/stores/mine — the signed-in manager's store
 * (created automatically on first visit).
 */
export const getMyStoreHandler = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const store = await getMyStore(req.auth!);
    res.status(200).json({ success: true, store });
  } catch (error) {
    sendError(res, error);
  }
};

/** PATCH /api/v1/stores/mine — updates the manager's own store. */
export const updateMyStoreHandler = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const store = await updateMyStore(req.auth!, req.body);
    res.status(200).json({ success: true, store });
  } catch (error) {
    sendError(res, error);
  }
};

/** GET /api/v1/stores/:idOrSlug — public store profile for the shop. */
export const getPublicStoreHandler = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    // Express 5 types params as `string | string[]` (repeated params).
    const rawId = req.params.idOrSlug;
    const idOrSlug = Array.isArray(rawId) ? rawId[0] : rawId;
    const store = await getPublicStore(idOrSlug ?? "");
    res.status(200).json({ success: true, store });
  } catch (error) {
    sendError(res, error);
  }
};
