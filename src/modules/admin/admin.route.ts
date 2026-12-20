import { Router } from "express";

import { requireAdmin } from "../../middlewares/auth.js";
import {
  listManagersHandler,
  listTransactionsHandler,
  updateManagerStatusHandler,
} from "./admin.controller.js";

const router = Router();

/** All routes under /api/v1/admin require an authenticated Admin session. */
router.use(requireAdmin);

/** GET /api/v1/admin/managers — list all registered Store Managers. */
router.get("/managers", listManagersHandler);

/** PATCH /api/v1/admin/managers/:id/status — activate or deactivate a manager. */
router.patch("/managers/:id/status", updateManagerStatusHandler);

/** GET /api/v1/admin/transactions — paginated transactions with filters. */
router.get("/transactions", listTransactionsHandler);

export default router;
