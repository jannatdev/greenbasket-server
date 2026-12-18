import type { Request, Response } from "express";

import {
  ProductError,
  createProduct,
  getProductById,
  getProducts,
} from "./products.service.js";

/** Responds with a consistent JSON error payload. */
const sendError = (res: Response, error: unknown): void => {
  const statusCode = error instanceof ProductError ? error.statusCode : 500;
  const message =
    error instanceof Error ? error.message : "Something went wrong.";
  res.status(statusCode).json({ success: false, message });
};

/** POST /api/v1/products — creates a product from the add-product form. */
export const createProductHandler = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const product = await createProduct(req.body);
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
    // Express 5 types params as `string | string[]` (repeated params).
    const rawId = req.params.id;
    const id = Array.isArray(rawId) ? rawId[0] : rawId;
    const product = await getProductById(id ?? "");
    res.status(200).json({ success: true, product });
  } catch (error) {
    sendError(res, error);
  }
};

/** GET /api/v1/products — lists products (optional ?category= and ?search=). */
export const getProductsHandler = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const category =
      typeof req.query.category === "string" ? req.query.category : undefined;
    const search =
      typeof req.query.search === "string" ? req.query.search : undefined;

    const products = await getProducts({ category, search });
    res.status(200).json({ success: true, count: products.length, products });
  } catch (error) {
    sendError(res, error);
  }
};
