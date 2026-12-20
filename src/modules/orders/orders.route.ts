import { Router } from "express";

import {
  requireAuth,
  requireCustomer,
  requireManager,
} from "../../middlewares/auth.js";
import {
  cancelCustomerOrderHandler,
  createOrderHandler,
  getCustomerOrdersHandler,
  getOrderHandler,
  getStoreOrdersHandler,
  updateOrderStatusHandler,
} from "./orders.controller.js";

const router = Router();

/** POST /api/v1/orders - place an order (customer only, stored unpaid). */
router.post("/", requireCustomer, createOrderHandler);

/**
 * GET /api/v1/orders/store/me - the manager's store orders.
 * Registered before `/:id` so "store" is never read as an order id.
 */
router.get("/store/me", requireManager, getStoreOrdersHandler);

/**
 * GET /api/v1/orders/mine - the signed-in customer's orders.
 * Registered before `/:id` so "mine" is never read as an order id.
 */
router.get("/mine", requireCustomer, getCustomerOrdersHandler);

/** PATCH /api/v1/orders/:id/status - update fulfillment status (manager). */
router.patch("/:id/status", requireManager, updateOrderStatusHandler);

/** PATCH /api/v1/orders/:id/cancel - cancel an eligible order (owner). */
router.patch("/:id/cancel", requireCustomer, cancelCustomerOrderHandler);

/** GET /api/v1/orders/:id - fetch one order (owner/admin/store manager). */
router.get("/:id", requireAuth, getOrderHandler);

export default router;
