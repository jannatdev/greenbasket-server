import { Router } from "express";

import {
  requireAdmin,
  requireCustomer,
  requireManager,
} from "../../middlewares/auth.js";
import {
  getCustomerOverviewHandler,
  getDashboardOverviewHandler,
  getManagerOverviewHandler,
  getRecentCustomerOrdersHandler,
  getRecentStoreOrdersHandler,
} from "./dashboard.controller.js";

const router = Router();

/** GET /api/v1/dashboard/overview — admin-only platform statistics. */
router.get("/overview", requireAdmin, getDashboardOverviewHandler);

/** GET /api/v1/dashboard/manager — store-scoped inventory + order stats. */
router.get("/manager", requireManager, getManagerOverviewHandler);

/** GET /api/v1/dashboard/manager/recent-orders — latest store orders. */
router.get("/manager/recent-orders", requireManager, getRecentStoreOrdersHandler);

/** GET /api/v1/dashboard/customer — the customer's own order stats. */
router.get("/customer", requireCustomer, getCustomerOverviewHandler);

/** GET /api/v1/dashboard/customer/recent-orders — the customer's latest orders. */
router.get(
  "/customer/recent-orders",
  requireCustomer,
  getRecentCustomerOrdersHandler,
);

export default router;
