import type { Request, Response } from "express";

import { resolveOrCreateManagerStore } from "../stores/stores.service.js";
import {
  OrderError,
  createOrder,
  getOrderById,
  getStoreOrders,
  orderNumber,
  updateOrderStatus,
} from "./orders.service.js";
import { ORDER_STATUSES, type OrderStatus } from "./orders.model.js";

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
    res.status(200).json({ success: true, order: { ...order, orderNumber: orderNumber(order) } });
  } catch (error) {
    sendError(res, error);
  }
};

/**
 * GET /api/v1/orders/store/me - the signed-in store manager's orders.
 * `requireManager` runs first, so a customer can never list them.
 */
export const getStoreOrdersHandler = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const auth = req.auth!;
    const store = await resolveOrCreateManagerStore(auth);

    const search =
      typeof req.query.search === "string" ? req.query.search.trim() : undefined;
    const rawStatus =
      typeof req.query.status === "string" ? req.query.status : undefined;
    const status =
      rawStatus && (ORDER_STATUSES as readonly string[]).includes(rawStatus)
        ? (rawStatus as OrderStatus)
        : undefined;

    const orders = await getStoreOrders(store._id, {
      search: search || undefined,
      status,
    });
    res.status(200).json({ success: true, count: orders.length, orders });
  } catch (error) {
    sendError(res, error);
  }
};

/**
 * PATCH /api/v1/orders/:id/status - moves an order to the next
 * fulfillment status (manager only, own store only). Payment status is
 * never modified by this endpoint.
 */
export const updateOrderStatusHandler = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const auth = req.auth!;
    const store = await resolveOrCreateManagerStore(auth);

    // Express 5 types params as `string | string[]` (repeated params).
    const rawId = req.params.id;
    const id = Array.isArray(rawId) ? rawId[0] : rawId;

    const body = (
      typeof req.body === "object" && req.body !== null ? req.body : {}
    ) as { status?: unknown };

    const order = await updateOrderStatus(id ?? "", body.status, store._id);
    res.status(200).json({ success: true, order });
  } catch (error) {
    sendError(res, error);
  }
};
