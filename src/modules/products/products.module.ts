import productsRoute from "./products.route.js";

export { ensureProductIndexes, getProductsCollection } from "./products.model.js";
export type { ProductDocument } from "./products.model.js";
export {
  ProductError,
  createProduct,
  deleteProduct,
  getProductById,
  getProducts,
  updateProduct,
} from "./products.service.js";
export type { ProductWithStore } from "./products.service.js";

/**
 * Products feature module — the single entry point mounted by
 * `src/route/index.ts` at `/api/v1/products`
 * (POST to create, GET to list/fetch, PATCH and DELETE to manage).
 */
export default productsRoute;
