import { Router } from "express";

import { createProductHandler, getProductHandler, getProductsHandler } from "./products.controller.js";

const router = Router();

/** POST /api/v1/products — create a product. */
router.post("/", createProductHandler);

/** GET /api/v1/products — list products (optional ?category= and ?search=). */
router.get("/", getProductsHandler);

/** GET /api/v1/products/:id — fetch a single product by id. */
router.get("/:id", getProductHandler);

export default router;
