import { Router } from "express";

import { requireCustomer } from "../../middlewares/auth.js";
import {
  addWishlistItemHandler,
  clearWishlistHandler,
  getWishlistHandler,
  removeWishlistItemHandler,
} from "./wishlist.controller.js";

const router = Router();

/**
 * The wishlist belongs to the signed-in customer: every route runs
 * `requireCustomer`, which resolves the customer id from the verified
 * session (JWT / Better Auth cookie) — the request is never trusted for
 * identity, so one customer can never read or write another's wishlist.
 */

/** GET /api/v1/wishlist — the customer's saved products. */
router.get("/", requireCustomer, getWishlistHandler);

/** POST /api/v1/wishlist/:productId — save a product (no duplicates). */
router.post("/:productId", requireCustomer, addWishlistItemHandler);

/** DELETE /api/v1/wishlist/:productId — remove one saved product. */
router.delete("/:productId", requireCustomer, removeWishlistItemHandler);

/** DELETE /api/v1/wishlist — clear the entire wishlist. */
router.delete("/", requireCustomer, clearWishlistHandler);

export default router;
