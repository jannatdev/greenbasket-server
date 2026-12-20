import { Router } from "express";

import { requireManager } from "../../middlewares/auth.js";
import {
  createOrderHandler,
  getOrderHandler,
  getStoreOrdersHandler,
  updateOrderStatusHandler,
} from "./orders.controller.js";

const router = Router();

/** POST /api/v1/orders - place an order (stored as unpaid). */
router.post("/", createOrderHandler);

/**
 * GET /api/v1/orders/store/me - the manager's store orders.
 * Registered before `/:id` so "store" is never read as an order id.
 */
router.get("/store/me", requireManager, getStoreOrdersHandler);

/** PATCH /api/v1/orders/:id/status - update fulfillment status (manager). */
router.patch("/:id/status", requireManager, updateOrderStatusHandler);

/** GET /api/v1/orders/:id - fetch one order. */
router.get("/:id", getOrderHandler);

export default router;
