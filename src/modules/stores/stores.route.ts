import { Router } from "express";

import { requireManager } from "../../middlewares/auth.js";
import {
  getMyStoreHandler,
  getPublicStoreHandler,
  updateMyStoreHandler,
} from "./stores.controller.js";

const router = Router();

/**
 * GET /api/v1/stores/mine — own store (manager only).
 * Registered before `/:idOrSlug` so "mine" is never read as a slug.
 */
router.get("/mine", requireManager, getMyStoreHandler);

/** PATCH /api/v1/stores/mine — update own store (manager only). */
router.patch("/mine", requireManager, updateMyStoreHandler);

/** GET /api/v1/stores/:idOrSlug — public store profile (no auth). */
router.get("/:idOrSlug", getPublicStoreHandler);

export default router;
