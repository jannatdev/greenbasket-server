import { Router } from "express";

import { requireAuth } from "../../middlewares/auth.js";
import {
  getMyProfileHandler,
  updateMyProfileHandler,
} from "./users.controller.js";

const router = Router();

/** GET /api/v1/users/me — current authenticated user profile. */
router.get("/me", requireAuth, getMyProfileHandler);

/** PATCH /api/v1/users/me — update current authenticated user profile. */
router.patch("/me", requireAuth, updateMyProfileHandler);

export default router;
