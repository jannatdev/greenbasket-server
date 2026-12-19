import { Router } from "express";

import {
  createOrderHandler,
  getOrderHandler,
} from "./orders.controller.js";

const router = Router();

/** POST /api/v1/orders - place an order (stored as unpaid). */
router.post("/", createOrderHandler);

/** GET /api/v1/orders/:id - fetch one order. */
router.get("/:id", getOrderHandler);

export default router;
