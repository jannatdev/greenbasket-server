import type { Request, Response } from "express";

import {
  OrderError,
  createOrder,
  getOrderById,
} from "./orders.service.js";

/** Responds with a consistent JSON error payload. */
const sendError = (res: Response, error: unknown): void => {
  const statusCode = error instanceof OrderError ? error.statusCode : 500;
  const message =
    error instanceof Error ? error.message : "Something went wrong.";
  res.status(statusCode).json({ success: false, message });
};

/**
 * POST /api/v1/orders - creates the order (payment status "unpaid") and
 * returns it so the client can start the Stripe checkout session.
 */
export const createOrderHandler = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const order = await createOrder(req.body);
    res.status(201).json({ success: true, order });
  } catch (error) {
    sendError(res, error);
  }
};

/** GET /api/v1/orders/:id - fetches a single order (order details page). */
export const getOrderHandler = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    // Express 5 types params as `string | string[]` (repeated params).
    const rawId = req.params.id;
    const id = Array.isArray(rawId) ? rawId[0] : rawId;
    const order = await getOrderById(id ?? "");
    res.status(200).json({ success: true, order });
  } catch (error) {
    sendError(res, error);
  }
};
