import cartsRoute from "./carts.route.js";

export { ensureCartIndexes, getCartsCollection } from "./carts.model.js";
export type { CartDocument, CartItemDocument } from "./carts.model.js";
export {
  CartError,
  getCart,
  addItemToCart,
  updateCartItemQuantity,
  removeCartItem,
  replaceCartItems,
} from "./carts.service.js";
export type { CartView, CartItemView } from "./carts.service.js";

/**
 * Carts feature module — the single entry point mounted by
 * `src/route/index.ts` at `/api/v1/carts`
 * (GET/PUT `/` plus item-level add/update/remove for the signed-in
 * customer).
 */
export default cartsRoute;
