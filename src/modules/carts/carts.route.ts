import { Router } from "express";

import { requireCustomer } from "../../middlewares/auth.js";
import {
  addCartItemHandler,
  getCartHandler,
  removeCartItemHandler,
  replaceCartHandler,
  updateCartItemHandler,
} from "./carts.controller.js";

const router = Router();

/**
 * The cart belongs to the signed-in customer: every route runs
 * `requireCustomer`, which resolves the user id from the verified
 * Better Auth session — the request body is never trusted for identity.
 */

/** GET /api/v1/carts — the customer's cart (items + server totals). */
router.get("/", requireCustomer, getCartHandler);

/** PUT /api/v1/carts — replace the whole cart (bulk reconcile). */
router.put("/", requireCustomer, replaceCartHandler);

/** POST /api/v1/carts/items — add a product or increase its quantity. */
router.post("/items", requireCustomer, addCartItemHandler);

/** PATCH /api/v1/carts/items/:productId — set an item's quantity. */
router.patch("/items/:productId", requireCustomer, updateCartItemHandler);

/** DELETE /api/v1/carts/items/:productId — remove a product. */
router.delete("/items/:productId", requireCustomer, removeCartItemHandler);

export default router;
