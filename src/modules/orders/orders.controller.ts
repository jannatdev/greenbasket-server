import type { Request, Response } from "express";

import { findStoreByManagerId } from "../stores/stores.model.js";
import { resolveOrCreateManagerStore } from "../stores/stores.service.js";
import {
  OrderError,
  cancelCustomerOrder,
  createOrder,
  enrichCustomerOrders,
  getCustomerOrders,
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
 * `requireCustomer` has already resolved the caller: the owning user id
 * always comes from the verified session, never from the request body.
 */
export const createOrderHandler = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const body =
      typeof req.body === "object" && req.body !== null ? req.body : {};
    const order = await createOrder({ ...body, userId: req.auth!.id });
    res.status(201).json({ success: true, order });
  } catch (error) {
    sendError(res, error);
  }
};

/**
 * GET /api/v1/orders/:id - fetches a single order (order details page).
 * Restricted to the owning customer, an admin, or the manager of the
 * store the order belongs to - everybody else gets 404, so order ids
 * cannot be probed across accounts.
 */
export const getOrderHandler = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    // Express 5 types params as `string | string[]` (repeated params).
    const rawId = req.params.id;
    const id = Array.isArray(rawId) ? rawId[0] : rawId;
    const order = await getOrderById(id ?? "");

    const auth = req.auth!;
    const isOwner = Boolean(order.userId) && order.userId === auth.id;
    const isAdmin = auth.role === "admin";
    let managerStoreId = auth.storeId;
    if (auth.role === "store-manager" && !managerStoreId) {
      const store = await findStoreByManagerId(auth.id);
      managerStoreId = store?._id.toHexString() ?? null;
    }
    const managesOrderStore =
      auth.role === "store-manager" &&
      Boolean(managerStoreId) &&
      (order.storeId?.toHexString() === managerStoreId ||
        order.items.some(
          (item) => item.storeId?.toHexString() === managerStoreId,
        ));
    if (!isOwner && !isAdmin && !managesOrderStore) {
      res.status(404).json({ success: false, message: "Order not found." });
      return;
    }

    const [view] = await enrichCustomerOrders([order]);
    res.status(200).json({ success: true, order: view ?? { ...order, orderNumber: orderNumber(order) } });
  } catch (error) {
    sendError(res, error);
  }
};

/**
 * GET /api/v1/orders/mine - the signed-in customer's own orders,
 * newest first. Ownership comes from the session (`requireCustomer`).
 */
export const getCustomerOrdersHandler = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const orders = await getCustomerOrders(req.auth!.id);
    res.status(200).json({ success: true, count: orders.length, orders });
  } catch (error) {
    sendError(res, error);
  }
};

/**
 * PATCH /api/v1/orders/:id/cancel - customer-initiated cancellation
 * (owner only, status must still allow it, paid orders are rejected).
 */
export const cancelCustomerOrderHandler = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    // Express 5 types params as `string | string[]` (repeated params).
    const rawId = req.params.id;
    const id = Array.isArray(rawId) ? rawId[0] : rawId;
    const order = await cancelCustomerOrder(id ?? "", req.auth!.id);
    res.status(200).json({ success: true, order });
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
