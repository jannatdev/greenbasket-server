import type { Request, Response } from "express";
import { ObjectId } from "mongodb";

import { resolveAuthUser } from "../../middlewares/auth.js";
import { resolveOrCreateManagerStore } from "../stores/stores.service.js";
import {
  ProductError,
  createProduct,
  deleteProduct,
  getProductById,
  getProducts,
  updateProduct,
} from "./products.service.js";

/** Responds with a consistent JSON error payload. */
const sendError = (res: Response, error: unknown): void => {
  const statusCode = error instanceof ProductError ? error.statusCode : 500;
  const message =
    error instanceof Error ? error.message : "Something went wrong.";
  res.status(statusCode).json({ success: false, message });
};

/**
 * Reads `:id` from the route. Express 5 types params as
 * `string | string[]` (repeated params), so the first value wins.
 */
const readId = (req: Request): string => {
  const rawId = req.params.id;
  return Array.isArray(rawId) ? (rawId[0] ?? "") : (rawId ?? "");
};

/**
 * POST /api/v1/products — creates a product for the signed-in manager's
 * own store (the store is provisioned on first use). The route runs
 * `requireManager`, so `req.auth` is always set here.
 */
export const createProductHandler = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const store = await resolveOrCreateManagerStore(req.auth!);
    const product = await createProduct(req.body, store._id);
    res.status(201).json({ success: true, product });
  } catch (error) {
    sendError(res, error);
  }
};

/** GET /api/v1/products/:id — fetches a single product. */
export const getProductHandler = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const product = await getProductById(readId(req));
    res.status(200).json({ success: true, product });
  } catch (error) {
    sendError(res, error);
  }
};

/**
 * PATCH /api/v1/products/:id — updates a product in the signed-in
 * manager's own store. The route runs `requireManager`, so `req.auth`
 * is always set here and the store is resolved server-side.
 */
export const updateProductHandler = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const store = await resolveOrCreateManagerStore(req.auth!);
    const product = await updateProduct(readId(req), req.body, store._id);
    res.status(200).json({ success: true, product });
  } catch (error) {
    sendError(res, error);
  }
};

/**
 * DELETE /api/v1/products/:id — removes a product from the signed-in
 * manager's own store (ownership re-checked by the service).
 */
export const deleteProductHandler = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const store = await resolveOrCreateManagerStore(req.auth!);
    await deleteProduct(readId(req), store._id);
    res.status(200).json({ success: true });
  } catch (error) {
    sendError(res, error);
  }
};

/**
 * GET /api/v1/products — lists products.
 * Query params: `?category=`, `?search=`, `?store=<idOrSlug>` (public
 * shop) and `?mine=1` (manager's own store, requires a session).
 */
export const getProductsHandler = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const category =
      typeof req.query.category === "string" ? req.query.category : undefined;
    const search =
      typeof req.query.search === "string" ? req.query.search : undefined;
    const store =
      typeof req.query.store === "string" ? req.query.store : undefined;
    const mine = req.query.mine === "1" || req.query.mine === "true";

    let storeId: ObjectId | null | undefined;
    if (mine) {
      const auth = await resolveAuthUser(req);
      if (!auth) {
        res
          .status(401)
          .json({ success: false, message: "Your session has expired. Please sign in again." });
        return;
      }
      if (auth.role !== "store-manager") {
        res
          .status(403)
          .json({ success: false, message: "Only store managers can view this listing." });
        return;
      }
      // Provisions the store (and adopts legacy products) on first use.
      const managerStore = await resolveOrCreateManagerStore(auth);
      storeId = managerStore._id;
    }

    const products = await getProducts({
      category,
      search,
      store,
      storeId,
      mine,
    });
    res.status(200).json({ success: true, count: products.length, products });
  } catch (error) {
    sendError(res, error);
  }
};
