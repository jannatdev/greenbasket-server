import { Router } from "express";

import { createProductHandler, getProductsHandler } from "./products.controller.js";

const router = Router();

/** POST /api/v1/products — create a product. */
router.post("/", createProductHandler);

/** GET /api/v1/products — list products (optional ?category= and ?search=). */
router.get("/", getProductsHandler);

export default router;
