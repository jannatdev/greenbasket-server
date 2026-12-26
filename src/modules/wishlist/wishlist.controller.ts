import { ObjectId } from "mongodb";
import type { Request, Response } from "express";

import {
  WishlistError,
  addProductToWishlist,
  clearWishlist,
  getWishlist,
  removeProductFromWishlist,
} from "./wishlist.service.js";

/** Responds with a consistent JSON error payload. */
const sendError = (res: Response, error: unknown): void => {
  const statusCode = error instanceof WishlistError ? error.statusCode : 500;
  const message =
    error instanceof Error ? error.message : "Something went wrong.";
  res.status(statusCode).json({ success: false, message });
};

/**
 * Every handler reads the customer id from `req.auth` (set by
 * `requireCustomer` from the verified session) — a wishlist can never be
 * read or written by supplying a user id in the request. The id is a
 * validated ObjectId hex string (see `resolveAuthUser`).
 */

/** The verified customer's wishlist id. */
const customerIdOf = (req: Request): ObjectId =>
  new ObjectId(req.auth!.id);

/** GET /api/v1/wishlist — the signed-in customer's wishlist. */
export const getWishlistHandler = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const wishlist = await getWishlist(customerIdOf(req));
    res.status(200).json({ success: true, wishlist });
  } catch (error) {
    sendError(res, error);
  }
};

/** POST /api/v1/wishlist/:productId — save a product. */
export const addWishlistItemHandler = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    // Express 5 types params as `string | string[]` (repeated params).
    const rawId = req.params.productId;
    const productId = Array.isArray(rawId) ? rawId[0] : rawId;
    const wishlist = await addProductToWishlist(
      customerIdOf(req),
      productId ?? "",
    );
    res.status(201).json({ success: true, wishlist });
  } catch (error) {
    sendError(res, error);
  }
};

/** DELETE /api/v1/wishlist/:productId — remove one saved product. */
export const removeWishlistItemHandler = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const rawId = req.params.productId;
    const productId = Array.isArray(rawId) ? rawId[0] : rawId;
    const wishlist = await removeProductFromWishlist(
      customerIdOf(req),
      productId ?? "",
    );
    res.status(200).json({ success: true, wishlist });
  } catch (error) {
    sendError(res, error);
  }
};

/** DELETE /api/v1/wishlist — clear the entire wishlist. */
export const clearWishlistHandler = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const wishlist = await clearWishlist(customerIdOf(req));
    res.status(200).json({ success: true, wishlist });
  } catch (error) {
    sendError(res, error);
  }
};
