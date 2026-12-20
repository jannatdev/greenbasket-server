import type { Request, Response } from "express";

import {
  CartError,
  addItemToCart,
  getCart,
  removeCartItem,
  replaceCartItems,
  updateCartItemQuantity,
} from "./carts.service.js";

/** Responds with a consistent JSON error payload. */
const sendError = (res: Response, error: unknown): void => {
  const statusCode = error instanceof CartError ? error.statusCode : 500;
  const message =
    error instanceof Error ? error.message : "Something went wrong.";
  res.status(statusCode).json({ success: false, message });
};

/**
 * Every handler reads the customer id from `req.auth` (set by
 * `requireCustomer` from the verified session) — a cart can never be
 * read or written by supplying a user id in the request.
 */

/** GET /api/v1/carts — the signed-in customer's cart with totals. */
export const getCartHandler = async (req: Request, res: Response): Promise<void> => {
  try {
    const cart = await getCart(req.auth!.id);
    res.status(200).json({ success: true, cart });
  } catch (error) {
    sendError(res, error);
  }
};

/** POST /api/v1/carts/items — add a product / increase quantity. */
export const addCartItemHandler = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const body =
      typeof req.body === "object" && req.body !== null ? req.body : {};
    const cart = await addItemToCart(
      req.auth!.id,
      (body as { productId?: unknown }).productId,
      (body as { quantity?: unknown }).quantity,
    );
    res.status(201).json({ success: true, cart });
  } catch (error) {
    sendError(res, error);
  }
};

/** PATCH /api/v1/carts/items/:productId — set an item's quantity. */
export const updateCartItemHandler = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    // Express 5 types params as `string | string[]` (repeated params).
    const rawId = req.params.productId;
    const productId = Array.isArray(rawId) ? rawId[0] : rawId;
    const body =
      typeof req.body === "object" && req.body !== null ? req.body : {};

    const cart = await updateCartItemQuantity(
      req.auth!.id,
      productId ?? "",
      (body as { quantity?: unknown }).quantity,
    );
    res.status(200).json({ success: true, cart });
  } catch (error) {
    sendError(res, error);
  }
};

/** DELETE /api/v1/carts/items/:productId — remove one product. */
export const removeCartItemHandler = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const rawId = req.params.productId;
    const productId = Array.isArray(rawId) ? rawId[0] : rawId;
    const cart = await removeCartItem(req.auth!.id, productId ?? "");
    res.status(200).json({ success: true, cart });
  } catch (error) {
    sendError(res, error);
  }
};

/** PUT /api/v1/carts — replace the whole cart (bulk reconcile). */
export const replaceCartHandler = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const body =
      typeof req.body === "object" && req.body !== null ? req.body : {};
    const cart = await replaceCartItems(
      req.auth!.id,
      (body as { items?: unknown }).items ?? [],
    );
    res.status(200).json({ success: true, cart });
  } catch (error) {
    sendError(res, error);
  }
};
