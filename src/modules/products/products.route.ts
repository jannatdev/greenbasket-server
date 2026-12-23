import { Router } from "express";

import { requireManager } from "../../middlewares/auth.js";
import {
  createProductHandler,
  deleteProductHandler,
  getProductHandler,
  getProductsHandler,
  updateProductHandler,
} from "./products.controller.js";

const router = Router();

/** POST /api/v1/products — create a product in the manager's own store. */
router.post("/", requireManager, createProductHandler);

/**
 * GET /api/v1/products — list products (optional ?category=, ?search=,
 * ?store=<idOrSlug> and ?mine=1 for the signed-in manager).
 */
router.get("/", getProductsHandler);

/** GET /api/v1/products/:id — fetch a single product by id. */
router.get("/:id", getProductHandler);

/** PATCH /api/v1/products/:id — update one of the manager's products. */
router.patch("/:id", requireManager, updateProductHandler);

/** DELETE /api/v1/products/:id — delete one of the manager's products. */
router.delete("/:id", requireManager, deleteProductHandler);

export default router;
