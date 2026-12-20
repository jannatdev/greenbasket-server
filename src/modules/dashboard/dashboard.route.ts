import { Router } from "express";

import { requireAdmin } from "../../middlewares/auth.js";
import { getDashboardOverviewHandler } from "./dashboard.controller.js";

const router = Router();

/** GET /api/v1/dashboard/overview — admin-only platform statistics. */
router.get("/overview", requireAdmin, getDashboardOverviewHandler);

export default router;
